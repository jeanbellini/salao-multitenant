const express = require('express');
const { supabase } = require('../supabase');
const {
  getTenantSettingsInternal,
  saveTenantSettingsInternal,
  sanitizePublicSettings,
  getTenantCategories,
  saveTenantCategories,
  ensureCategoryExists,
  deleteTenantCategory,
  getTenantStaff,
  saveTenantStaffMember,
  deleteTenantStaffMember,
  getTenantServices,
  getTenantServiceById,
  getServiceInfo,
  upsertTenantService,
  deleteTenantService,
  parseBlockRecord,
  encodeBlockReasonForStorage,
  insertTenantBlocks,
  deleteTenantBlock,
  getTenantAppointments,
  getTenantAppointmentById,
  updateTenantAppointment,
  deleteTenantAppointment,
  getTenantClientPackages,
  insertTenantClientPackage,
  updateTenantClientPackage,
  deleteTenantClientPackage
} = require('../data-access');
const {
  ADMIN_LOCKOUT_MS,
  revokedSessionTokens,
  getAdminSessionSecret,
  isPinHashed,
  hashPin,
  verifyPin,
  validateNewPinStrength,
  getPersistentSecurityAuth,
  recordFailedLoginAttemptAtomic,
  clearIpFailedAttempts,
  revokeAllTenantSessions,
  createAdminSessionToken,
  verifyAdminSessionToken,
  extractBearerToken,
  requireAdminAuth,
  getSecureClientIp
} = require('../auth');
const { uploadServiceImage, deleteServiceImageByUrl, isDataImageUrl } = require('../storage');
const { findAppointmentConflict } = require('../slots');
const {
  testMercadoPagoToken,
  getMercadoPagoOAuthAppConfig,
  buildMercadoPagoOAuthAuthorizeUrl
} = require('../mercadopago');
const whatsappModule = require('../whatsapp');
const {
  DEFAULT_WHATSAPP_AUTOMATIONS,
  todayInSaoPaulo,
  toMins,
  toTimeStr,
  isInactiveAppointmentStatus,
  formatMonitorTimestampSP,
  getTenantPublicUrl
} = require('../utils');

const router = express.Router({ mergeParams: true });

