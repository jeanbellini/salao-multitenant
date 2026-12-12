const crypto = require('crypto');
const { supabase, isTestMode } = require('./supabase');
const {
  listTenants,
  getTenantById,
  getTenantBySlug,
  getTenantSettingsInternal,
  saveTenantSettingsInternal,
  getTenantAppointments,
  atomicMarkAppointmentPaid
} = require('./data-access');
const { stripQrBase64FromPaymentData, getPublicBaseUrl, getTenantPublicUrl } = require('./utils');

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const TOKEN_REFRESH_BUFFER_MS = 7 * 24 * 60 * 60 * 1000;

function getMercadoPagoOAuthAppConfig() {
  const clientId = String(process.env.MP_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.MP_CLIENT_SECRET || '').trim();
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret
  };
}

function getOAuthStateSecret() {
  return String(process.env.ADMIN_SESSION_SECRET || process.env.CRON_SECRET || 'dev-mp-oauth-secret').trim();
}

function createOAuthStateToken({ tenantId, slug, returnUrl }) {
  const payloadObj = {
    tenantId,
    slug,
    returnUrl,
    nonce: crypto.randomBytes(12).toString('hex'),
    exp: Date.now() + OAUTH_STATE_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getOAuthStateSecret()).update(payloadB64).digest('hex');
  return `${payloadB64}.${sig}`;
}

function verifyOAuthStateToken(stateToken) {
  const raw = String(stateToken || '').trim();
  const dotIdx = raw.lastIndexOf('.');
  if (dotIdx <= 0) return { valid: false, reason: 'malformed_state' };
  const payloadB64 = raw.slice(0, dotIdx);
  const sigHex = raw.slice(dotIdx + 1);
  if (!/^[a-f0-9]{64}$/i.test(sigHex)) return { valid: false, reason: 'malformed_sig' };

  const expectedHex = crypto.createHmac('sha256', getOAuthStateSecret()).update(payloadB64).digest('hex');
  try {
    const provided = Buffer.from(sigHex, 'hex');
    const expected = Buffer.from(expectedHex, 'hex');
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return { valid: false, reason: 'sig_mismatch' };
    }
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed?.tenantId || !parsed?.slug || !parsed?.exp || Date.now() > Number(parsed.exp)) {
      return { valid: false, reason: 'expired_state' };
    }
    return { valid: true, ...parsed };
  } catch (_) {
    return { valid: false, reason: 'parse_error' };
  }
}

function getMercadoPagoRedirectUri(req) {
  const baseUrl = getPublicBaseUrl(req);
  return `${baseUrl}/api/oauth/mercadopago/callback`;
}

function buildMercadoPagoOAuthAuthorizeUrl({ tenant, req, returnUrl }) {
  const appCfg = getMercadoPagoOAuthAppConfig();
  if (!appCfg.configured) {
    return { ok: false, error: 'MP_CLIENT_ID e MP_CLIENT_SECRET não configurados no servidor.' };
  }
  const redirectUri = getMercadoPagoRedirectUri(req);
  const state = createOAuthStateToken({
    tenantId: tenant.id,
    slug: tenant.slug,
    returnUrl
  });
  const params = new URLSearchParams({
    client_id: appCfg.clientId,
    response_type: 'code',
    platform_id: 'mp',
    state,
    redirect_uri: redirectUri
  });
  return {
    ok: true,
    authUrl: `https://auth.mercadopago.com.br/authorization?${params.toString()}`,
    redirectUri
  };
}

async function exchangeMercadoPagoOAuthCode({ code, redirectUri }) {
  const appCfg = getMercadoPagoOAuthAppConfig();
  if (!appCfg.configured) {
    throw new Error('MP_CLIENT_ID e MP_CLIENT_SECRET não configurados.');
  }
  const resp = await fetch('https://api.mercadopago.com/oauth/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: appCfg.clientId,
      client_secret: appCfg.clientSecret,
      code,
      redirect_uri: redirectUri
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.access_token) {
    throw new Error(data?.message || data?.error_description || data?.error || `Falha OAuth Mercado Pago (HTTP ${resp.status})`);
  }
  return data;
}

