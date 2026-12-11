const express = require('express');
const { requireCronOrSuperAdminAuth } = require('../auth');
const {
  handleMercadoPagoWebhook,
  verifyOAuthStateToken,
  getMercadoPagoRedirectUri,
  exchangeMercadoPagoOAuthCode,
  testMercadoPagoToken
} = require('../mercadopago');
const { getTenantById, getTenantSettingsInternal, saveTenantSettingsInternal } = require('../data-access');
const { getTenantPublicUrl } = require('../utils');
const whatsappModule = require('../whatsapp');

const router = express.Router();

function appendQueryBeforeHash(targetUrl, paramKey, paramVal) {
  const [base, hash = ''] = String(targetUrl || '').split('#');
  const sep = base.includes('?') ? '&' : '?';
  const nextBase = `${base}${sep}${encodeURIComponent(paramKey)}=${encodeURIComponent(paramVal)}`;
  return hash ? `${nextBase}#${hash}` : nextBase;
}

router.get('/oauth/mercadopago/callback', async (req, res) => {
  const stateCheck = verifyOAuthStateToken(req.query?.state);
  if (!stateCheck.valid) {
    return res.status(400).send('<h2>Sessão de autorização expirada ou inválida.</h2><p>Volte ao painel do salão e tente conectar novamente.</p>');
  }

  const fallbackReturn = `/s/${encodeURIComponent(stateCheck.slug)}#/admin`;
  const safeReturnUrl = stateCheck.returnUrl || fallbackReturn;

  if (req.query?.error || !req.query?.code) {
    return res.redirect(appendQueryBeforeHash(safeReturnUrl, 'mp_oauth', 'cancelled'));
  }

  try {
    const tenant = await getTenantById(stateCheck.tenantId);
    if (!tenant || tenant.status !== 'active') {
      return res.redirect(appendQueryBeforeHash(safeReturnUrl, 'mp_oauth', 'error'));
    }

    const redirectUri = getMercadoPagoRedirectUri(req);
    const tokenData = await exchangeMercadoPagoOAuthCode({
      code: String(req.query.code).trim(),
      redirectUri
    });

    const userCheck = await testMercadoPagoToken(tokenData.access_token).catch(() => ({ ok: false }));
    const expiresInSec = Number(tokenData.expires_in || 15552000);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

    const currentInternal = (await getTenantSettingsInternal(tenant.id, { bypassCache: true })) || {};
    await saveTenantSettingsInternal(tenant.id, {
      ...currentInternal,
      mercadopagoToken: tokenData.access_token,
      mercadopagoOAuth: {
        connected: true,
        userId: tokenData.user_id || '',
        publicKey: tokenData.public_key || '',
        nickname: userCheck?.ok ? userCheck.nickname : '',
        email: userCheck?.ok ? userCheck.email : '',
        refreshToken: tokenData.refresh_token || '',
        connectedAt: nowIso,
        expiresAt
      }
    });

    const target = stateCheck.returnUrl || `${getTenantPublicUrl(tenant, req)}#/admin`;
    return res.redirect(appendQueryBeforeHash(target, 'mp_oauth', 'connected'));
  } catch (err) {
    console.error('[Mercado Pago OAuth Callback] Erro:', err.message);
    return res.redirect(appendQueryBeforeHash(safeReturnUrl, 'mp_oauth', 'error'));
  }
});

router.get(['/webhook/mercadopago', '/webhooks/mercadopago'], (req, res) => {
  res.status(200).send('Mercado Pago Webhook Endpoint Active');
});

router.post(['/webhook/mercadopago', '/webhooks/mercadopago'], async (req, res) => {
  return handleMercadoPagoWebhook(req, res, whatsappModule);
});

router.get('/cron/whatsapp-automations', requireCronOrSuperAdminAuth, async (req, res) => {
  const force = req.query?.force === '1' || req.query?.force === 'true';
  const [workerMonitor, result] = await Promise.all([
    whatsappModule.checkAllWorkersHealthAndNotify(),
    whatsappModule.runWhatsAppAutomationsBatch({ force })
  ]);
  return res.json({ ...result, workerMonitor });
});

router.post('/cron/whatsapp-automations', requireCronOrSuperAdminAuth, async (req, res) => {
  const [workerMonitor, result] = await Promise.all([
    whatsappModule.checkAllWorkersHealthAndNotify(),
    whatsappModule.runWhatsAppAutomationsBatch({ force: true })
  ]);
  return res.json({ ...result, workerMonitor });
});

router.all('/webhook/whatsapp-heartbeat', requireCronOrSuperAdminAuth, async (req, res) => {
  if (req.method === 'POST' && req.body && (req.body.event || req.body.instance || req.body.data)) {
    return res.status(200).json({ ok: true, ignored: 'evolution_webhook_event' });
  }
  const [workerMonitor, result] = await Promise.all([
    whatsappModule.checkAllWorkersHealthAndNotify(),
    whatsappModule.runWhatsAppAutomationsBatch({ force: false })
  ]);
  return res.status(200).json({ ...result, workerMonitor });
});

module.exports = router;