// =========================================================================
// ADMIN AUTHENTICATION
// =========================================================================
router.post('/admin/login', async (req, res, next) => {
  try {
    if (!getAdminSessionSecret()) {
      return res.status(500).json({
        ok: false,
        success: false,
        message: 'Variável de ambiente ADMIN_SESSION_SECRET não configurada no servidor.',
        error: 'Variável de ambiente ADMIN_SESSION_SECRET não configurada no servidor.'
      });
    }

    const tenantId = req.tenant.id;
    const clientIp = getSecureClientIp(req);
    const now = Date.now();
    const secState = await getPersistentSecurityAuth(tenantId, { bypassCache: true });
    const ipRecord = secState.attemptsByIp[clientIp] || { count: 0, lockedUntil: 0 };

    if (ipRecord.lockedUntil && now < ipRecord.lockedUntil) {
      const retryAfterSeconds = Math.ceil((ipRecord.lockedUntil - now) / 1000);
      const mins = Math.ceil(retryAfterSeconds / 60);
      const msg = `Muitas tentativas incorretas deste dispositivo. Por segurança, aguarde ${mins} minuto(s) para tentar novamente.`;
      return res.status(429).json({
        ok: false,
        success: false,
        locked: true,
        retryAfterSeconds,
        message: msg,
        error: msg
      });
    }

    const enteredPin = String(req.body?.pin || '').trim();
    if (!enteredPin) {
      return res.status(400).json({
        ok: false,
        success: false,
        message: 'Digite o seu PIN de acesso.',
        error: 'Digite o seu PIN de acesso.'
      });
    }

    const internal = await getTenantSettingsInternal(tenantId, { bypassCache: true });
    const storedPin = String(internal?.adminPin || '').trim();

    if (verifyPin(enteredPin, storedPin)) {
      await clearIpFailedAttempts(tenantId, clientIp);
      const session = createAdminSessionToken(tenantId);
      return res.json({
        ok: true,
        success: true,
        token: session.token,
        expiresAt: session.expiresAt,
        mustChangePin: false,
        isWeakPin: false
      });
    }

    const result = await recordFailedLoginAttemptAtomic(tenantId, clientIp);
    if (result.isIpLocked) {
      const msg = 'Acesso bloqueado por 10 minutos após 5 tentativas incorretas.';
      return res.status(429).json({
        ok: false,
        success: false,
        locked: true,
        retryAfterSeconds: Math.ceil(ADMIN_LOCKOUT_MS / 1000),
        message: msg,
        error: msg
      });
    }

    const msg = `PIN incorreto. Você tem mais ${result.remainingAttempts} tentativa(s) antes do bloqueio temporário.`;
    return res.status(401).json({
      ok: false,
      success: false,
      remainingAttempts: result.remainingAttempts,
      message: msg,
      error: msg
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/admin/session', async (req, res, next) => {
  try {
    const token = extractBearerToken(req);
    const secState = await getPersistentSecurityAuth(req.tenant.id);
    const check = verifyAdminSessionToken(token, req.tenant.id, secState.minValidIssuedAt || 0);
    if (!check.valid) {
      return res.status(401).json({ authenticated: false, expired: Boolean(check.expired) });
    }
    return res.json({ authenticated: true, expiresAt: check.expiresAt, mustChangePin: false });
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/logout', async (req, res, next) => {
  try {
    const token = extractBearerToken(req);
    if (token) revokedSessionTokens.add(token);
    await revokeAllTenantSessions(req.tenant.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/change-pin', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const { currentPin, newPin } = req.body || {};
    const internal = await getTenantSettingsInternal(tenantId, { bypassCache: true });
    const storedPin = String(internal?.adminPin || '').trim();

    if (currentPin !== undefined && !verifyPin(currentPin, storedPin)) {
      return res.status(400).json({ ok: false, message: 'O PIN atual informado está incorreto.' });
    }

    const validation = validateNewPinStrength(newPin);
    if (!validation.valid) {
      return res.status(400).json({ ok: false, message: validation.message });
    }

    const hashedPin = hashPin(validation.clean);
    await saveTenantSettingsInternal(tenantId, {
      ...internal,
      adminPin: hashedPin
    });

    const newSession = createAdminSessionToken(tenantId);
    return res.json({
      ok: true,
      success: true,
      token: newSession.token,
      expiresAt: newSession.expiresAt,
      mustChangePin: false,
      message: 'Novo PIN de segurança salvo com criptografia (hash) com sucesso!'
    });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// SETTINGS & MERCADO PAGO TEST
// =========================================================================
router.get('/mercadopago/oauth/start', requireAdminAuth, async (req, res) => {
  const cfg = getMercadoPagoOAuthAppConfig();
  if (!cfg.configured) {
    return res.status(503).json({
      ok: false,
      configured: false,
      error: 'OAuth do Mercado Pago ainda não está configurado no servidor.'
    });
  }
  const returnUrl = `${getTenantPublicUrl(req.tenant, req)}#/admin`;
  const result = buildMercadoPagoOAuthAuthorizeUrl({
    tenant: req.tenant,
    req,
    returnUrl
  });
  if (!result.ok) {
    return res.status(503).json({ ok: false, error: result.error });
  }
  return res.json({ ok: true, authUrl: result.authUrl });
});

router.post('/mercadopago/oauth/disconnect', requireAdminAuth, async (req, res, next) => {
  try {
    const internal = (await getTenantSettingsInternal(req.tenant.id, { bypassCache: true })) || {};
    const saved = await saveTenantSettingsInternal(req.tenant.id, {
      ...internal,
      mercadopagoToken: '',
      mercadopagoOAuth: null
    });
    return res.json({ ok: true, settings: sanitizePublicSettings(saved, true) });
  } catch (err) {
    return next(err);
  }
});

router.post('/mercadopago/test', requireAdminAuth, async (req, res) => {
  try {
    const internal = await getTenantSettingsInternal(req.tenant.id, { bypassCache: true });
    const candidateToken = String(req.body?.token || internal?.mercadopagoToken || '').trim();
    const result = await testMercadoPagoToken(candidateToken);
    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, message: result.message });
    }
    return res.json(result);
  } catch (_) {
    return res.status(500).json({ ok: false, message: 'Erro ao testar conexão com o Mercado Pago.' });
  }
});

router.post('/settings', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const newSettings = { ...(req.body || {}) };
    const currentInternal = await getTenantSettingsInternal(tenantId, { bypassCache: true });

    if (newSettings.studioTagline !== undefined && newSettings.tagline === undefined) {
      newSettings.tagline = newSettings.studioTagline;
    }
    if (newSettings.phoneFormatted && !newSettings.phone) {
      const rawDigits = String(newSettings.phoneFormatted).replace(/\D/g, '');
      if (rawDigits.length >= 10) {
        newSettings.phone = rawDigits.startsWith('55') ? rawDigits : `55${rawDigits}`;
      }
    }

    const incomingToken = typeof newSettings.mercadopagoToken === 'string' ? newSettings.mercadopagoToken.trim() : '';
    if (newSettings.clearMercadoPagoToken === true) {
      newSettings.mercadopagoToken = '';
      newSettings.mercadopagoOAuth = null;
    } else if (!incomingToken || incomingToken.includes('•')) {
      newSettings.mercadopagoToken = currentInternal.mercadopagoToken;
      newSettings.mercadopagoOAuth = currentInternal.mercadopagoOAuth || null;
    } else {
      newSettings.mercadopagoOAuth = null;
    }

    const incomingSecret =
      typeof newSettings.mercadopagoWebhookSecret === 'string' ? newSettings.mercadopagoWebhookSecret.trim() : '';
    if (newSettings.clearMercadoPagoWebhookSecret === true) {
      newSettings.mercadopagoWebhookSecret = '';
    } else if (!incomingSecret || incomingSecret.includes('•')) {
      newSettings.mercadopagoWebhookSecret = currentInternal.mercadopagoWebhookSecret;
    }

    const incomingPin = typeof newSettings.adminPin === 'string' ? newSettings.adminPin.trim() : '';
    if (!incomingPin || incomingPin.includes('•')) {
      newSettings.adminPin = currentInternal.adminPin;
    } else if (!isPinHashed(incomingPin)) {
      const pinCheck = validateNewPinStrength(incomingPin);
      if (!pinCheck.valid) {
        return res.status(400).json({ ok: false, error: pinCheck.message, message: pinCheck.message });
      }
      newSettings.adminPin = hashPin(pinCheck.clean);
    }

    delete newSettings.hasMercadoPagoToken;
    delete newSettings.mercadopagoTokenMasked;
    delete newSettings.hasMercadoPagoWebhookSecret;
    delete newSettings.mpOAuthConnected;
    delete newSettings.mpOAuthUserId;
    delete newSettings.mpOAuthNickname;
    delete newSettings.mpOAuthEmail;
    delete newSettings.mpOAuthConnectedAt;
    delete newSettings.mpOAuthExpiresAt;
    delete newSettings.mercadopagoOAuth;
    delete newSettings.hasCustomPin;
    delete newSettings.mustChangePin;
    delete newSettings.pinLength;
    delete newSettings.clearMercadoPagoToken;
    delete newSettings.clearMercadoPagoWebhookSecret;

    const merged = {
      ...currentInternal,
      ...newSettings,
      workingHours: {
        ...(currentInternal.workingHours || {}),
        ...(newSettings.workingHours || {})
      }
    };

    const saved = await saveTenantSettingsInternal(tenantId, merged);
    return res.json(sanitizePublicSettings(saved, true));
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// CATEGORIES
// =========================================================================
router.post('/categories', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const rawId = req.body?.id ? String(req.body.id).trim() : '';
    const rawName = req.body?.name ? String(req.body.name).trim() : 'Nova Seção';
    const requestedOrder =
      req.body?.order !== undefined && req.body?.order !== null ? Number(req.body.order) : null;
    const active = req.body?.active !== false;

    const currentList = await getTenantCategories(tenantId, { bypassCache: true });
    let existingIndex = rawId ? currentList.findIndex((c) => c.id === rawId) : -1;
    if (existingIndex < 0 && rawName) {
      existingIndex = currentList.findIndex((c) => c.name.toLowerCase() === rawName.toLowerCase());
    }

    let savedCat = null;
    if (existingIndex >= 0) {
      const prev = currentList[existingIndex];
      savedCat = {
        ...prev,
        name: rawName,
        order: requestedOrder !== null && requestedOrder > 0 ? requestedOrder : prev.order,
        active
      };
      currentList[existingIndex] = savedCat;
    } else {
      const maxOrder = currentList.reduce((max, c) => Math.max(max, Number(c.order) || 0), 0);
      savedCat = {
        id: rawId || `cat-${Date.now()}`,
        name: rawName,
        order: requestedOrder && requestedOrder > 0 ? requestedOrder : maxOrder + 1,
        active
      };
      currentList.push(savedCat);
    }

    const savedList = await saveTenantCategories(tenantId, currentList);
    const resultCat = savedList.find((c) => c.id === savedCat.id) || savedCat;
    return res.status(201).json(resultCat);
  } catch (err) {
    return next(err);
  }
});

router.put('/categories', requireAdminAuth, async (req, res, next) => {
  try {
    const categoriesList = req.body;
    if (!Array.isArray(categoriesList)) {
      return res.status(400).json({ ok: false, error: 'Expected array of categories' });
    }
    const saved = await saveTenantCategories(req.tenant.id, categoriesList);
    return res.json(saved);
  } catch (err) {
    return next(err);
  }
});

router.delete('/categories/:id', requireAdminAuth, async (req, res, next) => {
  try {
    await deleteTenantCategory(req.tenant.id, req.params.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// SERVICES (WITH SUPABASE STORAGE IMAGE UPLOAD)
// =========================================================================
router.post('/services', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const body = req.body || {};
    if (!body.name || !String(body.name).trim()) {
      return res.status(400).json({ ok: false, error: 'O nome do procedimento/produto é obrigatório.' });
    }
    if (!body.category || !String(body.category).trim()) {
      return res.status(400).json({ ok: false, error: 'A categoria do serviço é obrigatória.' });
    }

    const serviceId = body.id ? String(body.id).trim() : `srv-${Date.now()}`;
    let imageUrl = typeof body.image === 'string' ? body.image.trim() : '';
    if (isDataImageUrl(imageUrl)) {
      imageUrl = await uploadServiceImage(tenantId, serviceId, imageUrl);
    }

    const newService = {
      id: serviceId,
      name: String(body.name).trim(),
      category: String(body.category).trim(),
      price: Math.max(0, Number(body.price || 0)),
      duration: Math.max(5, Number(body.duration || 60)),
      description: String(body.description || '').trim(),
      image: imageUrl,
      popular: Boolean(body.popular),
      isAddon: Boolean(body.isAddon),
      isPackage: Boolean(body.isPackage),
      sessionsCount: Math.max(1, Number(body.sessionsCount || 1)),
      includedServiceIds: Array.isArray(body.includedServiceIds) ? body.includedServiceIds.filter(Boolean) : [],
      paymentRule: body.paymentRule || 'inherit',
      customDepositType: body.customDepositType || '',
      customDepositAmount: Math.max(0, Number(body.customDepositAmount || 0)),
      maintenanceIntervalDays: Math.max(0, Number(body.maintenanceIntervalDays || 0)),
      assignedStaffIds: Array.isArray(body.assignedStaffIds) ? body.assignedStaffIds : [],
      dateRangeEnabled: Boolean(body.dateRangeEnabled),
      startDate: body.startDate || null,
      endDate: body.endDate || null,
      advanceEnabled: Boolean(body.advanceEnabled),
      advanceDays: Math.max(0, Number(body.advanceDays || 0)),
      specialDaysEnabled: Boolean(body.specialDaysEnabled),
      specialDaysMode: body.specialDaysMode || 'all',
      specialDaysList: Array.isArray(body.specialDaysList) ? body.specialDaysList : [0, 1, 2, 3, 4, 5, 6],
      specialDaysStart: body.specialDaysStart || '08:30',
      specialDaysEnd: body.specialDaysEnd || '19:00',
      active: body.active !== false
    };

    const saved = await upsertTenantService(tenantId, newService);
    if (saved.category) {
      await ensureCategoryExists(tenantId, saved.category);
    }
    return res.status(201).json(saved);
  } catch (err) {
    return next(err);
  }
});

router.put('/services/:id', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const serviceId = req.params.id;
    const body = req.body || {};
    const existing = (await getTenantServiceById(tenantId, serviceId)) || {};

    let resolvedImage = existing.image || '';
    if (body.image !== undefined) {
      const incoming = typeof body.image === 'string' ? body.image.trim() : '';
      if (isDataImageUrl(incoming)) {
        resolvedImage = await uploadServiceImage(tenantId, serviceId, incoming, existing.image || '');
      } else if (!incoming.startsWith('/api/')) {
        resolvedImage = incoming;
      }
    }

    const updatedService = {
      id: serviceId,
      name: body.name !== undefined ? String(body.name).trim() : existing.name || 'Procedimento',
      category: body.category !== undefined ? String(body.category).trim() : existing.category || 'Geral',
      price: body.price !== undefined ? Math.max(0, Number(body.price)) : Number(existing.price || 0),
      duration: body.duration !== undefined ? Math.max(5, Number(body.duration)) : Number(existing.duration || 60),
      description: body.description !== undefined ? String(body.description).trim() : existing.description || '',
      image: resolvedImage,
      popular: body.popular !== undefined ? Boolean(body.popular) : Boolean(existing.popular),
      isAddon: body.isAddon !== undefined ? Boolean(body.isAddon) : Boolean(existing.isAddon),
      isPackage: body.isPackage !== undefined ? Boolean(body.isPackage) : Boolean(existing.isPackage),
      sessionsCount:
        body.sessionsCount !== undefined ? Math.max(1, Number(body.sessionsCount)) : Number(existing.sessionsCount || 1),
      includedServiceIds:
        body.includedServiceIds !== undefined
          ? Array.isArray(body.includedServiceIds)
            ? body.includedServiceIds.filter(Boolean)
            : []
          : Array.isArray(existing.includedServiceIds)
            ? existing.includedServiceIds
            : [],
      paymentRule: body.paymentRule !== undefined ? body.paymentRule : existing.paymentRule || 'inherit',
      customDepositType: body.customDepositType !== undefined ? body.customDepositType : existing.customDepositType || '',
      customDepositAmount:
        body.customDepositAmount !== undefined
          ? Math.max(0, Number(body.customDepositAmount))
          : Number(existing.customDepositAmount || 0),
      maintenanceIntervalDays:
        body.maintenanceIntervalDays !== undefined
          ? Math.max(0, Number(body.maintenanceIntervalDays))
          : Number(existing.maintenanceIntervalDays || 0),
      assignedStaffIds:
        body.assignedStaffIds !== undefined
          ? Array.isArray(body.assignedStaffIds)
            ? body.assignedStaffIds
            : []
          : Array.isArray(existing.assignedStaffIds)
            ? existing.assignedStaffIds
            : [],
      dateRangeEnabled:
        body.dateRangeEnabled !== undefined ? Boolean(body.dateRangeEnabled) : Boolean(existing.dateRangeEnabled),
      startDate: body.startDate !== undefined ? body.startDate || null : existing.startDate || null,
      endDate: body.endDate !== undefined ? body.endDate || null : existing.endDate || null,
      advanceEnabled:
        body.advanceEnabled !== undefined ? Boolean(body.advanceEnabled) : Boolean(existing.advanceEnabled),
      advanceDays:
        body.advanceDays !== undefined ? Math.max(0, Number(body.advanceDays)) : Number(existing.advanceDays || 0),
      specialDaysEnabled:
        body.specialDaysEnabled !== undefined
          ? Boolean(body.specialDaysEnabled)
          : Boolean(existing.specialDaysEnabled),
      specialDaysMode: body.specialDaysMode !== undefined ? body.specialDaysMode : existing.specialDaysMode || 'all',
      specialDaysList:
        body.specialDaysList !== undefined
          ? Array.isArray(body.specialDaysList)
            ? body.specialDaysList
            : [0, 1, 2, 3, 4, 5, 6]
          : Array.isArray(existing.specialDaysList)
            ? existing.specialDaysList
            : [0, 1, 2, 3, 4, 5, 6],
      specialDaysStart: body.specialDaysStart !== undefined ? body.specialDaysStart : existing.specialDaysStart || '08:30',
      specialDaysEnd: body.specialDaysEnd !== undefined ? body.specialDaysEnd : existing.specialDaysEnd || '19:00',
      active: body.active !== undefined ? Boolean(body.active) : existing.active !== false
    };

    const saved = await upsertTenantService(tenantId, updatedService);
    if (saved.category) {
      await ensureCategoryExists(tenantId, saved.category);
    }
    return res.json(saved);
  } catch (err) {
    return next(err);
  }
});

router.delete('/services/:id', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const serviceId = req.params.id;
    const existing = await getTenantServiceById(tenantId, serviceId);
    if (existing?.image) {
      await deleteServiceImageByUrl(tenantId, existing.image);
    }
    await deleteTenantService(tenantId, serviceId);
    return res.json({ success: true, message: 'Procedimento removido do catálogo.' });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// STAFF / EQUIPE
// =========================================================================
router.post('/staff', requireAdminAuth, async (req, res, next) => {
  try {
    const { name, role, phone, color, customHoursEnabled, workingHours, active } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ ok: false, error: 'O nome da profissional é obrigatório.' });
    }
    if (!role || !String(role).trim()) {
      return res.status(400).json({ ok: false, error: 'O cargo ou especialidade é obrigatório.' });
    }

    const newStaff = {
      id: req.body.id || `stf-${Date.now()}`,
      name: String(name).trim(),
      role: String(role).trim(),
      phone: String(phone || '').trim(),
      color: String(color || '#1B3629').trim(),
      customHoursEnabled: Boolean(customHoursEnabled),
      workingHours: workingHours || null,
      active: active !== false
    };

    const saved = await saveTenantStaffMember(req.tenant.id, newStaff);
    return res.status(201).json(saved);
  } catch (err) {
    return next(err);
  }
});

router.put('/staff/:id', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const staffId = req.params.id;
    const body = req.body || {};
    const staffList = await getTenantStaff(tenantId, { bypassCache: true });
    const existing = staffList.find((st) => st.id === staffId);
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Profissional não encontrada.' });
    }

    const updatedStaff = {
      id: staffId,
      name: body.name !== undefined ? String(body.name).trim() : existing.name,
      role: body.role !== undefined ? String(body.role).trim() : existing.role,
      phone: body.phone !== undefined ? String(body.phone).trim() : existing.phone,
      color: body.color !== undefined ? String(body.color).trim() : existing.color,
      customHoursEnabled:
        body.customHoursEnabled !== undefined ? Boolean(body.customHoursEnabled) : existing.customHoursEnabled,
      workingHours: body.workingHours !== undefined ? body.workingHours : existing.workingHours,
      active: body.active !== undefined ? Boolean(body.active) : existing.active
    };

    const saved = await saveTenantStaffMember(tenantId, updatedStaff);
    return res.json(saved);
  } catch (err) {
    return next(err);
  }
});