async function refreshMercadoPagoOAuthToken(tenantId, settings) {
  const appCfg = getMercadoPagoOAuthAppConfig();
  const refreshToken = String(settings?.mercadopagoOAuth?.refreshToken || '').trim();
  if (!appCfg.configured || !refreshToken) return String(settings?.mercadopagoToken || '').trim();

  try {
    const resp = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        client_id: appCfg.clientId,
        client_secret: appCfg.clientSecret,
        refresh_token: refreshToken
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.access_token) {
      console.warn(`[Mercado Pago OAuth] Refresh falhou para ${tenantId} (HTTP ${resp.status}):`, data?.message || data?.error || '');
      return String(settings?.mercadopagoToken || '').trim();
    }

    const expiresInSec = Number(data.expires_in || 15552000);
    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
    const currentInternal = (await getTenantSettingsInternal(tenantId, { bypassCache: true })) || settings;
    await saveTenantSettingsInternal(tenantId, {
      ...currentInternal,
      mercadopagoToken: data.access_token,
      mercadopagoOAuth: {
        ...(currentInternal.mercadopagoOAuth || {}),
        connected: true,
        userId: data.user_id || currentInternal.mercadopagoOAuth?.userId || '',
        publicKey: data.public_key || currentInternal.mercadopagoOAuth?.publicKey || '',
        refreshToken: data.refresh_token || refreshToken,
        expiresAt,
        lastRefreshedAt: new Date().toISOString()
      }
    });
    return data.access_token;
  } catch (err) {
    console.warn(`[Mercado Pago OAuth] Erro ao renovar token (${tenantId}):`, err.message);
    return String(settings?.mercadopagoToken || '').trim();
  }
}

async function ensureFreshMercadoPagoToken(tenantId, settings) {
  const currentToken = String(settings?.mercadopagoToken || '').trim();
  const oauth = settings?.mercadopagoOAuth;
  if (!oauth?.connected || !oauth?.refreshToken) return currentToken;
  const expiresAtMs = oauth.expiresAt ? Date.parse(oauth.expiresAt) : 0;
  if (!expiresAtMs || expiresAtMs - Date.now() <= TOKEN_REFRESH_BUFFER_MS) {
    return refreshMercadoPagoOAuthToken(tenantId, settings);
  }
  return currentToken;
}

function verifyMercadoPagoWebhookSignature(req, secret) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) return { valid: false, reason: 'missing_secret' };

  const xSignature = String(req.headers?.['x-signature'] || '').trim();
  if (!xSignature) return { valid: false, reason: 'missing_x_signature' };

  let ts = '';
  let v1 = '';
  for (const part of xSignature.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 'ts') ts = val;
    else if (key === 'v1') v1 = val;
  }

  if (!ts || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) {
    return { valid: false, reason: 'malformed_x_signature' };
  }

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'invalid_timestamp' };
  }
  const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
  if (Math.abs(Date.now() - tsMs) > 10 * 60 * 1000) {
    return { valid: false, reason: 'expired_timestamp' };
  }

  const xRequestId = String(req.headers?.['x-request-id'] || '').trim();
  const rawDataId = req.query?.['data.id'] || req.query?.id || req.body?.data?.id || '';
  const dataId = String(rawDataId || '').trim().toLowerCase();

  let manifest = '';
  if (dataId) manifest += `id:${dataId};`;
  if (xRequestId) manifest += `request-id:${xRequestId};`;
  manifest += `ts:${ts};`;

  const expectedHex = crypto.createHmac('sha256', cleanSecret).update(manifest).digest('hex');
  try {
    const providedBuf = Buffer.from(v1, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (providedBuf.length !== expectedBuf.length) {
      return { valid: false, reason: 'signature_length_mismatch' };
    }
    const ok = crypto.timingSafeEqual(providedBuf, expectedBuf);
    return { valid: ok, reason: ok ? 'ok' : 'signature_mismatch' };
  } catch (_) {
    return { valid: false, reason: 'signature_parse_error' };
  }
}

function buildManualPixFallback({ pixKey, deposit, pixHolder, pixCity }) {
  const key = String(pixKey || '').trim();
  const holder = encodeURIComponent(String(pixHolder || 'Estudio').slice(0, 25));
  const city = encodeURIComponent(String(pixCity || 'SAO PAULO').slice(0, 15));
  const amt = Number(deposit || 0).toFixed(2);
  return {
    gateway: 'direct',
    qrCode: `00020126580014BR.GOV.BCB.PIX0114${key}520400005303986540${amt}5802BR5913${holder}6009${city}62070503***6304`,
    pixKey: key
  };
}

