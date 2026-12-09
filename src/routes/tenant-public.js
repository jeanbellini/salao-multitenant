const express = require('express');
const {
  getTenantSettingsInternal,
  sanitizePublicSettings,
  getTenantCategories,
  getTenantServices,
  getTenantServiceById,
  getServiceInfo,
  getTenantStaff,
  getTenantBlocks,
  parseBlockRecord,
  getTenantAppointmentById,
  sanitizeAppointmentForPublicClient,
  insertTenantAppointment,
  getTenantClientPackages,
  getAllowedPaymentModesServer,
  getCombinedAllowedPaymentModesServer,
  calculateServerDeposit
} = require('../data-access');
const {
  extractBearerToken,
  isRequestAdmin,
  generateAppointmentAccessToken,
  extractAppointmentAccessToken,
  verifyAppointmentAccessToken
} = require('../auth');
const { setReadCacheHeaders } = require('../cache');
const { computeSlots, findAppointmentConflict } = require('../slots');
const { createPixPaymentForTenant } = require('../mercadopago');
const { sendAppointmentWhatsApp } = require('../whatsapp');
const {
  getBrazilNow,
  toMins,
  normalizePhoneCompare,
  generateUniqueAppointmentId,
  getTenantPublicUrl
} = require('../utils');

const router = express.Router({ mergeParams: true });

router.get('/settings', async (req, res, next) => {
  try {
    const hasBearer = Boolean(extractBearerToken(req));
    const isAdmin = hasBearer ? await isRequestAdmin(req) : false;
    const internal = await getTenantSettingsInternal(req.tenant.id);
    setReadCacheHeaders(res, isAdmin || hasBearer, 60, 120);
    return res.json(sanitizePublicSettings(internal, isAdmin));
  } catch (err) {
    return next(err);
  }
});

router.get('/categories', async (req, res, next) => {
  try {
    const hasBearer = Boolean(extractBearerToken(req));
    const isAdmin = hasBearer ? await isRequestAdmin(req) : false;
    const categories = await getTenantCategories(req.tenant.id);
    setReadCacheHeaders(res, isAdmin || hasBearer, 60, 120);
    return res.json(categories);
  } catch (err) {
    return next(err);
  }
});

router.get('/services', async (req, res, next) => {
  try {
    const hasBearer = Boolean(extractBearerToken(req));
    const isAdmin = hasBearer ? await isRequestAdmin(req) : false;
    const services = await getTenantServices(req.tenant.id);
    setReadCacheHeaders(res, isAdmin || hasBearer, 60, 120);
    return res.json(services);
  } catch (err) {
    return next(err);
  }
});

router.get('/services/:id/image', async (req, res, next) => {
  try {
    const svc = await getTenantServiceById(req.tenant.id, req.params.id);
    const img = svc?.image || '';
    if (typeof img === 'string' && /^https?:\/\//i.test(img)) {
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600');
      return res.redirect(302, img);
    }
    if (typeof img === 'string' && img.startsWith('data:image/')) {
      const match = img.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (match) {
        res.setHeader('Content-Type', match[1]);
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600');
        return res.send(Buffer.from(match[2], 'base64'));
      }
    }
    return res.status(404).json({ ok: false, error: 'Imagem não encontrada.' });
  } catch (err) {
    return next(err);
  }
});

router.get('/staff', async (req, res, next) => {
  try {
    const hasBearer = Boolean(extractBearerToken(req));
    const isAdmin = hasBearer ? await isRequestAdmin(req) : false;
    setReadCacheHeaders(res, isAdmin || hasBearer, 60, 120);
    const staffList = await getTenantStaff(req.tenant.id);

    if (!isAdmin) {
      return res.json(
        staffList.map((st) => ({
          id: st.id,
          name: st.name,
          role: st.role,
          color: st.color,
          active: st.active !== false
        }))
      );
    }
    return res.json(staffList);
  } catch (err) {
    return next(err);
  }
});