router.delete('/staff/:id', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const staffId = req.params.id;
    const today = todayInSaoPaulo();

    const apts = await getTenantAppointments(tenantId, { activeOnly: true });
    const hasFuture = apts.some((a) => a.date >= today && a.staffId === staffId);
    if (hasFuture) {
      return res.status(409).json({
        ok: false,
        error:
          'Esta profissional possui agendamentos futuros ativos. Para manter o histórico seguro, desative o cadastro dela em vez de excluir.'
      });
    }

    const allStaff = await getTenantStaff(tenantId, { bypassCache: true });
    const activeCount = allStaff.filter((s) => s.active !== false).length;
    const isTargetActive = allStaff.some((s) => s.id === staffId && s.active !== false);
    if (activeCount <= 1 && isTargetActive) {
      return res.status(400).json({
        ok: false,
        error: 'O salão precisa ter pelo menos uma profissional ativa. Cadastre outra profissional antes de remover esta.'
      });
    }

    await deleteTenantStaffMember(tenantId, staffId);
    return res.json({ success: true, message: 'Profissional removida com sucesso.' });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// APPOINTMENTS ADMIN
// =========================================================================
router.get('/appointments', requireAdminAuth, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    const tenantId = req.tenant.id;
    const now = new Date();
    const list = await getTenantAppointments(tenantId, { stripQr: true });

    for (const apt of list) {
      if (apt.status === 'pending_pix' && apt.expiresAt && new Date(apt.expiresAt) < now) {
        apt.status = 'cancelled';
        apt.pixStatus = 'expired';
        updateTenantAppointment(tenantId, apt.id, {
          status: 'cancelled',
          pix_status: 'expired',
          pix_payment_data: apt.pixPaymentData || {}
        }).catch(() => {});
        whatsappModule.cancelPendingWhatsAppMessages(tenantId, apt.id, { reason: 'pix_expired' }).catch(() => {});
      }
    }

    return res.json(list);
  } catch (err) {
    return next(err);
  }
});