async function createPixPaymentForTenant({
  tenant,
  settings,
  appointmentId,
  deposit,
  serviceName,
  clientName,
  clientEmail,
  req
}) {
  const fallback = buildManualPixFallback({
    pixKey: settings?.pixKey || '',
    deposit,
    pixHolder: settings?.pixHolder || settings?.studioName || tenant.name,
    pixCity: settings?.pixCity || 'SAO PAULO'
  });

  const mpToken = await ensureFreshMercadoPagoToken(tenant.id, settings);
  if (!mpToken || !mpToken.startsWith('APP_USR')) {
    return fallback;
  }

  try {
    const baseUrl = getPublicBaseUrl(req);
    const notificationUrl = baseUrl
      ? `${baseUrl}/api/webhook/mercadopago?tenant=${encodeURIComponent(tenant.id)}&slug=${encodeURIComponent(tenant.slug)}`
      : undefined;

    const cleanEmail =
      clientEmail ||
      `${(clientName || 'cliente').toLowerCase().replace(/[^a-z0-9]/g, '') || 'cliente'}@contato.com`;

    const mpPayload = {
      transaction_amount: Number(deposit),
      description: `Reserva ${serviceName || 'Procedimento'} - ${settings?.studioName || tenant.name}`,
      payment_method_id: 'pix',
      external_reference: `${tenant.id}:${appointmentId}`,
      payer: {
        email: cleanEmail,
        first_name: (clientName || 'Cliente').split(' ')[0],
        last_name: (clientName || 'Cliente').split(' ').slice(1).join(' ') || 'Cliente'
      },
      ...(notificationUrl ? { notification_url: notificationUrl } : {})
    };

    const mpRes = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mpToken}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': `apt-${tenant.id}-${appointmentId}-${Date.now()}`
      },
      body: JSON.stringify(mpPayload)
    });

    const mpData = await mpRes.json();
    if (mpRes.ok && mpData?.point_of_interaction?.transaction_data) {
      return {
        gateway: 'mercadopago',
        paymentId: mpData.id,
        qrCode: mpData.point_of_interaction.transaction_data.qr_code,
        qrCodeBase64: mpData.point_of_interaction.transaction_data.qr_code_base64,
        ticketUrl: mpData.point_of_interaction.transaction_data.ticket_url,
        pixKey: settings?.pixKey || ''
      };
    }

    console.error(
      `[Mercado Pago PIX] Tenant ${tenant.slug} falhou (HTTP ${mpRes.status}):`,
      mpData?.message || mpData?.error || JSON.stringify(mpData?.cause || mpData)
    );
  } catch (err) {
    console.error(`[Mercado Pago PIX] Erro ao criar pagamento para ${tenant.slug}:`, err.message);
  }

  return fallback;
}