router.get('/slots', async (req, res, next) => {
  try {
    const { date, duration, staffId, includeAllState, serviceId } = req.query;
    if (!date || !duration) {
      return res.status(400).json({ ok: false, error: 'Parâmetros date e duration são obrigatórios.' });
    }
    if (includeAllState === 'true') {
      const isAdmin = await isRequestAdmin(req);
      if (!isAdmin) {
        return res.status(401).json({ ok: false, error: 'Acesso restrito para visão detalhada de horários.' });
      }
    }
    const result = await computeSlots({
      tenantId: req.tenant.id,
      date,
      duration,
      staffId,
      includeAllState,
      serviceId
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/blocks', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    const hasBearer = Boolean(extractBearerToken(req));
    const isAdmin = hasBearer ? await isRequestAdmin(req) : false;
    const [rawList, staffList] = await Promise.all([
      getTenantBlocks(req.tenant.id),
      isAdmin ? getTenantStaff(req.tenant.id) : Promise.resolve([])
    ]);
    const blockList = rawList.map((b) => parseBlockRecord(b, staffList)).filter(Boolean);

    if (!isAdmin) {
      return res.json(
        blockList.map((b) => ({
          id: b.id,
          date: b.date,
          startTime: b.startTime,
          endTime: b.endTime,
          fullDay: b.fullDay,
          staffId: b.staffId || null,
          reason:
            b.reason && b.reason.startsWith('[EXTRA]')
              ? '[EXTRA]'
              : b.reason && b.reason.startsWith('[SLOT_OFF]')
                ? '[SLOT_OFF]'
                : 'Indisponível'
        }))
      );
    }
    return res.json(blockList);
  } catch (err) {
    return next(err);
  }
});

router.get('/appointments/:id', async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    const isAdmin = await isRequestAdmin(req);
    if (!isAdmin) {
      const aptToken = extractAppointmentAccessToken(req);
      if (!verifyAppointmentAccessToken(req.tenant.id, req.params.id, aptToken)) {
        return res.status(401).json({
          ok: false,
          error: 'Autorização de acompanhamento ausente ou inválida.'
        });
      }
    }

    const apt = await getTenantAppointmentById(req.tenant.id, req.params.id);
    if (!apt) {
      return res.status(404).json({ ok: false, error: 'Agendamento não encontrado.' });
    }
    return res.json(isAdmin ? apt : sanitizeAppointmentForPublicClient(apt));
  } catch (err) {
    return next(err);
  }
});

