const {
  supabase,
  isTestMode,
  testStore,
  isMissingTableError,
  isPermissionError
} = require('./supabase');
const {
  listTenants,
  getTenantSettingsInternal,
  getTenantServices,
  getPlatformRuntimeState,
  savePlatformRuntimeState
} = require('./data-access');
const { recentlySentAutomationsCache } = require('./cache');
const {
  DEFAULT_WHATSAPP_AUTOMATIONS,
  normalizeWhatsAppPhone,
  getRelativeAppointmentDayInfo,
  formatMonitorTimestampSP,
  isInactiveAppointmentStatus,
  getTenantPublicUrl
} = require('./utils');

let isRunningAutomations = false;
let lastAutomationRunAt = 0;
let isCheckingWorkerHealth = false;
const AUTOMATION_MIN_INTERVAL_MS = 5 * 60 * 1000;

function getEvolutionConfig(tenant = null) {
  const url = String(process.env.EVOLUTION_URL || '').trim().replace(/\/+$/, '');
  const apiKey = String(process.env.EVOLUTION_API_KEY || '').trim();
  const instance = String(tenant?.evolutionInstance || tenant?.slug || '').trim();
  const rawTransport = String(process.env.WHATSAPP_TRANSPORT || '').trim().toLowerCase();
  const transport = rawTransport || (supabase ? 'queue' : 'direct');
  const rawFallback = process.env.WHATSAPP_ALLOW_DIRECT_FALLBACK;
  const allowDirectFallback =
    rawFallback !== undefined
      ? String(rawFallback).trim().toLowerCase() === 'true'
      : rawTransport !== 'queue';
  return { url, apiKey, instance, transport, allowDirectFallback };
}

function isQueueUnavailableOrDenied(error) {
  return isMissingTableError(error) || isPermissionError(error);
}

function formatCustomWhatsAppTemplate(template, data) {
  if (!template) return '';
  let text = String(template);

  if (data.diaAtendimento && !text.includes('{dia_atendimento}')) {
    const dateSuffix = !text.includes('{data}') && data.dateFormatted ? ` (${data.dateFormatted})` : '';
    text = text.replace(/\b(amanhã|amanha|hoje)\s+às\b/gi, `${data.diaAtendimento}${dateSuffix} às`);
  }

  const motivoBlock = data.rejectionReason ? `📌 *Motivo:* ${String(data.rejectionReason).trim()}` : '';

  return text
    .replace(/\{cliente\}/g, data.clientName || 'Cliente')
    .replace(/\{servico\}/g, data.serviceName || 'Procedimento')
    .replace(/\{dia_atendimento\}/g, data.diaAtendimento || (data.dateFormatted ? `no dia ${data.dateFormatted}` : ''))
    .replace(/\{dia_semana\}/g, data.diaSemana || '')
    .replace(/\{data\}/g, data.dateFormatted || data.date || '')
    .replace(/\{horario\}/g, data.time || '')
    .replace(/\{profissional\}/g, data.staffName || '')
    .replace(/\{valor\}/g, data.totalPrice ? `R$ ${Number(data.totalPrice).toFixed(2).replace('.', ',')}` : '')
    .replace(/\{estudio\}/g, data.studioName || 'Nosso Espaço')
    .replace(/\{endereco\}/g, data.address || '')
    .replace(/\{dias\}/g, String(data.days || 20))
    .replace(/\{link\}/g, data.bookingLink || '')
    .replace(/\{instagram\}/g, data.instagram || '')
    .replace(/\{motivo\}/g, motivoBlock)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function sendDirectEvolutionText(instanceName, phone, messageText, delayMs = 1000) {
  const cfg = getEvolutionConfig();
  if (!cfg.url || !cfg.apiKey || !instanceName) {
    return { ok: false, error: 'evolution_not_configured' };
  }
  const resp = await fetch(`${cfg.url}/message/sendText/${encodeURIComponent(instanceName)}`, {
    method: 'POST',
    headers: {
      apikey: cfg.apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      number: phone,
      text: messageText,
      options: { delay: delayMs, presence: 'composing' }
    })
  });
  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
  }
  return { ok: true, mode: 'direct' };
}

