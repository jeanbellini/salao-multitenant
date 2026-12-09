const express = require('express');
const { supabase } = require('../supabase');
const {
  listTenants,
  getTenantById,
  createTenantWithDefaults,
  updateTenantById,
  deleteTenantById,
  getTenantSettingsInternal,
  saveTenantSettingsInternal
} = require('../data-access');
const {
  verifySuperAdminSecret,
  createSuperAdminSessionToken,
  verifySuperAdminSessionToken,
  extractBearerToken,
  requireSuperAdminAuth,
  hashPin,
  validateNewPinStrength,
  revokeAllTenantSessions
} = require('../auth');
const { isValidSlug, RESERVED_SLUGS } = require('../utils');

const router = express.Router();

router.post('/login', (req, res) => {
  const secretInput = req.body?.secret || req.body?.password || '';
  if (!process.env.SUPERADMIN_SECRET) {
    return res.status(500).json({ ok: false, error: 'SUPERADMIN_SECRET não configurada no servidor.' });
  }
  if (!verifySuperAdminSecret(secretInput)) {
    return res.status(401).json({ ok: false, error: 'Credencial Super-Admin inválida.' });
  }
  const session = createSuperAdminSessionToken();
  return res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
});

router.get('/session', (req, res) => {
  const token = extractBearerToken(req);
  const check = verifySuperAdminSessionToken(token);
  if (!check.valid) {
    return res.status(401).json({ authenticated: false, expired: Boolean(check.expired) });
  }
  return res.json({ authenticated: true, expiresAt: check.expiresAt });
});

router.get('/tenants', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const tenants = await listTenants();
    return res.json({ ok: true, tenants });
  } catch (err) {
    return next(err);
  }
});

router.get('/tenants/:id', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const tenant = await getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ ok: false, error: 'Salão não encontrado.' });
    const settings = await getTenantSettingsInternal(tenant.id);
    return res.json({
      ok: true,
      tenant,
      settingsSummary: settings
        ? {
            studioName: settings.studioName,
            phoneFormatted: settings.phoneFormatted,
            instagram: settings.instagram,
            address: settings.address,
            pixMode: settings.pixMode,
            hasMercadoPagoToken: Boolean(settings.mercadopagoToken)
          }
        : null
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const slug = String(body.slug || '').trim().toLowerCase();
    const initialPin = String(body.adminPin || '123456').trim();

    if (!name) {
      return res.status(400).json({ ok: false, error: 'O nome do salão é obrigatório.' });
    }
    if (!isValidSlug(slug)) {
      return res.status(400).json({
        ok: false,
        error: `Slug inválido. Use apenas letras minúsculas, números e hífens (reservados: ${Array.from(RESERVED_SLUGS).join(', ')}).`
      });
    }
    if (!/^\d{6,12}$/.test(initialPin)) {
      return res.status(400).json({ ok: false, error: 'O PIN inicial deve conter entre 6 e 12 dígitos numéricos.' });
    }

    const adminPinHash = hashPin(initialPin);
    const created = await createTenantWithDefaults(
      {
        name,
        slug,
        customDomain: body.customDomain || null,
        status: body.status || 'active',
        landingFolder: body.landingFolder || '_default',
        evolutionInstance: body.evolutionInstance || slug,
        whatsappDispatchEnabled: body.whatsappDispatchEnabled !== false,
        seoTitle: body.seoTitle,
        seoDescription: body.seoDescription,
        seoImageUrl: body.seoImageUrl,
        planPrice: body.planPrice,
        billingDueDay: body.billingDueDay,
        notes: body.notes
      },
      {
        studioName: body.studioName || name,
        tagline: body.tagline,
        phone: body.phone,
        phoneFormatted: body.phoneFormatted,
        instagram: body.instagram,
        address: body.address,
        adminPinHash,
        defaultStaffName: body.defaultStaffName || name,
        defaultStaffRole: body.defaultStaffRole || 'Especialista'
      },
      Array.isArray(body.initialCategories) ? body.initialCategories : null
    );

    return res.status(201).json({ ok: true, tenant: created });
  } catch (err) {
    return next(err);
  }
});