router.put('/appointments/:id', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const aptId = req.params.id;
    const { forceSlot, ...updates } = req.body || {};

    const existing = await getTenantAppointmentById(tenantId, aptId);
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Agendamento não encontrado.' });
    }

    const newStaffId = updates.staffId !== undefined ? updates.staffId : existing.staffId;
    let newStaffName = updates.staffName !== undefined ? updates.staffName : existing.staffName;

    if (updates.staffId && updates.staffId !== existing.staffId && !forceSlot) {
      const staffList = await getTenantStaff(tenantId);
      const target = staffList.find((s) => s.id === updates.staffId);
      if (!target || target.active === false) {
        return res.status(400).json({ ok: false, error: 'Profissional inexistente ou desativada.' });
      }
      if (existing.serviceId) {
        const svcInfo = await getServiceInfo(tenantId, existing.serviceId);
        if (svcInfo.eligibleStaffIds.length > 0 && !svcInfo.eligibleStaffIds.includes(updates.staffId)) {
          return res.status(400).json({
            ok: false,
            error: 'Esta profissional não está habilitada para realizar este procedimento.'
          });
        }
      }
      if (Array.isArray(existing.addons)) {
        for (const ad of existing.addons) {
          if (!ad || !ad.id) continue;
          const adInfo = await getServiceInfo(tenantId, ad.id);
          if (adInfo.found && adInfo.eligibleStaffIds.length > 0 && !adInfo.eligibleStaffIds.includes(updates.staffId)) {
            return res.status(400).json({
              ok: false,
              error: 'Esta profissional não está habilitada para todos os procedimentos deste agendamento.'
            });
          }
        }
      }
      newStaffName = target.name;
    }

    const dateChanged = Boolean(updates.date && updates.date !== existing.date);
    const timeChanged = Boolean(updates.time && updates.time !== existing.time);
    const resetReminder = dateChanged || timeChanged;

    const merged = {
      ...existing,
      ...updates,
      id: aptId,
      staffId: newStaffId,
      staffName: newStaffName,
      duration: Number(updates.duration || existing.duration || 60),
      reminderSent: resetReminder ? false : existing.reminderSent
    };

    const nextPaymentData = {
      ...(existing.pixPaymentData || {}),
      staffId: newStaffId,
      staffName: newStaffName,
      ...(resetReminder ? { reminderSent: false, reminderSentAt: null } : {})
    };

    const scheduleChanged =
      merged.date !== existing.date ||
      merged.time !== existing.time ||
      merged.staffId !== existing.staffId ||
      merged.duration !== Number(existing.duration || 60);

    if (scheduleChanged && !isInactiveAppointmentStatus(merged.status) && !forceSlot) {
      const conflict = await findAppointmentConflict({
        tenantId,
        date: merged.date,
        time: merged.time,
        duration: merged.duration,
        staffId: merged.staffId,
        excludeId: aptId
      });
      if (conflict) {
        return res.status(409).json({
          ok: false,
          error: `Conflito: ${merged.staffName || 'a profissional'} já tem atendimento (${conflict.clientName}, ${conflict.time}) nesse horário.`
        });
      }
    }

    const saved = await updateTenantAppointment(tenantId, aptId, {
      client_name: merged.clientName,
      client_phone: merged.clientPhone,
      service_name: merged.serviceName,
      staff_id: merged.staffId,
      staff_name: merged.staffName,
      total_price: Number(merged.totalPrice || 0),
      date: merged.date,
      time: merged.time,
      duration: merged.duration,
      status: merged.status,
      pix_deposit_amount: Number(merged.pixDepositAmount || 0),
      pix_status: merged.pixStatus,
      pix_payment_data: nextPaymentData,
      notes: merged.notes || '',
      ...(resetReminder ? { reminder_sent: false, reminder_sent_at: null } : {})
    });

    if (resetReminder) {
      await whatsappModule.cancelPendingWhatsAppMessages(tenantId, aptId, {
        types: ['reminder', 'followup'],
        reason: 'appointment_rescheduled'
      });
      await whatsappModule.clearAppointmentReminderTracking(tenantId, aptId);
    }
    if (isInactiveAppointmentStatus(merged.status)) {
      await whatsappModule.cancelPendingWhatsAppMessages(tenantId, aptId, {
        reason: `appointment_${merged.status}`
      });
    }

    return res.json(saved);
  } catch (err) {
    return next(err);
  }
});