async function testMercadoPagoToken(candidateToken) {
  const token = String(candidateToken || '').trim();
  if (!token || token.includes('•')) {
    return { ok: false, status: 400, message: 'Nenhum token configurado no servidor.' };
  }
  const mpRes = await fetch('https://api.mercadopago.com/users/me', {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!mpRes.ok) {
    return { ok: false, status: 400, message: 'Token inválido ou expirado no Mercado Pago.' };
  }
  const mpUser = await mpRes.json();
  return {
    ok: true,
    nickname: mpUser.nickname || mpUser.first_name || 'Conta Verificada',
    email: mpUser.email || ''
  };
}

function parseExternalReference(extRef) {
  const raw = String(extRef || '').trim();
  if (!raw) return { tenantId: null, appointmentId: null };
  const idx = raw.indexOf(':');
  if (idx > 0) {
    return { tenantId: raw.slice(0, idx), appointmentId: raw.slice(idx + 1) };
  }
  return { tenantId: null, appointmentId: raw };
}

async function resolveTenantForWebhook(req) {
  const tenantIdQuery = String(req.query?.tenant || '').trim();
  const slugQuery = String(req.query?.slug || '').trim().toLowerCase();
  if (tenantIdQuery) {
    const t = await getTenantById(tenantIdQuery);
    if (t) return t;
  }
  if (slugQuery) {
    const t = await getTenantBySlug(slugQuery);
    if (t) return t;
  }

  // Fallback para webhook global da aplicacao OAuth (identifica pelo user_id do seller)
  const rawUserId = req.body?.user_id;
  if (rawUserId !== undefined && rawUserId !== null && String(rawUserId).trim() !== '') {
    const userIdStr = String(rawUserId).trim();
    const userIdNum = Number(userIdStr);
    if (supabase) {
      for (const candidate of Number.isFinite(userIdNum) ? [userIdNum, userIdStr] : [userIdStr]) {
        const { data } = await supabase
          .from('tenant_settings')
          .select('tenant_id')
          .contains('booking_rules', { mercadopagoOAuth: { userId: candidate } })
          .limit(1)
          .maybeSingle();
        if (data?.tenant_id) {
          const t = await getTenantById(data.tenant_id);
          if (t) return t;
        }
      }
    } else if (isTestMode) {
      const allTenants = await listTenants();
      for (const t of allTenants) {
        const st = await getTenantSettingsInternal(t.id);
        if (st?.mercadopagoOAuth?.userId !== undefined && String(st.mercadopagoOAuth.userId) === userIdStr) {
          return t;
        }
      }
    }
  }
  return null;
}

async function handleMercadoPagoWebhook(req, res, whatsappModule) {
  try {
    const tenant = await resolveTenantForWebhook(req);
    if (!tenant) {
      console.warn('[Mercado Pago Webhook] Tenant não identificado na URL (?tenant= ou ?slug=).');
      return res.status(200).send('OK');
    }

    const settings = await getTenantSettingsInternal(tenant.id, { bypassCache: true });
    if (!settings) return res.status(200).send('OK');

    const tenantWebhookSecret = String(settings.mercadopagoWebhookSecret || '').trim();
    const mpWebhookSecret = tenantWebhookSecret || String(process.env.MP_WEBHOOK_SECRET || '').trim();
    const enforceSig = process.env.MERCADOPAGO_WEBHOOK_ENFORCE_SIGNATURE === 'true';
    if (tenantWebhookSecret || enforceSig) {
      const sigCheck = verifyMercadoPagoWebhookSignature(req, mpWebhookSecret);
      if (!sigCheck.valid) {
        console.warn(`[Mercado Pago Webhook] Assinatura rejeitada para ${tenant.slug} (${sigCheck.reason}).`);
        return res.status(401).json({ ok: false, error: 'Assinatura do webhook inválida.' });
      }
    }

    const paymentId = (req.body && req.body.data && req.body.data.id) || req.query['data.id'] || req.query.id;
    const mpToken = await ensureFreshMercadoPagoToken(tenant.id, settings);

    if (!paymentId || !mpToken) {
      return res.status(200).send('OK');
    }

    const checkRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${mpToken}` }
    });
    const paymentInfo = await checkRes.json();
    if (!checkRes.ok) {
      console.error(
        `[Mercado Pago Webhook] Lookup falhou para ${paymentId} (${tenant.slug}, HTTP ${checkRes.status}):`,
        paymentInfo?.message || ''
      );
      return res.status(200).send('OK');
    }

    if (paymentInfo && paymentInfo.status === 'approved') {
      const parsedRef = parseExternalReference(paymentInfo.external_reference);
      if (parsedRef.tenantId && parsedRef.tenantId !== tenant.id) {
        console.warn(`[Mercado Pago Webhook] external_reference tenant mismatch (${parsedRef.tenantId} != ${tenant.id})`);
        return res.status(200).send('OK');
      }

      const pendingApts = (await getTenantAppointments(tenant.id)).filter((a) => a.status === 'pending_pix');
      const matched = pendingApts.find(
        (a) =>
          (a.pixPaymentData && String(a.pixPaymentData.paymentId) === String(paymentId)) ||
          (parsedRef.appointmentId && String(a.id) === String(parsedRef.appointmentId))
      );

      if (matched) {
        const needsApproval = Boolean(
          matched.requiresManualApproval ??
            matched.pixPaymentData?.requiresManualApproval ??
            (settings.requireManualApproval !== false)
        );
        const nextStatus = needsApproval ? 'pending_approval' : 'confirmed';
        const whatsappEvent = nextStatus === 'pending_approval' ? 'paid_pending_approval' : 'paid';
        const nowStr = new Date().toISOString();

        const updatedApt = await atomicMarkAppointmentPaid(
          tenant.id,
          matched.id,
          nextStatus,
          nowStr,
          stripQrBase64FromPaymentData(matched.pixPaymentData)
        );

        if (updatedApt && whatsappModule) {
          await whatsappModule.cancelPendingWhatsAppMessages(tenant.id, matched.id, {
            types: ['pix_code'],
            reason: 'pix_paid'
          });
          const bookingLink = getTenantPublicUrl(tenant, req);
          await Promise.race([
            whatsappModule.sendAppointmentWhatsApp(tenant, updatedApt, settings, whatsappEvent, bookingLink),
            new Promise((resolve) => setTimeout(resolve, 3500))
          ]).catch((e) => {
            console.warn(`[WhatsApp] Erro ao avisar pagamento (${tenant.slug}):`, e.message);
          });
        }
      }
    }

    return res.status(200).send('OK');
  } catch (err) {
    console.error('[Mercado Pago Webhook] Erro:', err);
    return res.status(200).send('OK');
  }
}

module.exports = {
  verifyMercadoPagoWebhookSignature,
  buildManualPixFallback,
  createPixPaymentForTenant,
  testMercadoPagoToken,
  handleMercadoPagoWebhook,
  getMercadoPagoOAuthAppConfig,
  verifyOAuthStateToken,
  getMercadoPagoRedirectUri,
  buildMercadoPagoOAuthAuthorizeUrl,
  exchangeMercadoPagoOAuthCode,
  ensureFreshMercadoPagoToken
};