router.put('/tenants/:id', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const body = req.body || {};
    if (body.slug !== undefined && !isValidSlug(String(body.slug))) {
      return res.status(400).json({ ok: false, error: 'Slug inválido ou reservado.' });
    }
    if (body.status !== undefined && !['active', 'trial', 'suspended'].includes(body.status)) {
      return res.status(400).json({ ok: false, error: 'Status inválido (use active, trial ou suspended).' });
    }

    const updated = await updateTenantById(req.params.id, body);
    if (!updated) return res.status(404).json({ ok: false, error: 'Salão não encontrado.' });
    return res.json({ ok: true, tenant: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants/:id/status', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const status = String(req.body?.status || '').trim();
    if (!['active', 'trial', 'suspended'].includes(status)) {
      return res.status(400).json({ ok: false, error: 'Status inválido (use active, trial ou suspended).' });
    }
    const updated = await updateTenantById(req.params.id, { status });
    if (!updated) return res.status(404).json({ ok: false, error: 'Salão não encontrado.' });
    return res.json({ ok: true, tenant: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/tenants/:id/reset-pin', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const tenant = await getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ ok: false, error: 'Salão não encontrado.' });

    const newPin = String(req.body?.newPin || '').trim();
    if (!/^\d{6,12}$/.test(newPin)) {
      return res.status(400).json({ ok: false, error: 'O novo PIN deve conter entre 6 e 12 dígitos numéricos.' });
    }
    if (req.body?.enforceStrength === true) {
      const check = validateNewPinStrength(newPin);
      if (!check.valid) return res.status(400).json({ ok: false, error: check.message });
    }

    const settings = await getTenantSettingsInternal(tenant.id, { bypassCache: true });
    if (!settings) return res.status(404).json({ ok: false, error: 'Configurações do salão não encontradas.' });

    await saveTenantSettingsInternal(tenant.id, {
      ...settings,
      adminPin: hashPin(newPin)
    });
    await revokeAllTenantSessions(tenant.id);

    return res.json({
      ok: true,
      message: 'PIN redefinido com sucesso e sessões anteriores revogadas.'
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/tenants/:id', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const deleted = await deleteTenantById(req.params.id);
    if (!deleted) return res.status(404).json({ ok: false, error: 'Salão não encontrado.' });
    return res.json({ ok: true, message: 'Salão removido com sucesso.' });
  } catch (err) {
    return next(err);
  }
});

router.get('/workers/health', requireSuperAdminAuth, async (req, res, next) => {
  try {
    const tenants = await listTenants();
    let states = [];
    if (supabase) {
      const { data } = await supabase.from('whatsapp_worker_state').select('*');
      states = data || [];
    }
    const stateMap = new Map(states.map((s) => [s.instance_name, s]));
    const nowMs = Date.now();
    const instances = tenants.map((t) => {
      const st = t.evolutionInstance ? stateMap.get(t.evolutionInstance) : null;
      const hbMs = st?.last_heartbeat_at ? new Date(st.last_heartbeat_at).getTime() : 0;
      const workerOnline = hbMs > 0 && nowMs - hbMs <= 95 * 1000;
      return {
        tenantId: t.id,
        slug: t.slug,
        name: t.name,
        status: t.status,
        instance: t.evolutionInstance,
        workerOnline,
        connected: Boolean(workerOnline && (st?.connected || st?.connection_state === 'open')),
        connectionState: workerOnline ? st?.connection_state || 'close' : 'worker_offline',
        lastHeartbeatAt: st?.last_heartbeat_at || null,
        queueStats: st?.queue_stats || null,
        lastError: st?.last_error || null
      };
    });
    return res.json({ ok: true, instances });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