async function enqueueWhatsAppMessage({
  tenant,
  recipientPhone,
  messageText,
  messageType = 'generic',
  appointmentId = null,
  dedupKey = null,
  priority = 5,
  scheduledFor = null,
  expiresAt = null,
  metadata = {},
  delayMs = 1000
}) {
  if (!tenant?.id || !recipientPhone || !messageText) return { ok: false, skipped: 'empty_payload' };
  if (tenant.whatsappDispatchEnabled === false) return { ok: false, skipped: 'dispatch_disabled' };

  const phone = normalizeWhatsAppPhone(recipientPhone);
  if (!phone) return { ok: false, skipped: 'invalid_phone' };

  const cfg = getEvolutionConfig(tenant);
  const instanceName = cfg.instance;
  if (!instanceName) return { ok: false, skipped: 'missing_instance' };

  const nowIso = new Date().toISOString();
  const row = {
    tenant_id: tenant.id,
    dedup_key: dedupKey || null,
    appointment_id: appointmentId ? String(appointmentId) : null,
    instance_name: instanceName,
    recipient_phone: phone,
    message_text: String(messageText),
    message_type: String(messageType || 'generic'),
    status: 'pending',
    priority: Number.isFinite(Number(priority)) ? Number(priority) : 5,
    scheduled_for: scheduledFor || nowIso,
    expires_at: expiresAt || null,
    next_retry_at: scheduledFor || nowIso,
    metadata: metadata && typeof metadata === 'object' ? metadata : {},
    created_at: nowIso
  };

  if (process.env.DISABLE_WHATSAPP_SEND === 'true' || (isTestMode && !supabase)) {
    if (isTestMode && !supabase) {
      if (dedupKey && testStore.whatsappQueue.some((q) => q.tenant_id === tenant.id && q.dedup_key === dedupKey)) {
        return { ok: true, queued: true, deduplicated: true };
      }
      const id = `wa_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      testStore.whatsappQueue.push({ id, ...row });
      return { ok: true, queued: true, mocked: true, id };
    }
    return { ok: true, mocked: true };
  }

  if (supabase && cfg.transport === 'queue') {
    try {
      const query = dedupKey
        ? supabase
            .from('whatsapp_message_queue')
            .upsert(row, { onConflict: 'tenant_id,dedup_key', ignoreDuplicates: true })
            .select('id, status')
        : supabase.from('whatsapp_message_queue').insert(row).select('id, status');

      const { data, error } = await query;
      if (!error) {
        return { ok: true, queued: true, id: data?.[0]?.id || null };
      }
      if (isQueueUnavailableOrDenied(error) && cfg.allowDirectFallback && cfg.url && cfg.apiKey) {
        return await sendDirectEvolutionText(instanceName, phone, messageText, delayMs);
      }
      return { ok: false, error: error.message };
    } catch (err) {
      if (cfg.allowDirectFallback && cfg.url && cfg.apiKey) {
        return await sendDirectEvolutionText(instanceName, phone, messageText, delayMs);
      }
      return { ok: false, error: err.message };
    }
  }

  return await sendDirectEvolutionText(instanceName, phone, messageText, delayMs);
}

async function sendAppointmentWhatsApp(tenant, apt, settings, eventType = 'created', bookingLink = '') {
  try {
    if (!tenant || !apt || !apt.clientPhone) return;
    if (tenant.whatsappDispatchEnabled === false) return;
    const phone = normalizeWhatsAppPhone(apt.clientPhone);
    if (!phone) return;

    const resolvedSettings = settings || (await getTenantSettingsInternal(tenant.id));
    const studio = resolvedSettings?.studioName || tenant.name || 'Nosso Espaço';
    const studioAddress = String(resolvedSettings?.address || '').trim();
    const { diaAtendimento, diaSemana, dateFormatted } = getRelativeAppointmentDayInfo(apt.date);
    const clientName = apt.clientName || 'Cliente';
    const resolvedLink = bookingLink || getTenantPublicUrl(tenant);

    const automations = resolvedSettings?.whatsappAutomations || DEFAULT_WHATSAPP_AUTOMATIONS;
    const templateData = {
      clientName,
      serviceName: apt.serviceName || 'Procedimento',
      dateFormatted,
      date: dateFormatted,
      diaAtendimento,
      diaSemana,
      time: apt.time,
      staffName: apt.staffName || '',
      totalPrice: apt.totalPrice || 0,
      studioName: studio,
      address: studioAddress,
      days: 20,
      bookingLink: resolvedLink,
      instagram: resolvedSettings?.instagram || '',
      rejectionReason: (apt.rejectionReason || '').trim()
    };

    let msg = '';
    const effectiveEvent = eventType === 'created' && apt.status === 'pending_approval' ? 'pending_approval' : eventType;

    if (effectiveEvent === 'pending_approval') {
      const cfg = automations.pendingApproval || DEFAULT_WHATSAPP_AUTOMATIONS.pendingApproval;
      if (cfg && cfg.active === false) return;
      msg = formatCustomWhatsAppTemplate(cfg.template || DEFAULT_WHATSAPP_AUTOMATIONS.pendingApproval.template, templateData);
    } else if (effectiveEvent === 'paid_pending_approval') {
      const cfg = automations.pendingApproval || DEFAULT_WHATSAPP_AUTOMATIONS.pendingApproval;
      if (cfg && cfg.active === false) return;
      const paidValStr = Number(apt.pixDepositAmount || 0).toFixed(2).replace('.', ',');
      const isFullPaid = apt.chosenPaymentMode === 'full' || Number(apt.pixDepositAmount || 0) >= Number(apt.totalPrice || 0);
      const totalValStr = Number(apt.totalPrice || 0).toFixed(2).replace('.', ',');
      const remValStr = Math.max(0, Number(apt.totalPrice || 0) - Number(apt.pixDepositAmount || 0))
        .toFixed(2)
        .replace('.', ',');
      msg =
        `💳 *Pagamento PIX Recebido!*\n\n` +
        `Olá, *${clientName}*! Recebemos seu pagamento de *R$ ${paidValStr}* via PIX${
          isFullPaid ? ' (100% quitado)' : ` (sinal • restante de R$ ${remValStr} no estúdio • total R$ ${totalValStr})`
        } com sucesso. ✨\n\n` +
        `🗓️ *Data:* ${dateFormatted}${diaSemana ? ` (${diaSemana})` : ''}\n` +
        `⏰ *Horário:* ${apt.time}\n` +
        `💅 *Procedimento:* ${apt.serviceName}\n` +
        (apt.staffName ? `👤 *Profissional:* ${apt.staffName}\n` : '') +
        `\n⏳ *Status:* Em análise! Assim que nossa equipe confirmar a disponibilidade, você receberá a confirmação final por aqui. Caso haja qualquer imprevisto, realizaremos a devolução integral do PIX. 💕`;
    } else if (effectiveEvent === 'approved') {
      const cfg = automations.bookingApproved || DEFAULT_WHATSAPP_AUTOMATIONS.bookingApproved;
      if (cfg && cfg.active === false) return;
      msg = formatCustomWhatsAppTemplate(cfg.template || DEFAULT_WHATSAPP_AUTOMATIONS.bookingApproved.template, templateData);
    } else if (effectiveEvent === 'rejected') {
      const cfg = automations.bookingRejected || DEFAULT_WHATSAPP_AUTOMATIONS.bookingRejected;
      if (cfg && cfg.active === false) return;
      msg = formatCustomWhatsAppTemplate(cfg.template || DEFAULT_WHATSAPP_AUTOMATIONS.bookingRejected.template, templateData);
      if (msg && apt.pixStatus === 'paid' && Number(apt.pixDepositAmount || 0) > 0 && !/pix|devol|estorn/i.test(msg)) {
        const paidValStr = Number(apt.pixDepositAmount).toFixed(2).replace('.', ',');
        msg += `\n\n💳 *Sobre o PIX pago (R$ ${paidValStr}):* fique tranquila! Vamos realizar a devolução/estorno do valor pago. Se preferir, pode enviar sua chave PIX por aqui.`;
      }
    } else if (effectiveEvent === 'paid') {
      if (automations.confirmPix && automations.confirmPix.active !== false && automations.confirmPix.template) {
        msg = formatCustomWhatsAppTemplate(automations.confirmPix.template, templateData);
      } else {
        msg =
          `🎉 *Pagamento Confirmado!*\n\n` +
          `Olá, *${clientName}*! Recebemos a confirmação do seu pagamento com sucesso. ✨\n\n` +
          `Sua vaga para *${apt.serviceName}* ${diaAtendimento} (*${dateFormatted}*) às *${apt.time}* está 100% garantida!\n\n` +
          (studioAddress ? `📍 *Endereço:* ${studioAddress}\n\n` : '') +
          `Mal podemos esperar para te atender! Qualquer dúvida nos chame por aqui 💕`;
      }
    } else {
      if (apt.status === 'confirmed' && automations.confirmBooking && automations.confirmBooking.active !== false && automations.confirmBooking.template) {
        msg = formatCustomWhatsAppTemplate(automations.confirmBooking.template, templateData);
      } else {
        msg =
          `Olá, *${clientName}*! ✨\n\n` +
          `Recebemos seu agendamento no *${studio}*!\n\n` +
          `🗓️ *Data:* ${dateFormatted}${diaSemana ? ` (${diaSemana})` : ''}\n` +
          `⏰ *Horário:* ${apt.time}\n` +
          `💅 *Procedimento:* ${apt.serviceName}\n` +
          (apt.staffName ? `👤 *Profissional:* ${apt.staffName}\n` : '') +
          `💰 *Valor Total:* R$ ${Number(apt.totalPrice || 0).toFixed(2)}\n\n`;

        if (apt.pixStatus === 'pending' && apt.pixPaymentData?.qrCode) {
          const needsManualAfterPix = Boolean(apt.requiresManualApproval || apt.pixPaymentData?.requiresManualApproval);
          if (apt.pixPaymentData.gateway === 'mercadopago') {
            msg += needsManualAfterPix
              ? `⚠️ *Sua vaga está pré-reservada!*\nPara enviar seu agendamento para análise da nossa equipe, realize o pagamento de *R$ ${Number(
                  apt.pixDepositAmount || 0
                ).toFixed(2)}* utilizando o *código PIX Copia e Cola* enviado na mensagem abaixo 👇\n\n⏳ *Importante:* após o pagamento, seu horário entra em análise e a confirmação final será enviada por aqui.\n\n`
              : `⚠️ *Sua vaga está pré-reservada!*\nPara confirmar o horário automaticamente, realize o pagamento do sinal de *R$ ${Number(
                  apt.pixDepositAmount || 0
                ).toFixed(2)}* utilizando o *código PIX Copia e Cola* enviado na mensagem abaixo 👇\n\n`;
          } else {
            const fallbackKey = apt.pixPaymentData.pixKey || resolvedSettings?.pixKey || '';
            msg +=
              `⚠️ *Sua vaga está pré-reservada!*\nPara ${
                needsManualAfterPix ? 'enviar seu agendamento para análise' : 'confirmar o horário'
              }, realize o pagamento do sinal de *R$ ${Number(apt.pixDepositAmount || 0).toFixed(2)}*:\n\n` +
              (fallbackKey ? `🔑 *Chave PIX:* ${fallbackKey}\n\n` : '') +
              `Ou utilize o código Copia e Cola na mensagem abaixo 👇\n\n`;
          }
        } else {
          msg += `✅ *Status:* Agendamento Confirmado!\n\n`;
        }

        if (studioAddress) {
          msg += `📍 *Endereço:* ${studioAddress}\n\n`;
        }
        msg += `Dica: Chegue 10 minutos antes. Qualquer dúvida ou imprevisto, é só nos responder aqui! Até breve 💕`;
      }
    }

    if (!msg) return;

    const mainExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await enqueueWhatsAppMessage({
      tenant,
      recipientPhone: phone,
      messageText: msg,
      messageType: effectiveEvent,
      appointmentId: apt.id || null,
      dedupKey: apt.id ? `apt_${apt.id}_${effectiveEvent}` : null,
      priority: 1,
      expiresAt: mainExpiresAt,
      metadata: {
        clientName,
        date: apt.date || null,
        time: apt.time || null,
        pixPending: apt.pixStatus === 'pending'
      },
      delayMs: 1000
    });

    if (effectiveEvent === 'created' && apt.pixStatus === 'pending' && apt.pixPaymentData?.qrCode) {
      const pixExpiresAt = apt.expiresAt || new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
      await enqueueWhatsAppMessage({
        tenant,
        recipientPhone: phone,
        messageText: apt.pixPaymentData.qrCode,
        messageType: 'pix_code',
        appointmentId: apt.id || null,
        dedupKey: apt.id ? `apt_${apt.id}_pix_code` : null,
        priority: 1,
        expiresAt: pixExpiresAt,
        metadata: { clientName, pixPending: true },
        delayMs: 500
      });
    }
  } catch (err) {
    console.warn(`[WhatsApp Notification ${tenant?.slug}] Erro ao processar mensagem:`, err.message);
  }
}

async function dispatchWorkerCommand(tenant, command, payload = {}, timeoutMs = 12000) {
  if (!supabase) {
    throw new Error('Supabase não configurado para ponte de comandos do WhatsApp.');
  }
  const instanceName = String(tenant?.evolutionInstance || tenant?.slug || '').trim();
  if (!instanceName) {
    throw new Error('Instância WhatsApp não configurada para este salão.');
  }

  const { data: inserted, error: insErr } = await supabase
    .from('whatsapp_worker_commands')
    .insert({
      tenant_id: tenant.id,
      instance_name: instanceName,
      command,
      payload: payload || {},
      status: 'pending'
    })
    .select('id')
    .single();

  if (insErr) {
    const err = new Error(insErr.message || 'Erro ao enviar comando ao worker.');
    err.code = insErr.code;
    throw err;
  }

  const cmdId = inserted.id;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 450));
    const { data: row, error: selErr } = await supabase
      .from('whatsapp_worker_commands')
      .select('status, result, error')
      .eq('id', cmdId)
      .maybeSingle();

    if (selErr) throw new Error(selErr.message);
    if (!row) continue;

    if (row.status === 'completed') return row.result || { ok: true };
    if (row.status === 'failed' || row.status === 'expired') {
      throw new Error(row.error || `Comando ${command} falhou (${row.status}).`);
    }
  }

  await supabase
    .from('whatsapp_worker_commands')
    .update({ status: 'expired', error: 'timeout_waiting_local_worker', completed_at: new Date().toISOString() })
    .eq('id', cmdId)
    .in('status', ['pending', 'processing']);

  throw new Error('O servidor do WhatsApp não respondeu a tempo. Verifique se o worker e a Evolution API estão online.');
}

async function cancelPendingWhatsAppMessages(tenantId, appointmentId, { types = null, reason = 'appointment_updated' } = {}) {
  if (!tenantId || !appointmentId) return 0;
  const aptIdStr = String(appointmentId);
  const typeList = Array.isArray(types) && types.length > 0 ? types : null;

  if (isTestMode && !supabase) {
    let count = 0;
    testStore.whatsappQueue.forEach((q) => {
      if (
        q.tenant_id === tenantId &&
        q.appointment_id === aptIdStr &&
        (q.status === 'pending' || q.status === 'failed') &&
        (!typeList || typeList.includes(q.message_type))
      ) {
        q.status = 'cancelled';
        q.last_error = reason;
        count++;
      }
    });
    return count;
  }

  if (!supabase) return 0;

  try {
    const { data, error } = await supabase.rpc('cancel_whatsapp_queue_for_appointment', {
      p_tenant_id: tenantId,
      p_appointment_id: aptIdStr,
      p_message_types: typeList,
      p_reason: reason
    });
    if (!error) return Number(data || 0);
  } catch (_) {}

  try {
    let q = supabase
      .from('whatsapp_message_queue')
      .update({
        status: 'cancelled',
        last_error: reason,
        locked_by: null,
        locked_at: null,
        updated_at: new Date().toISOString()
      })
      .eq('tenant_id', tenantId)
      .eq('appointment_id', aptIdStr)
      .in('status', ['pending', 'failed']);

    if (typeList) q = q.in('message_type', typeList);
    await q;
  } catch (_) {}
  return 0;
}

async function clearAppointmentReminderTracking(tenantId, aptId) {
  if (!tenantId || !aptId) return;
  recentlySentAutomationsCache.delete(`${tenantId}:${aptId}_reminder`);
  if (!supabase) return;
  try {
    await supabase
      .from('appointments')
      .update({ reminder_sent: false, reminder_sent_at: null })
      .eq('tenant_id', tenantId)
      .eq('id', aptId);
  } catch (_) {}
}

// =========================================================================
// BATCH AUTOMATIONS (MAX 2-3 BATCH QUERIES TOTAL FOR ALL ACTIVE TENANTS)
// =========================================================================
async function acquireGlobalAutomationLock({ force = false } = {}) {
  const nowMs = Date.now();
  const LOCK_LEASE_MS = 90 * 1000;
  try {
    const { version, state } = await getPlatformRuntimeState('automation_lock', {
      lockedUntil: 0,
      lastRunAt: 0
    });
    const lockedUntil = Number(state.lockedUntil || 0);
    const lastRunAt = Number(state.lastRunAt || 0);

    if (lockedUntil > nowMs) {
      return { acquired: false, skipped: 'already_running' };
    }
    if (!force && lastRunAt > 0 && nowMs - lastRunAt < AUTOMATION_MIN_INTERVAL_MS) {
      return {
        acquired: false,
        skipped: 'throttled',
        nextCheckInSeconds: Math.ceil((AUTOMATION_MIN_INTERVAL_MS - (nowMs - lastRunAt)) / 1000)
      };
    }

    const res = await savePlatformRuntimeState(
      'automation_lock',
      { lockedUntil: nowMs + LOCK_LEASE_MS, lastRunAt: nowMs },
      version
    );
    if (!res.saved) return { acquired: false, skipped: 'concurrent_lock' };
    return { acquired: true, version: res.version, lastRunAt: nowMs };
  } catch (_) {
    return { acquired: true, version: 0, lastRunAt: nowMs };
  }
}

async function releaseGlobalAutomationLock(lockInfo) {
  if (!lockInfo || !lockInfo.version) return;
  try {
    await savePlatformRuntimeState(
      'automation_lock',
      { lockedUntil: 0, lastRunAt: lockInfo.lastRunAt || Date.now() },
      lockInfo.version
    );
  } catch (_) {}
}

async function runWhatsAppAutomationsBatch({ force = false, onlyTenantId = null } = {}) {
  if (isRunningAutomations) {
    return { ok: true, skipped: 'already_running' };
  }

  const nowMs = Date.now();
  if (!force && !onlyTenantId && lastAutomationRunAt > 0 && nowMs - lastAutomationRunAt < AUTOMATION_MIN_INTERVAL_MS) {
    return {
      ok: true,
      skipped: 'throttled',
      nextCheckInSeconds: Math.ceil((AUTOMATION_MIN_INTERVAL_MS - (nowMs - lastAutomationRunAt)) / 1000)
    };
  }

  if (!force) {
    const spHourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      hour: 'numeric',
      hour12: false
    }).format(new Date(nowMs));
    const spHour = Number(spHourStr);
    if (Number.isFinite(spHour) && (spHour >= 22 || spHour < 7)) {
      lastAutomationRunAt = nowMs;
      return { ok: true, skipped: 'quiet_hours', spHour };
    }
  }

  const lockInfo = onlyTenantId ? { acquired: true, version: 0 } : await acquireGlobalAutomationLock({ force });
  if (!lockInfo.acquired) {
    return { ok: true, skipped: lockInfo.skipped || 'locked', nextCheckInSeconds: lockInfo.nextCheckInSeconds };
  }

  isRunningAutomations = true;
  if (!onlyTenantId) lastAutomationRunAt = nowMs;

  try {
    // Query 1: Active tenants (+ settings & services)
    let activeTenants = (await listTenants()).filter(
      (t) => t.status !== 'suspended' && t.whatsappDispatchEnabled !== false && (!onlyTenantId || t.id === onlyTenantId)
    );
    if (activeTenants.length === 0) {
      return { ok: true, tenantsChecked: 0, remindersSent: 0, maintenancesSent: 0, followupsSent: 0 };
    }

    const activeTenantIds = activeTenants.map((t) => t.id);
    const tenantMap = new Map(activeTenants.map((t) => [t.id, t]));
    const settingsByTenant = new Map();
    const serviceMaintByTenant = new Map();

    const minDateStr = new Date(nowMs - 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const maxDateStr = new Date(nowMs + 4 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    let appointments = [];
    if (supabase) {
      const [settingsRes, servicesRes] = await Promise.all([
        supabase.from('tenant_settings').select('*').in('tenant_id', activeTenantIds),
        supabase
          .from('services')
          .select('tenant_id, id, maintenance_interval_days')
          .in('tenant_id', activeTenantIds)
          .gt('maintenance_interval_days', 0)
      ]);

      // Paginate appointments in 1,000-row pages (up to 10,000 rows) to prevent PostgREST silent truncation across 20+ tenants
      const PAGE_SIZE = 1000;
      const MAX_PAGES = 10;
      for (let page = 0; page < MAX_PAGES; page++) {
        const from = page * PAGE_SIZE;
        const to = from + PAGE_SIZE - 1;
        const aptsRes = await supabase
          .from('appointments')
          .select('*')
          .in('tenant_id', activeTenantIds)
          .neq('status', 'cancelled')
          .neq('status', 'rejected')
          .gte('date', minDateStr)
          .lte('date', maxDateStr)
          .or('reminder_sent.is.false,maintenance_sent.is.false,followup_sent.is.false')
          .order('date', { ascending: true })
          .range(from, to);

        const batchRows = aptsRes.data || [];
        appointments.push(...batchRows);
        if (batchRows.length < PAGE_SIZE) break;
      }

      (settingsRes.data || []).forEach((row) => {
        settingsByTenant.set(row.tenant_id, {
          studioName: row.studio_name,
          address: row.address || '',
          instagram: row.instagram || '',
          whatsappAutomations: { ...DEFAULT_WHATSAPP_AUTOMATIONS, ...(row.whatsapp_automations || {}) }
        });
      });

      (servicesRes.data || []).forEach((s) => {
        if (!serviceMaintByTenant.has(s.tenant_id)) serviceMaintByTenant.set(s.tenant_id, new Map());
        serviceMaintByTenant.get(s.tenant_id).set(s.id, Number(s.maintenance_interval_days || 0));
      });

      appointments = appointments || [];
    } else if (isTestMode) {
      for (const tid of activeTenantIds) {
        const s = await getTenantSettingsInternal(tid);
        if (s) settingsByTenant.set(tid, s);
        const svcs = await getTenantServices(tid);
        const m = new Map();
        svcs.forEach((sv) => {
          if (Number(sv.maintenanceIntervalDays) > 0) m.set(sv.id, Number(sv.maintenanceIntervalDays));
        });
        serviceMaintByTenant.set(tid, m);
        const rawApts = testStore.appointments.get(tid) || [];
        rawApts.forEach((a) => {
          if (a.status !== 'cancelled' && a.status !== 'rejected' && a.date >= minDateStr && a.date <= maxDateStr) {
            appointments.push(a);
          }
        });
      }
    }

    const nowEpoch = Date.now();
    const nowIso = new Date(nowEpoch).toISOString();
    const queueBatch = [];
    const updatesByFlag = { reminder: [], maintenance: [], followup: [] };
    let remindersSent = 0;
    let maintenancesSent = 0;
    let followupsSent = 0;

    for (const apt of appointments) {
      const tenant = tenantMap.get(apt.tenant_id);
      const settings = settingsByTenant.get(apt.tenant_id);
      if (!tenant || !settings || !apt.client_phone || isInactiveAppointmentStatus(apt.status)) continue;

      const phone = normalizeWhatsAppPhone(apt.client_phone);
      if (!phone) continue;

      const instanceName = tenant.evolutionInstance || tenant.slug;
      if (!instanceName) continue;

      const automations = settings.whatsappAutomations || DEFAULT_WHATSAPP_AUTOMATIONS;
      const { diaAtendimento, diaSemana, dateFormatted } = getRelativeAppointmentDayInfo(apt.date);
      const bookingLink = getTenantPublicUrl(tenant);

      const templateData = {
        clientName: apt.client_name,
        serviceName: apt.service_name,
        dateFormatted,
        date: dateFormatted,
        diaAtendimento,
        diaSemana,
        time: apt.time,
        staffName: apt.staff_name || '',
        totalPrice: apt.total_price || 0,
        studioName: settings.studioName || tenant.name,
        address: (settings.address || '').trim(),
        instagram: settings.instagram || '',
        bookingLink
      };

      // 1. Lembrete
      if (automations.reminder?.active && !apt.reminder_sent && apt.date && apt.time && apt.status === 'confirmed') {
        const memKey = `${tenant.id}:${apt.id}_reminder`;
        if (!recentlySentAutomationsCache.get(memKey)) {
          const createdAtEpoch = apt.created_at ? new Date(apt.created_at).getTime() : 0;
          const minutesSinceCreated = (nowEpoch - createdAtEpoch) / (1000 * 60);
          if (!(createdAtEpoch > 0 && minutesSinceCreated < 30)) {
            const timeNorm = apt.time.length === 5 ? `${apt.time}:00` : apt.time;
            const aptEpoch = new Date(`${apt.date}T${timeNorm}-03:00`).getTime();
            if (!isNaN(aptEpoch)) {
              const diffHours = (aptEpoch - nowEpoch) / (1000 * 60 * 60);
              const targetHours = Number(automations.reminder.hoursBefore || 2);
              if (diffHours <= 0) {
                updatesByFlag.reminder.push({ tenantId: tenant.id, id: apt.id });
              } else if (diffHours > 0 && diffHours <= targetHours) {
                const msg = formatCustomWhatsAppTemplate(
                  automations.reminder.template || DEFAULT_WHATSAPP_AUTOMATIONS.reminder.template,
                  templateData
                );
                if (msg) {
                  queueBatch.push({
                    tenant_id: tenant.id,
                    dedup_key: `apt_${apt.id}_reminder_${apt.date}_${apt.time}`,
                    appointment_id: apt.id,
                    instance_name: instanceName,
                    recipient_phone: phone,
                    message_text: msg,
                    message_type: 'reminder',
                    status: 'pending',
                    priority: 5,
                    scheduled_for: nowIso,
                    expires_at: new Date(aptEpoch).toISOString(),
                    next_retry_at: nowIso,
                    metadata: { clientName: apt.client_name, date: apt.date, time: apt.time }
                  });
                  recentlySentAutomationsCache.set(memKey, nowEpoch);
                  updatesByFlag.reminder.push({ tenantId: tenant.id, id: apt.id });
                  remindersSent++;
                }
              }
            }
          }
        }
      }

      // 2. Retorno / Manutencao Universal (qualquer nicho/servico com maintenance_interval_days > 0)
      if (
        automations.maintenance?.active &&
        !apt.maintenance_sent &&
        apt.date &&
        apt.service_id &&
        (apt.status === 'completed' || apt.status === 'confirmed')
      ) {
        const memKey = `${tenant.id}:${apt.id}_maintenance`;
        const maintInterval = serviceMaintByTenant.get(tenant.id)?.get(apt.service_id) || 0;
        if (!recentlySentAutomationsCache.get(memKey) && maintInterval > 0) {
          const [y, m, d] = String(apt.date).split('-').map(Number);
          const aptDateOnly = new Date(y, m - 1, d);
          const diffDays = Math.floor((nowEpoch - aptDateOnly.getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays >= maintInterval && diffDays <= maintInterval + 3) {
            const msg = formatCustomWhatsAppTemplate(
              automations.maintenance.template || DEFAULT_WHATSAPP_AUTOMATIONS.maintenance.template,
              { ...templateData, days: diffDays }
            );
            if (msg) {
              queueBatch.push({
                tenant_id: tenant.id,
                dedup_key: `apt_${apt.id}_maintenance`,
                appointment_id: apt.id,
                instance_name: instanceName,
                recipient_phone: phone,
                message_text: msg,
                message_type: 'maintenance',
                status: 'pending',
                priority: 6,
                scheduled_for: nowIso,
                expires_at: new Date(nowEpoch + 72 * 60 * 60 * 1000).toISOString(),
                next_retry_at: nowIso,
                metadata: { clientName: apt.client_name, days: diffDays }
              });
              recentlySentAutomationsCache.set(memKey, nowEpoch);
              updatesByFlag.maintenance.push({ tenantId: tenant.id, id: apt.id });
              maintenancesSent++;
            }
          }
        }
      }

      // 3. Pos-Atendimento
      if (automations.followup?.active && !apt.followup_sent && apt.status === 'completed' && apt.date && apt.time) {
        const memKey = `${tenant.id}:${apt.id}_followup`;
        if (!recentlySentAutomationsCache.get(memKey)) {
          const timeNorm = apt.time.length === 5 ? `${apt.time}:00` : apt.time;
          const aptEpoch = new Date(`${apt.date}T${timeNorm}-03:00`).getTime();
          const hoursElapsed = (nowEpoch - aptEpoch) / (1000 * 60 * 60);
          const targetHours = Number(automations.followup.hoursAfter || 3);
          if (hoursElapsed >= targetHours && hoursElapsed <= targetHours + 8) {
            const msg = formatCustomWhatsAppTemplate(
              automations.followup.template || DEFAULT_WHATSAPP_AUTOMATIONS.followup.template,
              templateData
            );
            if (msg) {
              queueBatch.push({
                tenant_id: tenant.id,
                dedup_key: `apt_${apt.id}_followup`,
                appointment_id: apt.id,
                instance_name: instanceName,
                recipient_phone: phone,
                message_text: msg,
                message_type: 'followup',
                status: 'pending',
                priority: 6,
                scheduled_for: nowIso,
                expires_at: new Date(nowEpoch + 24 * 60 * 60 * 1000).toISOString(),
                next_retry_at: nowIso,
                metadata: { clientName: apt.client_name }
              });
              recentlySentAutomationsCache.set(memKey, nowEpoch);
              updatesByFlag.followup.push({ tenantId: tenant.id, id: apt.id });
              followupsSent++;
            }
          }
        }
      }
    }

    if (queueBatch.length > 0) {
      if (supabase && process.env.DISABLE_WHATSAPP_SEND !== 'true') {
        await supabase
          .from('whatsapp_message_queue')
          .upsert(queueBatch, { onConflict: 'tenant_id,dedup_key', ignoreDuplicates: true });
      } else if (isTestMode && !supabase) {
        for (const item of queueBatch) {
          if (!testStore.whatsappQueue.some((q) => q.tenant_id === item.tenant_id && q.dedup_key === item.dedup_key)) {
            testStore.whatsappQueue.push({ id: `wa_batch_${Date.now()}_${Math.random()}`, ...item });
          }
        }
      }
    }

    // Persistir flags nos agendamentos agrupados por tenant_id (usa PK/indice composto)
    if (supabase) {
      const updateOps = [];
      for (const flag of ['reminder', 'maintenance', 'followup']) {
        const items = updatesByFlag[flag];
        if (items.length === 0) continue;
        const byTenant = new Map();
        for (const item of items) {
          if (!byTenant.has(item.tenantId)) byTenant.set(item.tenantId, []);
          byTenant.get(item.tenantId).push(item.id);
        }
        for (const [tid, ids] of byTenant.entries()) {
          updateOps.push(
            supabase
              .from('appointments')
              .update({ [`${flag}_sent`]: true, [`${flag}_sent_at`]: nowIso })
              .eq('tenant_id', tid)
              .in('id', ids)
          );
        }
      }
      if (updateOps.length > 0) await Promise.all(updateOps);
    } else if (isTestMode) {
      for (const flag of ['reminder', 'maintenance', 'followup']) {
        for (const item of updatesByFlag[flag]) {
          const list = testStore.appointments.get(item.tenantId) || [];
          const found = list.find((a) => a.id === item.id);
          if (found) {
            found[`${flag}_sent`] = true;
            found[`${flag}_sent_at`] = nowIso;
          }
        }
      }
    }

    return {
      ok: true,
      tenantsChecked: activeTenants.length,
      remindersSent,
      maintenancesSent,
      followupsSent,
      totalChecked: appointments.length
    };
  } catch (err) {
    console.warn('[WhatsApp Batch Automations]', err.message);
    return { ok: false, error: err.message };
  } finally {
    await releaseGlobalAutomationLock(lockInfo);
    isRunningAutomations = false;
  }
}

// =========================================================================
// MONITORAMENTO NTFY MULTI-INSTANCIA
// =========================================================================
function getWorkerMonitorConfig() {
  const alertUrl = String(process.env.NTFY_ALERT_URL || '').trim();
  const staleMinutes = Math.max(1, Number(process.env.NTFY_HEARTBEAT_STALE_MINUTES || 10));
  const disconnectMinutes = Math.max(1, Number(process.env.NTFY_DISCONNECT_GRACE_MINUTES || 5));
  return {
    alertUrl,
    staleMinutes,
    disconnectMinutes,
    heartbeatStaleMs: staleMinutes * 60 * 1000,
    disconnectGraceMs: disconnectMinutes * 60 * 1000
  };
}

async function sendNtfyNotification({ url, title, message, priority = 'default', tags = '' }) {
  if (!url) return { ok: false, skipped: 'no_url' };
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    Title: String(title || 'Monitor SaaS').replace(/[^\x20-\xFF]/g, ''),
    Priority: String(priority || 'default')
  };
  if (tags) headers.Tags = String(tags).replace(/[^\x20-\xFF]/g, '');

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: String(message || ''),
    signal: AbortSignal.timeout(8000)
  });
  return { ok: resp.ok, status: resp.status };
}

async function checkAllWorkersHealthAndNotify() {
  const monCfg = getWorkerMonitorConfig();
  if (!monCfg.alertUrl) return { ok: true, skipped: 'ntfy_not_configured' };
  if (!supabase) return { ok: true, skipped: 'supabase_not_configured' };
  if (isCheckingWorkerHealth) return { ok: true, skipped: 'already_checking' };

  isCheckingWorkerHealth = true;
  try {
    const activeTenants = (await listTenants()).filter(
      (t) => t.status !== 'suspended' && t.whatsappDispatchEnabled !== false && t.evolutionInstance
    );
    if (activeTenants.length === 0) return { ok: true, skipped: 'no_active_instances' };

    const { data: states, error } = await supabase.from('whatsapp_worker_state').select('*');
    if (error) return { ok: false, error: error.message };

    const stateByInstance = new Map((states || []).map((s) => [s.instance_name, s]));
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const { version, state: prevGlobal } = await getPlatformRuntimeState('worker_monitor_global', {
      globalOfflineAlertSent: false,
      disconnectedInstances: {}
    });

    let onlineCount = 0;
    const staleList = [];
    const disconnectedList = [];

    for (const t of activeTenants) {
      const st = stateByInstance.get(t.evolutionInstance);
      const hbMs = st?.last_heartbeat_at ? new Date(st.last_heartbeat_at).getTime() : 0;
      const isOnline = Boolean(st && hbMs > 0 && nowMs - hbMs <= monCfg.heartbeatStaleMs);
      if (!isOnline) {
        staleList.push({ tenant: t, state: st });
      } else {
        onlineCount++;
        const connected = Boolean(st.connected || st.connection_state === 'open');
        if (!connected) {
          disconnectedList.push({ tenant: t, state: st });
        }
      }
    }

    const nextGlobal = {
      globalOfflineAlertSent: Boolean(prevGlobal.globalOfflineAlertSent),
      disconnectedInstances: { ...(prevGlobal.disconnectedInstances || {}) }
    };

    // 1. Se todas as instancias estao stale -> 1 alerta global
    if (onlineCount === 0 && staleList.length > 0) {
      if (!prevGlobal.globalOfflineAlertSent) {
        await sendNtfyNotification({
          url: monCfg.alertUrl,
          title: 'Worker WhatsApp Offline (Global)',
          priority: 'urgent',
          tags: 'rotating_light',
          message:
            `🚨 Nenhuma instância reportou heartbeat nos últimos ${monCfg.staleMinutes} min (${staleList.length} salões afetados).\n` +
            `Agendamentos e PIX continuam normais; mensagens aguardam na fila do Supabase.`
        }).catch(() => {});
        nextGlobal.globalOfflineAlertSent = true;
      }
    } else if (prevGlobal.globalOfflineAlertSent && onlineCount > 0) {
      await sendNtfyNotification({
        url: monCfg.alertUrl,
        title: 'Worker WhatsApp Normalizado',
        priority: 'default',
        tags: 'white_check_mark',
        message: `✅ Worker WhatsApp voltou a operar (${onlineCount} instância(s) online em ${formatMonitorTimestampSP(nowIso)}).`
      }).catch(() => {});
      nextGlobal.globalOfflineAlertSent = false;
    }

    // 2. Instancias individuais desconectadas
    const currentlyDisc = new Set(disconnectedList.map((d) => d.tenant.evolutionInstance));
    for (const { tenant, state } of disconnectedList) {
      const inst = tenant.evolutionInstance;
      const prevEntry = nextGlobal.disconnectedInstances[inst] || { since: nowIso, alerted: false };
      const discMs = Math.max(0, nowMs - new Date(prevEntry.since).getTime());
      if (!prevEntry.alerted && discMs >= monCfg.disconnectGraceMs) {
        await sendNtfyNotification({
          url: monCfg.alertUrl,
          title: `WhatsApp Desconectado - ${tenant.name}`,
          priority: 'high',
          tags: 'warning',
          message:
            `⚠️ Instância "${inst}" (${tenant.name}) desconectada (${state?.connection_state || 'close'}).\n` +
            `A cliente pode reconectar via QR Code em /s/${tenant.slug}#/admin.`
        }).catch(() => {});
        prevEntry.alerted = true;
      }
      nextGlobal.disconnectedInstances[inst] = prevEntry;
    }

    for (const inst of Object.keys(nextGlobal.disconnectedInstances)) {
      if (!currentlyDisc.has(inst)) {
        delete nextGlobal.disconnectedInstances[inst];
      }
    }

    await savePlatformRuntimeState('worker_monitor_global', nextGlobal, version).catch(() => {});
    return {
      ok: true,
      totalActive: activeTenants.length,
      onlineCount,
      staleCount: staleList.length,
      disconnectedCount: disconnectedList.length
    };
  } catch (err) {
    console.warn('[Worker Monitor]', err.message);
    return { ok: false, error: err.message };
  } finally {
    isCheckingWorkerHealth = false;
  }
}

module.exports = {
  getEvolutionConfig,
  isQueueUnavailableOrDenied,
  formatCustomWhatsAppTemplate,
  enqueueWhatsAppMessage,
  sendAppointmentWhatsApp,
  dispatchWorkerCommand,
  cancelPendingWhatsAppMessages,
  clearAppointmentReminderTracking,
  runWhatsAppAutomationsBatch,
  getWorkerMonitorConfig,
  sendNtfyNotification,
  checkAllWorkersHealthAndNotify
};