router.delete('/appointments/:id', requireAdminAuth, async (req, res, next) => {
  try {
    await deleteTenantAppointment(req.tenant.id, req.params.id);
    await whatsappModule.cancelPendingWhatsAppMessages(req.tenant.id, req.params.id, {
      reason: 'appointment_deleted'
    });
    return res.json({ success: true, message: 'Agendamento cancelado e removido.' });
  } catch (err) {
    return next(err);
  }
});

router.patch('/appointments/:id/status', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const { status, pixStatus } = req.body || {};
    const nowIso = new Date().toISOString();
    const updates = {};
    if (status) updates.status = status;
    if (pixStatus) updates.pix_status = pixStatus;
    if (pixStatus === 'paid') updates.paid_at = nowIso;
    if (status === 'completed') updates.completed_at = nowIso;

    const updated = await updateTenantAppointment(tenantId, req.params.id, updates);
    if (isInactiveAppointmentStatus(status)) {
      await whatsappModule.cancelPendingWhatsAppMessages(tenantId, req.params.id, {
        reason: `appointment_${status}`
      });
    } else if (pixStatus === 'paid') {
      await whatsappModule.cancelPendingWhatsAppMessages(tenantId, req.params.id, {
        types: ['pix_code'],
        reason: 'pix_paid'
      });
    }
    return res.json({ success: true, appointment: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/appointments/:id/approve', requireAdminAuth, async (req, res, next) => {
  try {
    const tenant = req.tenant;
    const aptId = req.params.id;
    const existing = await getTenantAppointmentById(tenant.id, aptId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado.' });
    if (isInactiveAppointmentStatus(existing.status)) {
      return res.status(409).json({ ok: false, error: 'Este agendamento já foi cancelado ou recusado.' });
    }
    if (existing.status === 'confirmed') {
      return res.json({ success: true, alreadyConfirmed: true, appointment: existing });
    }

    const nowIso = new Date().toISOString();
    const nextPaymentData = { ...(existing.pixPaymentData || {}), approvedAt: nowIso };
    const nextPixStatus = req.body?.pixStatus ? req.body.pixStatus : existing.pixStatus || 'waived';

    const updated = await updateTenantAppointment(tenant.id, aptId, {
      status: 'confirmed',
      pix_status: nextPixStatus,
      approved_at: nowIso,
      pix_payment_data: nextPaymentData
    });

    await whatsappModule.cancelPendingWhatsAppMessages(tenant.id, aptId, {
      types: ['created', 'pix_code', 'pending_approval', 'paid_pending_approval', 'approved', 'reminder'],
      reason: 'appointment_approved'
    });

    const settings = await getTenantSettingsInternal(tenant.id);
    const bookingLink = getTenantPublicUrl(tenant, req);
    await Promise.race([
      whatsappModule.sendAppointmentWhatsApp(tenant, updated, settings, 'approved', bookingLink),
      new Promise((resolve) => setTimeout(resolve, 3500))
    ]).catch(() => {});

    return res.json({ success: true, appointment: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/appointments/:id/reject', requireAdminAuth, async (req, res, next) => {
  try {
    const tenant = req.tenant;
    const aptId = req.params.id;
    const { reason = '', blockSlot = false, markPixRefunded = false } = req.body || {};
    const cleanReason = String(reason || '').trim().slice(0, 400);

    const existing = await getTenantAppointmentById(tenant.id, aptId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado.' });
    if (existing.status === 'rejected') {
      return res.json({ success: true, alreadyRejected: true, appointment: existing, blockCreated: null });
    }

    const nowIso = new Date().toISOString();
    const shouldMarkRefunded = Boolean(existing.pixStatus === 'paid' && markPixRefunded);
    const nextPaymentData = {
      ...(existing.pixPaymentData || {}),
      rejectionReason: cleanReason,
      rejectedAt: nowIso,
      rejectedBlockSlot: Boolean(blockSlot),
      ...(shouldMarkRefunded ? { pixRefunded: true, pixRefundedAt: nowIso } : {})
    };

    const updated = await updateTenantAppointment(tenant.id, aptId, {
      status: 'rejected',
      rejection_reason: cleanReason,
      rejected_at: nowIso,
      ...(shouldMarkRefunded ? { pix_refunded: true, pix_refunded_at: nowIso } : {}),
      pix_payment_data: nextPaymentData
    });

    let blockCreated = null;
    if (blockSlot && existing.date && existing.time) {
      const startMins = toMins(existing.time);
      const endMins = startMins + Number(existing.duration || 60);
      const normStaffId = existing.staffId || existing.pixPaymentData?.staffId || null;
      const blockReasonLabel = cleanReason
        ? `Indisponível (${cleanReason.slice(0, 80)})`
        : 'Horário bloqueado ao recusar agendamento';
      const encodedReason = encodeBlockReasonForStorage(blockReasonLabel, normStaffId);
      const rawBlk = {
        id: `blk-rej-${Date.now()}`,
        date: existing.date,
        startTime: existing.time,
        endTime: toTimeStr(endMins),
        reason: encodedReason,
        staffId: normStaffId
      };
      await insertTenantBlocks(tenant.id, [rawBlk]);
      const staffList = await getTenantStaff(tenant.id);
      blockCreated = parseBlockRecord(rawBlk, staffList);
    }

    await whatsappModule.cancelPendingWhatsAppMessages(tenant.id, aptId, {
      types: ['created', 'pix_code', 'pending_approval', 'paid_pending_approval', 'approved', 'reminder'],
      reason: 'appointment_rejected'
    });

    const settings = await getTenantSettingsInternal(tenant.id);
    const bookingLink = getTenantPublicUrl(tenant, req);
    await Promise.race([
      whatsappModule.sendAppointmentWhatsApp(tenant, updated, settings, 'rejected', bookingLink),
      new Promise((resolve) => setTimeout(resolve, 3500))
    ]).catch(() => {});

    return res.json({ success: true, appointment: updated, blockCreated });
  } catch (err) {
    return next(err);
  }
});

router.post('/appointments/:id/mark-pix-refunded', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const aptId = req.params.id;
    const refunded = req.body?.refunded !== false;
    const existing = await getTenantAppointmentById(tenantId, aptId);
    if (!existing) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado.' });

    const nowIso = new Date().toISOString();
    const nextPaymentData = {
      ...(existing.pixPaymentData || {}),
      pixRefunded: refunded,
      pixRefundedAt: refunded ? nowIso : null
    };

    const updated = await updateTenantAppointment(tenantId, aptId, {
      pix_refunded: refunded,
      pix_refunded_at: refunded ? nowIso : null,
      pix_payment_data: nextPaymentData
    });

    return res.json({ success: true, appointment: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/appointments/:id/simulate-pay', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const aptId = req.params.id;
    const nowStr = new Date().toISOString();
    const respectManualApproval = Boolean(req.body?.respectManualApproval === true);
    const existing = await getTenantAppointmentById(tenantId, aptId);

    let nextStatus = 'confirmed';
    if (respectManualApproval && existing) {
      const internal = await getTenantSettingsInternal(tenantId, { bypassCache: true });
      const needsManual = Boolean(
        existing.requiresManualApproval ??
          existing.pixPaymentData?.requiresManualApproval ??
          (internal?.requireManualApproval !== false)
      );
      if (needsManual) nextStatus = 'pending_approval';
    }

    const updated = await updateTenantAppointment(tenantId, aptId, {
      status: nextStatus,
      pix_status: 'paid',
      paid_at: nowStr
    });

    return res.json({ success: true, message: 'Pagamento confirmado!', appointment: updated });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// BLOCKS & EXTRA SLOTS
// =========================================================================
router.post('/blocks', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const { date, endDate, startTime, endTime, reason, staffId } = req.body || {};
    if (!date) return res.status(400).json({ ok: false, error: 'A data do bloqueio é obrigatória.' });

    let staffList = await getTenantStaff(tenantId);
    const normStaffId = staffId && staffId !== 'all' ? String(staffId).trim() : null;
    if (normStaffId) {
      let exists = staffList.some((s) => s.id === normStaffId);
      if (!exists) {
        staffList = await getTenantStaff(tenantId, { bypassCache: true });
        exists = staffList.some((s) => s.id === normStaffId);
      }
      if (!exists) {
        return res.status(400).json({ ok: false, error: 'Profissional informada para o bloqueio não foi encontrada.' });
      }
    }

    const datesToBlock = [date];
    if (endDate && endDate > date) {
      const cur = new Date(`${date}T00:00:00`);
      const last = new Date(`${endDate}T00:00:00`);
      let safety = 0;
      while (cur < last && safety < 60) {
        cur.setDate(cur.getDate() + 1);
        const y = cur.getFullYear();
        const m = String(cur.getMonth() + 1).padStart(2, '0');
        const d = String(cur.getDate()).padStart(2, '0');
        datesToBlock.push(`${y}-${m}-${d}`);
        safety++;
      }
    }

    const encodedReason = encodeBlockReasonForStorage(reason || 'Bloqueio de Agenda', normStaffId);
    const baseTs = Date.now();
    const toInsert = datesToBlock.map((dStr, i) => ({
      id: `blk-${baseTs}${i > 0 ? `-${i}` : ''}`,
      date: dStr,
      startTime: startTime || '00:00',
      endTime: endTime || '23:59',
      reason: encodedReason,
      staffId: normStaffId
    }));

    const inserted = await insertTenantBlocks(tenantId, toInsert);
    const parsed = inserted.map((b) => parseBlockRecord(b, staffList));
    return res.status(201).json(parsed.length === 1 ? parsed[0] : parsed);
  } catch (err) {
    return next(err);
  }
});

router.delete('/blocks/:id', requireAdminAuth, async (req, res, next) => {
  try {
    await deleteTenantBlock(req.tenant.id, req.params.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// CLIENT PACKAGES
// =========================================================================
router.post('/client-packages', requireAdminAuth, async (req, res, next) => {
  try {
    const { clientName, clientPhone, packageName, serviceId, totalSessions, validityDays, notes } = req.body || {};
    if (!clientName || !clientPhone) {
      return res.status(400).json({ ok: false, error: 'O nome e o telefone da cliente são obrigatórios.' });
    }

    const cleanPhone = String(clientPhone).replace(/\D/g, '');
    const sessions = parseInt(totalSessions, 10) || 4;
    const days = parseInt(validityDays, 10) || 120;

    const createdDate = new Date();
    const expireDate = new Date(createdDate.getTime() + days * 24 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const expiresAt = `${expireDate.getFullYear()}-${pad(expireDate.getMonth() + 1)}-${pad(expireDate.getDate())}`;

    const created = await insertTenantClientPackage(req.tenant.id, {
      id: `cpkg-${Date.now()}`,
      clientName: String(clientName).trim(),
      clientPhone: cleanPhone,
      clientPhoneFormatted: clientPhone,
      serviceId: serviceId || null,
      packageName: packageName || 'Pacote Promocional',
      totalSessions: sessions,
      usedSessions: 0,
      remainingSessions: sessions,
      status: 'active',
      createdAt: createdDate.toISOString().split('T')[0],
      expiresAt,
      notes: notes || '',
      history: []
    });

    return res.status(201).json(created);
  } catch (err) {
    return next(err);
  }
});

router.post('/client-packages/:id/consume', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;
    const { appointmentId, serviceName, date, time } = req.body || {};

    const allPkgs = await getTenantClientPackages(tenantId);
    const pkg = allPkgs.find((p) => p.id === id);
    if (!pkg) return res.status(404).json({ ok: false, error: 'Pacote de cliente não encontrado.' });

    const currentUsed = Number(pkg.usedSessions || 0);
    const total = Number(pkg.totalSessions || 1);
    if (currentUsed >= total) {
      return res.status(400).json({ ok: false, error: 'Todas as sessões deste pacote já foram utilizadas.' });
    }

    const newUsed = currentUsed + 1;
    const remaining = Math.max(0, total - newUsed);
    const newStatus = remaining <= 0 ? 'completed' : 'active';
    const history = Array.isArray(pkg.history) ? [...pkg.history] : [];
    history.push({
      appointmentId: appointmentId || '',
      serviceName: serviceName || 'Sessão de Pacote',
      date: date || todayInSaoPaulo(),
      time: time || '',
      consumedAt: new Date().toISOString()
    });

    const updated = await updateTenantClientPackage(tenantId, id, {
      usedSessions: newUsed,
      remainingSessions: remaining,
      status: newStatus,
      history
    });

    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

router.put('/client-packages/:id', requireAdminAuth, async (req, res, next) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;
    const allPkgs = await getTenantClientPackages(tenantId);
    const existing = allPkgs.find((p) => p.id === id);
    if (!existing) return res.status(404).json({ ok: false, error: 'Pacote não encontrado.' });

    const merged = { ...existing, ...(req.body || {}), id };
    if (merged.totalSessions !== undefined && merged.usedSessions !== undefined) {
      merged.remainingSessions = Math.max(0, Number(merged.totalSessions) - Number(merged.usedSessions));
      if (merged.remainingSessions <= 0) merged.status = 'completed';
      else if (merged.status === 'completed' && merged.remainingSessions > 0) merged.status = 'active';
    }

    const updated = await updateTenantClientPackage(tenantId, id, merged);
    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

router.delete('/client-packages/:id', requireAdminAuth, async (req, res, next) => {
  try {
    await deleteTenantClientPackage(req.tenant.id, req.params.id);
    return res.json({ success: true, message: 'Pacote excluído com sucesso.' });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// WHATSAPP INSTANCE CONTROLLER & AUTOMATIONS
// =========================================================================
router.get('/whatsapp/status', requireAdminAuth, async (req, res) => {
  const cfg = whatsappModule.getEvolutionConfig(req.tenant);
  if (!cfg.instance) {
    return res.json({
      instance: '',
      state: 'not_configured',
      connected: false,
      workerOnline: false,
      dispatchEnabled: false,
      dispatchPaused: true,
      transport: cfg.transport
    });
  }

  if (supabase && cfg.transport === 'queue') {
    try {
      const { data: row, error } = await supabase
        .from('whatsapp_worker_state')
        .select('*')
        .eq('instance_name', cfg.instance)
        .maybeSingle();

      if (!error) {
        if (!row) {
          return res.json({
            instance: cfg.instance,
            state: 'worker_offline',
            connected: false,
            workerOnline: false,
            dispatchEnabled: false,
            dispatchPaused: true,
            lastHeartbeatAt: null,
            queueStats: { pending: 0, processing: 0, sent: 0, failed: 0, uncertain: 0, expired: 0, cancelled: 0 },
            transport: 'queue'
          });
        }
        const hbMs = row.last_heartbeat_at ? new Date(row.last_heartbeat_at).getTime() : 0;
        const workerOnline = hbMs > 0 && Date.now() - hbMs <= 95 * 1000;
        const state = workerOnline ? row.connection_state || 'close' : 'worker_offline';
        const dispatchEnabled = Boolean(row.dispatch_enabled);
        const rawStats = row.queue_stats && typeof row.queue_stats === 'object' ? row.queue_stats : {};
        return res.json({
          instance: cfg.instance,
          state,
          connected: Boolean(workerOnline && (row.connected || state === 'open')),
          workerOnline,
          workerHostname: row.worker_hostname || null,
          dispatchEnabled,
          dispatchPaused: !dispatchEnabled,
          lastHeartbeatAt: row.last_heartbeat_at || null,
          queueStats: {
            pending: Number(rawStats.pending || 0),
            processing: Number(rawStats.processing || 0),
            sent: Number(rawStats.sent || 0),
            failed: Number(rawStats.failed || 0),
            uncertain: Number(rawStats.uncertain || 0),
            expired: Number(rawStats.expired || 0),
            cancelled: Number(rawStats.cancelled || 0)
          },
          evolutionVersion: row.evolution_version || null,
          lastError: row.last_error || null,
          transport: 'queue'
        });
      }
      if (!whatsappModule.isQueueUnavailableOrDenied(error) || !cfg.allowDirectFallback || !cfg.url || !cfg.apiKey) {
        return res.json({ instance: cfg.instance, state: 'error', connected: false, error: error.message, transport: 'queue' });
      }
    } catch (err) {
      if (!cfg.allowDirectFallback || !cfg.url || !cfg.apiKey) {
        return res.json({ instance: cfg.instance, state: 'error', connected: false, error: err.message, transport: 'queue' });
      }
    }
  }

  if (!cfg.url || !cfg.apiKey) {
    return res.json({ instance: cfg.instance, state: 'worker_offline', connected: false, workerOnline: false, transport: cfg.transport });
  }

  try {
    const resp = await fetch(`${cfg.url}/instance/connectionState/${encodeURIComponent(cfg.instance)}`, {
      headers: { apikey: cfg.apiKey }
    });
    const data = await resp.json();
    const state = data?.instance?.state || data?.state || 'close';
    return res.json({ instance: cfg.instance, state, connected: state === 'open', transport: 'direct' });
  } catch (err) {
    return res.json({ instance: cfg.instance, state: 'error', connected: false, error: err.message, transport: 'direct' });
  }
});

router.post('/whatsapp/pairing-code', requireAdminAuth, async (req, res) => {
  const cfg = whatsappModule.getEvolutionConfig(req.tenant);
  const rawPhone = String(req.body?.phone || '').replace(/\D/g, '');
  if (!rawPhone || rawPhone.length < 10) {
    return res.status(400).json({ ok: false, error: 'Número de telefone inválido. Informe DDD + Número do WhatsApp.' });
  }
  const formatted = !rawPhone.startsWith('55') || rawPhone.length <= 11 ? `55${rawPhone}` : rawPhone;

  if (supabase && cfg.transport === 'queue') {
    try {
      const result = await whatsappModule.dispatchWorkerCommand(req.tenant, 'request_pairing_code', { phone: formatted }, 15000);
      return res.json(result);
    } catch (err) {
      if (!whatsappModule.isQueueUnavailableOrDenied(err) || !cfg.allowDirectFallback || !cfg.url || !cfg.apiKey) {
        return res.status(502).json({ ok: false, error: err.message });
      }
    }
  }

  if (!cfg.url || !cfg.apiKey) {
    return res.status(503).json({ ok: false, error: 'Evolution API não configurada para conexão direta.' });
  }

  try {
    await fetch(`${cfg.url}/instance/logout/${encodeURIComponent(cfg.instance)}`, {
      method: 'DELETE',
      headers: { apikey: cfg.apiKey }
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, 600));
    const resp = await fetch(`${cfg.url}/instance/connect/${encodeURIComponent(cfg.instance)}?number=${formatted}`, {
      headers: { apikey: cfg.apiKey }
    });
    const data = await resp.json();
    if (data.pairingCode) return res.json({ ok: true, pairingCode: data.pairingCode });
    return res.json({ ok: false, error: 'Não foi possível gerar o código.', raw: data });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/whatsapp/qrcode', requireAdminAuth, async (req, res) => {
  const cfg = whatsappModule.getEvolutionConfig(req.tenant);
  if (supabase && cfg.transport === 'queue') {
    try {
      const result = await whatsappModule.dispatchWorkerCommand(req.tenant, 'get_qrcode', {}, 15000);
      return res.json(result);
    } catch (err) {
      if (!whatsappModule.isQueueUnavailableOrDenied(err) || !cfg.allowDirectFallback || !cfg.url || !cfg.apiKey) {
        return res.status(502).json({ error: err.message });
      }
    }
  }
  if (!cfg.url || !cfg.apiKey) {
    return res.status(503).json({ error: 'Evolution API não configurada para conexão direta.' });
  }
  try {
    const resp = await fetch(`${cfg.url}/instance/connect/${encodeURIComponent(cfg.instance)}`, {
      headers: { apikey: cfg.apiKey }
    });
    return res.json(await resp.json());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/whatsapp/disconnect', requireAdminAuth, async (req, res) => {
  const cfg = whatsappModule.getEvolutionConfig(req.tenant);
  if (supabase && cfg.transport === 'queue') {
    try {
      const result = await whatsappModule.dispatchWorkerCommand(req.tenant, 'disconnect', {}, 15000);
      return res.json(result);
    } catch (err) {
      if (!whatsappModule.isQueueUnavailableOrDenied(err) || !cfg.allowDirectFallback || !cfg.url || !cfg.apiKey) {
        return res.status(502).json({ error: err.message });
      }
    }
  }
  if (!cfg.url || !cfg.apiKey) {
    return res.status(503).json({ error: 'Evolution API não configurada para conexão direta.' });
  }
  try {
    const resp = await fetch(`${cfg.url}/instance/logout/${encodeURIComponent(cfg.instance)}`, {
      method: 'DELETE',
      headers: { apikey: cfg.apiKey }
    });
    return res.json(await resp.json());
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/whatsapp/queue', requireAdminAuth, async (req, res) => {
  if (!supabase) {
    return res.json({ ok: true, mode: 'test', summary: {}, items: [] });
  }
  try {
    const { data: items, error } = await supabase
      .from('whatsapp_message_queue')
      .select(
        'id, appointment_id, instance_name, recipient_phone, message_type, status, priority, attempts, max_attempts, scheduled_for, expires_at, next_retry_at, sent_at, last_error, created_at'
      )
      .eq('tenant_id', req.tenant.id)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) return res.status(500).json({ ok: false, error: error.message });

    const summary = { pending: 0, processing: 0, sent: 0, failed: 0, uncertain: 0, expired: 0, cancelled: 0 };
    for (const item of items || []) {
      if (summary[item.status] !== undefined) summary[item.status]++;
    }
    return res.json({ ok: true, summary, items: (items || []).slice(0, 25) });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/whatsapp/automations', requireAdminAuth, async (req, res, next) => {
  try {
    const settings = await getTenantSettingsInternal(req.tenant.id);
    return res.json({ ...DEFAULT_WHATSAPP_AUTOMATIONS, ...(settings?.whatsappAutomations || {}) });
  } catch (err) {
    return next(err);
  }
});

router.post('/whatsapp/automations', requireAdminAuth, async (req, res, next) => {
  try {
    const internal = await getTenantSettingsInternal(req.tenant.id, { bypassCache: true });
    const updatedAutomations = { ...DEFAULT_WHATSAPP_AUTOMATIONS, ...(req.body || {}) };
    await saveTenantSettingsInternal(req.tenant.id, {
      ...internal,
      whatsappAutomations: updatedAutomations
    });
    return res.json({ success: true, automations: updatedAutomations });
  } catch (err) {
    return next(err);
  }
});

router.get('/whatsapp/run-automations', requireAdminAuth, async (req, res) => {
  const force = req.query?.force === '1' || req.query?.force === 'true';
  const result = await whatsappModule.runWhatsAppAutomationsBatch({
    force,
    onlyTenantId: req.tenant.id
  });
  return res.json(result);
});

router.post('/whatsapp/run-automations', requireAdminAuth, async (req, res) => {
  const result = await whatsappModule.runWhatsAppAutomationsBatch({
    force: true,
    onlyTenantId: req.tenant.id
  });
  return res.json(result);
});

router.post('/whatsapp/monitor/test-alert', requireAdminAuth, async (req, res) => {
  const monCfg = whatsappModule.getWorkerMonitorConfig();
  if (!monCfg.alertUrl) {
    return res.status(400).json({ ok: false, error: 'NTFY_ALERT_URL não configurada no servidor.' });
  }
  const nowFmt = formatMonitorTimestampSP(new Date());
  const pushRes = await whatsappModule.sendNtfyNotification({
    url: monCfg.alertUrl,
    title: `Teste de Monitoramento - ${req.tenant.name}`,
    priority: 'high',
    tags: 'white_check_mark',
    message: `✅ Disparo de teste do monitoramento do servidor WhatsApp (${req.tenant.name} - ${nowFmt}).`
  });
  return res.status(pushRes.ok ? 200 : 502).json(pushRes);
});

module.exports = router;