router.post('/appointments', async (req, res, next) => {
  try {
    const tenant = req.tenant;
    const isAdmin = await isRequestAdmin(req);
    const settings = await getTenantSettingsInternal(tenant.id, { bypassCache: true });

    const data = { ...(req.body || {}) };
    if (data.createdByAdmin && !isAdmin) {
      return res.status(401).json({
        ok: false,
        error: 'Sessão administrativa expirada. Por favor, digite o PIN novamente para agendar.'
      });
    }
    if (!data.date || !data.time || !data.clientName || !data.clientPhone) {
      return res.status(400).json({
        ok: false,
        error: 'Dados obrigatórios do agendamento incompletos (data, hora, nome ou telefone).'
      });
    }

    // 1. Resolver procedimento(s) e profissional
    const svcInfo = await getServiceInfo(tenant.id, data.serviceId);
    if (!isAdmin && (!svcInfo.found || svcInfo.active === false)) {
      return res.status(400).json({ ok: false, error: 'Procedimento inválido ou indisponível no catálogo.' });
    }

    const extraServiceInfos = [];
    const seenServiceIds = new Set(data.serviceId ? [String(data.serviceId)] : []);
    if (Array.isArray(data.addons) && data.addons.length > 0) {
      for (const rawAddon of data.addons) {
        if (!rawAddon || !rawAddon.id) continue;
        const aid = String(rawAddon.id);
        if (seenServiceIds.has(aid)) continue;
        seenServiceIds.add(aid);
        const addonInfo = await getServiceInfo(tenant.id, aid);
        if (!isAdmin && (!addonInfo.found || addonInfo.active === false)) {
          return res.status(400).json({ ok: false, error: 'Um dos procedimentos selecionados está indisponível no catálogo.' });
        }
        if (addonInfo.found) extraServiceInfos.push(addonInfo);
      }
    }

    const allSelectedServiceInfos = [svcInfo, ...extraServiceInfos].filter((x) => x && x.found);
    const depositRuleSvc = allSelectedServiceInfos.find((x) => Number(x.customDepositAmount || 0) > 0) || svcInfo;

    let resolvedStaffId = data.staffId || null;
    let resolvedStaffName = data.staffName || '';

    const staffCloud = await getTenantStaff(tenant.id);
    const activeStaffCloud = (staffCloud || []).filter((s) => s.active !== false);
    if (activeStaffCloud.length > 0) {
      let pool = activeStaffCloud;
      if (svcInfo.eligibleStaffIds.length > 0) {
        pool = activeStaffCloud.filter((s) => svcInfo.eligibleStaffIds.includes(s.id));
        if (pool.length === 0) {
          return res.status(409).json({
            ok: false,
            error: 'Nenhuma profissional habilitada para este procedimento está ativa no momento.'
          });
        }
      }
      for (const extraInfo of extraServiceInfos) {
        if (extraInfo.eligibleStaffIds.length > 0) {
          pool = pool.filter((s) => extraInfo.eligibleStaffIds.includes(s.id));
          if (pool.length === 0) {
            return res.status(400).json({
              ok: false,
              error: 'Os procedimentos selecionados são realizados por profissionais diferentes. Agende-os separadamente.'
            });
          }
        }
      }
      if (resolvedStaffId) {
        const match = pool.find((s) => s.id === resolvedStaffId);
        if (!match) {
          return res.status(400).json({
            ok: false,
            error: 'Esta profissional não está habilitada para realizar todos os procedimentos selecionados.'
          });
        }
        resolvedStaffName = match.name;
      } else {
        resolvedStaffId = pool[0].id;
        resolvedStaffName = pool[0].name;
      }
    }

    // 1b. Soma oficial de procedimentos selecionados
    let totalDurationServer = Number(svcInfo.found ? svcInfo.duration || 60 : data.duration || 60);
    let addonsPriceServer = 0;
    const cleanAddons = extraServiceInfos.map((addonInfo) => {
      addonsPriceServer += addonInfo.price;
      totalDurationServer += Number(addonInfo.duration || 0);
      return {
        id: addonInfo.id,
        name: addonInfo.name,
        price: addonInfo.price,
        duration: addonInfo.duration
      };
    });
    const combinedServiceNameServer = svcInfo.found
      ? cleanAddons.length > 0
        ? [svcInfo.name, ...cleanAddons.map((a) => a.name)].join(' + ')
        : svcInfo.name
      : data.serviceName || 'Procedimento';
    const combinedTotalPriceServer =
      Math.round(((svcInfo.found ? svcInfo.price : Number(data.servicePrice || 0)) + addonsPriceServer) * 100) / 100;

    if (isAdmin) {
      if (cleanAddons.length > 0) data.addons = cleanAddons;
      if (!data.duration) data.duration = totalDurationServer;
      if (!data.serviceName) data.serviceName = combinedServiceNameServer;
      if (data.servicePrice === undefined && svcInfo.found) data.servicePrice = svcInfo.price;
      if (data.totalPrice === undefined && !data.isPackageSession) data.totalPrice = combinedTotalPriceServer;
    } else {
      data.addons = cleanAddons;
      data.duration = totalDurationServer;
      data.serviceName = combinedServiceNameServer;

      if (data.isPackageSession) {
        if (cleanAddons.length > 0) {
          return res.status(400).json({
            ok: false,
            error: 'Para utilizar saldo de pacote (R$ 0,00), agende apenas o procedimento do pacote separadamente.'
          });
        }
        const allPkgs = await getTenantClientPackages(tenant.id);
        const normClient = normalizePhoneCompare(data.clientPhone);
        const matchedPkg = (allPkgs || []).find((p) => {
          if (!p || p.id !== data.clientPackageId) return false;
          if (p.status !== 'active') return false;
          const rem =
            p.remainingSessions !== undefined
              ? Number(p.remainingSessions)
              : Number(p.totalSessions || 0) - Number(p.usedSessions || 0);
          if (rem <= 0) return false;
          return normClient.length >= 10 && normalizePhoneCompare(p.clientPhone) === normClient;
        });
        if (!matchedPkg) {
          return res.status(400).json({
            ok: false,
            error: 'Pacote de sessões inválido, esgotado ou não pertence a este telefone.'
          });
        }
        data.servicePrice = svcInfo.price;
        data.totalPrice = 0;
        data.pixDepositAmount = 0;
        data.chosenPaymentMode = 'package_credit';
        data.packageName = matchedPkg.packageName || '';
      } else {
        data.servicePrice = svcInfo.price;
        data.totalPrice = Math.round((svcInfo.price + addonsPriceServer) * 100) / 100;

        const chosenMode = data.chosenPaymentMode || 'salon';
        const allowedModes = getCombinedAllowedPaymentModesServer(allSelectedServiceInfos, settings);
        if (!allowedModes.includes(chosenMode)) {
          return res.status(400).json({
            ok: false,
            error: 'Esta forma de pagamento não está habilitada para este procedimento.'
          });
        }
        data.chosenPaymentMode = chosenMode;
        delete data.pixDepositAmount;
      }

      const { todayStr: brToday, currentMins: brMins } = getBrazilNow();
      if (data.date < brToday || (data.date === brToday && toMins(data.time) < brMins)) {
        return res.status(400).json({ ok: false, error: 'Este horário já passou. Escolha outro horário.' });
      }
      const daySlots = await computeSlots({
        tenantId: tenant.id,
        date: data.date,
        duration: Number(data.duration || 60),
        staffId: resolvedStaffId,
        includeAllState: 'true',
        serviceId: data.serviceId || null
      });
      const slotOk = (daySlots.slots || []).some((s) => s.time === data.time && s.status === 'available');
      if (!slotOk) {
        return res.status(409).json({
          ok: false,
          error: 'Este horário não está mais disponível para esta profissional. Por favor, escolha outro horário.'
        });
      }
    }

    const isPackageCredit = Boolean(data.isPackageSession && data.chosenPaymentMode === 'package_credit');
    const isSalonPay = data.chosenPaymentMode === 'salon';
    const isAdminDirectConfirm = Boolean(isAdmin && data.createdByAdmin && data.status === 'confirmed');

    // 2. Prevenir conflito de horário
    if (!isAdmin || !data.forceSlot) {
      const conflict = await findAppointmentConflict({
        tenantId: tenant.id,
        date: data.date,
        time: data.time,
        duration: Number(data.duration || 60),
        staffId: resolvedStaffId
      });
      if (conflict) {
        return res.status(409).json({
          ok: false,
          error: 'Este horário acabou de ser reservado para esta profissional. Por favor, selecione outro horário disponível.'
        });
      }
    }

    const requiresManualReview = Boolean(!isAdmin && !isPackageCredit && settings?.requireManualApproval !== false);
    let deposit = 0;
    let status = isPackageCredit
      ? 'pending_package_approval'
      : requiresManualReview
        ? 'pending_approval'
        : 'confirmed';
    let pixStatus = isPackageCredit ? 'exempt' : isAdminDirectConfirm ? data.pixStatus || 'paid' : 'waived';
    let expiresAt = null;
    let pixPaymentData = {
      staffId: resolvedStaffId,
      staffName: resolvedStaffName,
      requiresManualApproval: requiresManualReview,
      chosenPaymentMode: data.chosenPaymentMode || 'salon',
      ...(isPackageCredit
        ? { isPackageSession: true, packageName: data.packageName || '', clientPackageId: data.clientPackageId || '' }
        : {})
    };

    let initialId = generateUniqueAppointmentId();

    if (isPackageCredit) {
      deposit = 0;
    } else if (isAdminDirectConfirm) {
      deposit = Number(data.pixDepositAmount ?? data.totalPrice ?? 0);
    } else if (!isSalonPay && settings?.pixRequired && (!isAdmin || data.status !== 'confirmed')) {
      status = 'pending_pix';
      pixStatus = 'pending';
      if (data.chosenPaymentMode === 'full') {
        deposit = Number(data.totalPrice);
      } else if (isAdmin && data.pixDepositAmount !== undefined) {
        deposit = Number(data.pixDepositAmount);
      } else {
        deposit = calculateServerDeposit(Number(data.totalPrice || 0), depositRuleSvc, settings);
      }

      const holdMs = (settings.reservationHoldMinutes || 15) * 60 * 1000;
      expiresAt = new Date(Date.now() + holdMs).toISOString();

      const mpPix = await createPixPaymentForTenant({
        tenant,
        settings,
        appointmentId: initialId,
        deposit,
        serviceName: data.serviceName,
        clientName: data.clientName,
        clientEmail: data.clientEmail,
        req
      });

      pixPaymentData = {
        ...pixPaymentData,
        ...mpPix
      };
    }

    const aptPayload = {
      id: initialId,
      clientName: String(data.clientName).trim(),
      clientPhone: String(data.clientPhone).trim(),
      serviceId: svcInfo.found ? svcInfo.id : null,
      serviceName: data.serviceName || 'Procedimento',
      servicePrice: Number(data.servicePrice || 0),
      staffId: resolvedStaffId,
      staffName: resolvedStaffName,
      addons: Array.isArray(data.addons) ? data.addons : [],
      totalPrice: Number(data.totalPrice || 0),
      date: data.date,
      time: data.time,
      duration: Number(data.duration || 60),
      status,
      pixDepositAmount: deposit,
      pixStatus,
      pixPaymentData,
      chosenPaymentMode: data.chosenPaymentMode || 'salon',
      notes: data.notes || '',
      hasPreviousNails: data.hasPreviousNails || 'Não',
      isPackageSession: isPackageCredit,
      packageName: data.packageName || '',
      createdAt: data.createdAt || new Date().toISOString(),
      expiresAt
    };

    let createdApt = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        createdApt = await insertTenantAppointment(tenant.id, aptPayload);
        break;
      } catch (insErr) {
        if (insErr.code === '23505' && attempt < 2) {
          aptPayload.id = generateUniqueAppointmentId();
          continue;
        }
        throw insErr;
      }
    }

    const bookingLink = getTenantPublicUrl(tenant, req);
    await Promise.race([
      sendAppointmentWhatsApp(tenant, createdApt, settings, 'created', bookingLink),
      new Promise((resolve) => setTimeout(resolve, 3500))
    ]).catch((err) => {
      console.warn('[WhatsApp] Erro ao enviar notificação:', err.message);
    });

    const accessToken = generateAppointmentAccessToken(tenant.id, createdApt.id);
    return res.status(201).json(
      isAdmin ? { ...createdApt, accessToken } : sanitizeAppointmentForPublicClient(createdApt, accessToken)
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/client-packages', async (req, res, next) => {
  try {
    const { phone } = req.query;
    const isAdmin = await isRequestAdmin(req);
    if (!isAdmin && !phone) {
      return res.status(401).json({ ok: false, error: 'Acesso restrito.' });
    }

    let list = await getTenantClientPackages(req.tenant.id);
    if (phone) {
      const normQuery = normalizePhoneCompare(phone);
      if (normQuery.length < 10) return res.json([]);
      list = list.filter((p) => normalizePhoneCompare(p.clientPhone) === normQuery);

      if (!isAdmin) {
        return res.json(
          list.map((p) => ({
            id: p.id,
            clientName: String(p.clientName || '').trim().split(/\s+/)[0] || '',
            packageName: p.packageName,
            serviceId: p.serviceId,
            totalSessions: p.totalSessions,
            usedSessions: p.usedSessions,
            remainingSessions: p.remainingSessions,
            status: p.status,
            expiresAt: p.expiresAt
          }))
        );
      }
    }

    return res.json(list);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
