const crypto = require('crypto');
const {
  getTenantById,
  getTenantBySlug,
  getTenantSettingsInternal,
  getTenantAppointments,
  atomicMarkAppointmentPaid
} = require('./data-access');
const { stripQrBase64FromPaymentData, getPublicBaseUrl, getTenantPublicUrl } = require('./utils');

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

  const mpToken = String(settings?.mercadopagoToken || '').trim();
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

    const mpWebhookSecret = String(settings.mercadopagoWebhookSecret || '').trim();
    const enforceSig = process.env.MERCADOPAGO_WEBHOOK_ENFORCE_SIGNATURE === 'true';
    if (mpWebhookSecret || enforceSig) {
      const sigCheck = verifyMercadoPagoWebhookSignature(req, mpWebhookSecret);
      if (!sigCheck.valid) {
        console.warn(`[Mercado Pago Webhook] Assinatura rejeitada para ${tenant.slug} (${sigCheck.reason}).`);
        return res.status(401).json({ ok: false, error: 'Assinatura do webhook inválida.' });
      }
    }

    const paymentId = (req.body && req.body.data && req.body.data.id) || req.query['data.id'] || req.query.id;
    const mpToken = String(settings.mercadopagoToken || '').trim();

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
  handleMercadoPagoWebhook
};
