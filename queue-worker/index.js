const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { createClient } = require('@supabase/supabase-js');

const WORKER_VERSION = 'mt-evo-worker-3.0.0';
const RETRY_DELAYS_SEC = [30, 120, 300, 900, 1800];
const PRE_CONNECT_NET_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

function loadLocalEnv(envDir = __dirname) {
  const envPath = path.join(envDir, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (k && process.env[k] === undefined) {
        process.env[k] = v;
      }
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isMissingSchemaError(err) {
  if (!err) return false;
  const msg = String(err.message || err);
  const code = String(err.code || '');
  return (
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === '42883' ||
    msg.includes('Could not find the table') ||
    msg.includes('Could not find the function') ||
    msg.includes('does not exist')
  );
}

function normalizeWhatsAppPhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits || digits.length < 10) return '';
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  return `55${digits}`;
}

function buildConfig(overrides = {}) {
  const supabaseUrl = String(overrides.supabaseUrl ?? process.env.SUPABASE_URL ?? '').trim();
  const supabaseKey = String(
    overrides.supabaseKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_KEY ?? ''
  ).trim();
  const evolutionUrl = String(
    overrides.evolutionUrl ?? process.env.EVOLUTION_API_URL ?? process.env.EVOLUTION_URL ?? 'http://evolution-api:8080'
  )
    .trim()
    .replace(/\/+$/, '');
  const evolutionApiKey = String(overrides.evolutionApiKey ?? process.env.EVOLUTION_API_KEY ?? '').trim();

  return {
    supabaseUrl,
    supabaseKey,
    evolutionUrl,
    evolutionApiKey,
    queueDispatchEnabled:
      String(overrides.queueDispatchEnabled ?? process.env.QUEUE_DISPATCH_ENABLED ?? 'false')
        .trim()
        .toLowerCase() === 'true',
    autoCreateInstance:
      String(overrides.autoCreateInstance ?? process.env.EVOLUTION_AUTO_CREATE_INSTANCE ?? 'true')
        .trim()
        .toLowerCase() === 'true',
    evolutionTimeoutMs: Math.max(3000, Number(overrides.evolutionTimeoutMs ?? process.env.EVOLUTION_TIMEOUT_MS ?? 15000)),
    healthHost: String(overrides.healthHost ?? process.env.HEALTH_HOST ?? '0.0.0.0').trim() || '0.0.0.0',
    healthPort: Number(overrides.healthPort ?? process.env.HEALTH_PORT ?? 8091),
    tenantSyncIntervalMs: Math.max(
      5000,
      Number(overrides.tenantSyncIntervalMs ?? process.env.TENANT_SYNC_INTERVAL_MS ?? 30000)
    ),
    pollIntervalMs: Math.max(1500, Number(overrides.pollIntervalMs ?? process.env.POLL_INTERVAL_MS ?? 3000)),
    commandPollMs: Math.max(1000, Number(overrides.commandPollMs ?? process.env.COMMAND_POLL_MS ?? 2500)),
    heartbeatIntervalMs: Math.max(
      10000,
      Number(overrides.heartbeatIntervalMs ?? process.env.HEARTBEAT_INTERVAL_MS ?? 30000)
    ),
    expireSweepMs: Math.max(15000, Number(overrides.expireSweepMs ?? process.env.EXPIRE_SWEEP_MS ?? 60000)),
    batchSizePerInstance: Math.max(
      1,
      Math.min(20, Number(overrides.batchSizePerInstance ?? process.env.BATCH_SIZE_PER_INSTANCE ?? 3))
    ),
    leaseSeconds: Math.max(30, Number(overrides.leaseSeconds ?? process.env.LEASE_SECONDS ?? 120)),
    messageDelayMs: Math.max(200, Number(overrides.messageDelayMs ?? process.env.MESSAGE_DELAY_MS ?? 1200)),
    journalDir: String(
      overrides.journalDir ?? process.env.JOURNAL_DIR ?? path.join(os.tmpdir(), 'mt-wa-journals')
    ).trim(),
    workerId: String(overrides.workerId ?? process.env.WORKER_ID ?? `mt-worker-${os.hostname()}-${process.pid}`).trim()
  };
}

class PermanentSendError extends Error {
  constructor(message, code = 'permanent_error') {
    super(message);
    this.name = 'PermanentSendError';
    this.code = code;
    this.permanent = true;
  }
}

class UncertainDeliveryError extends Error {
  constructor(message, code = 'uncertain_delivery') {
    super(message);
    this.name = 'UncertainDeliveryError';
    this.code = code;
    this.uncertain = true;
  }
}

class EvolutionHttpError extends Error {
  constructor(message, status = 500, body = null) {
    super(message);
    this.name = 'EvolutionHttpError';
    this.status = status;
    this.body = body;
  }
}

function extractNetworkCode(err) {
  if (!err) return '';
  return String(err.code || err.cause?.code || '').toUpperCase();
}

function classifySendError(err) {
  if (!err) return { outcome: 'uncertain', reason: 'uncertain_delivery: unknown_error' };
  if (err instanceof PermanentSendError || err.permanent) {
    return { outcome: 'permanent', reason: String(err.message || err.code || 'permanent_error') };
  }
  if (err instanceof UncertainDeliveryError || err.uncertain) {
    return { outcome: 'uncertain', reason: `uncertain_delivery: ${err.message}` };
  }
  if (err instanceof EvolutionHttpError) {
    const st = Number(err.status || 0);
    if (st === 400 || st === 401 || st === 403 || st === 404 || st === 422) {
      return { outcome: 'permanent', reason: `evolution_rejected_${st}: ${err.message}` };
    }
    return { outcome: 'uncertain', reason: `uncertain_delivery_http_${st}: ${err.message}` };
  }

  const netCode = extractNetworkCode(err);
  if (PRE_CONNECT_NET_CODES.has(netCode)) {
    return { outcome: 'retryable', reason: `pre_connect_${netCode}: ${err.message}` };
  }

  return {
    outcome: 'uncertain',
    reason: `uncertain_delivery_${netCode || err.name || 'network'}: ${err.message || err}`
  };
}

function createEvolutionClient(cfg) {
  async function evoFetch(endpointPath, { method = 'GET', body = null, timeoutMs = cfg.evolutionTimeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { apikey: cfg.evolutionApiKey };
      if (body !== null) headers['Content-Type'] = 'application/json';

      const resp = await fetch(`${cfg.evolutionUrl}${endpointPath}`, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });

      const rawText = await resp.text().catch(() => '');
      let parsed = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch (_) {
          parsed = { raw: rawText };
        }
      }

      if (!resp.ok) {
        const msg = parsed?.message || parsed?.error || parsed?.response?.message || `HTTP ${resp.status}`;
        throw new EvolutionHttpError(Array.isArray(msg) ? msg.join('; ') : String(msg), resp.status, parsed);
      }

      return parsed || {};
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new UncertainDeliveryError(
          `Timeout após ${timeoutMs}ms ao acessar Evolution API (${endpointPath})`,
          'abort_timeout'
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchVersion() {
    try {
      const info = await evoFetch('/', { timeoutMs: 5000 });
      return info?.version || info?.evolutionVersion || null;
    } catch (_) {
      return null;
    }
  }

  async function ensureInstanceExists(instanceName) {
    if (!cfg.autoCreateInstance || !instanceName) return false;
    try {
      await evoFetch('/instance/create', {
        method: 'POST',
        body: {
          instanceName,
          integration: 'WHATSAPP-BAILEYS',
          qrcode: true
        }
      });
      return true;
    } catch (err) {
      if (err instanceof EvolutionHttpError && (err.status === 403 || err.status === 409)) {
        return true;
      }
      throw err;
    }
  }

  async function checkConnectionState(instanceName) {
    try {
      const data = await evoFetch(`/instance/connectionState/${encodeURIComponent(instanceName)}`, {
        timeoutMs: 8000
      });
      const rawState = String(data?.instance?.state || data?.state || 'close').toLowerCase();
      const normalized =
        rawState === 'open' ? 'open' : rawState === 'connecting' || rawState === 'qr' ? 'connecting' : 'close';
      return {
        reachable: true,
        exists: true,
        state: normalized,
        connected: normalized === 'open',
        raw: data
      };
    } catch (err) {
      if (err instanceof EvolutionHttpError && err.status === 404) {
        if (cfg.autoCreateInstance) {
          await ensureInstanceExists(instanceName).catch(() => {});
        }
        return {
          reachable: true,
          exists: false,
          state: 'close',
          connected: false,
          error: `Instância "${instanceName}" não encontrada na Evolution API.`
        };
      }
      return {
        reachable: false,
        exists: false,
        state: 'close',
        connected: false,
        error: err.message
      };
    }
  }

  async function sendText(instanceName, rawPhone, text, delayMs = 1000) {
    const phone = normalizeWhatsAppPhone(rawPhone);
    if (!phone) throw new PermanentSendError('Número de telefone inválido para envio.', 'invalid_phone');
    const cleanText = String(text || '');
    if (!cleanText.trim()) throw new PermanentSendError('Texto da mensagem vazio.', 'empty_message');

    try {
      const data = await evoFetch(`/message/sendText/${encodeURIComponent(instanceName)}`, {
        method: 'POST',
        body: {
          number: phone,
          text: cleanText,
          delay: Number.isFinite(Number(delayMs)) ? Number(delayMs) : 1000,
          options: {
            delay: Number.isFinite(Number(delayMs)) ? Number(delayMs) : 1000,
            presence: 'composing'
          }
        }
      });
      return {
        phone,
        messageId: data?.key?.id || data?.messageId || data?.id || null,
        raw: data
      };
    } catch (err) {
      if (err instanceof EvolutionHttpError && err.status === 400) {
        const msg = String(err.message || '').toLowerCase();
        if (msg.includes('exists') || msg.includes('number') || msg.includes('invalid') || msg.includes('jid')) {
          throw new PermanentSendError(`Evolution recusou número/payload (${err.message})`, 'invalid_recipient');
        }
      }
      throw err;
    }
  }

  async function getQrCode(instanceName) {
    let data;
    try {
      data = await evoFetch(`/instance/connect/${encodeURIComponent(instanceName)}`);
    } catch (err) {
      if (err instanceof EvolutionHttpError && err.status === 404 && cfg.autoCreateInstance) {
        await ensureInstanceExists(instanceName);
        data = await evoFetch(`/instance/connect/${encodeURIComponent(instanceName)}`);
      } else {
        throw err;
      }
    }

    const base64 = data?.base64 || data?.qrcode?.base64 || null;
    const pairingCode = data?.pairingCode || data?.code || null;
    const rawState = String(data?.instance?.state || data?.state || '').toLowerCase();
    const connected = rawState === 'open';
    return {
      instance: instanceName,
      state: connected ? 'open' : base64 ? 'connecting' : rawState || 'connecting',
      connected,
      ...(base64 ? { base64 } : {}),
      ...(pairingCode && !base64 ? { pairingCode } : {}),
      raw: data
    };
  }

  async function requestPairingCode(instanceName, rawPhone) {
    const cleanPhone = normalizeWhatsAppPhone(rawPhone);
    if (!cleanPhone) {
      return { ok: false, error: 'Número de telefone inválido. Informe DDD + Número do WhatsApp.' };
    }

    await evoFetch(`/instance/logout/${encodeURIComponent(instanceName)}`, {
      method: 'DELETE',
      timeoutMs: 8000
    }).catch(() => {});

    await sleep(800);

    let data;
    try {
      data = await evoFetch(
        `/instance/connect/${encodeURIComponent(instanceName)}?number=${encodeURIComponent(cleanPhone)}`
      );
    } catch (err) {
      if (err instanceof EvolutionHttpError && err.status === 404 && cfg.autoCreateInstance) {
        await ensureInstanceExists(instanceName);
        data = await evoFetch(
          `/instance/connect/${encodeURIComponent(instanceName)}?number=${encodeURIComponent(cleanPhone)}`
        );
      } else {
        throw err;
      }
    }

    if (data?.pairingCode) return { ok: true, pairingCode: data.pairingCode };
    return { ok: false, error: 'Não foi possível gerar o código de pareamento na Evolution API.', raw: data };
  }

  async function disconnect(instanceName) {
    const data = await evoFetch(`/instance/logout/${encodeURIComponent(instanceName)}`, {
      method: 'DELETE',
      timeoutMs: 10000
    });
    return { ok: true, state: 'close', raw: data };
  }

  return {
    evoFetch,
    fetchVersion,
    ensureInstanceExists,
    checkConnectionState,
    sendText,
    getQrCode,
    requestPairingCode,
    disconnect
  };
}

function createMultiTenantWorkerRuntime({ supabase, evo, cfg }) {
  const state = {
    startedAt: new Date().toISOString(),
    workerId: cfg.workerId,
    workerVersion: WORKER_VERSION,
    dispatchEnabled: Boolean(cfg.queueDispatchEnabled),
    evolutionVersion: null,
    activeTenants: [],
    instances: {},
    rrCursor: 0,
    lastTenantSyncAt: null,
    lastExpireSweepAt: null,
    missingSchemaWarnAt: 0,
    stats: {
      sent: 0,
      cancelled: 0,
      expired: 0,
      failed: 0,
      uncertain: 0,
      commandsProcessed: 0
    }
  };

  let shuttingDown = false;
  let syncBusy = false;
  let queueBusy = false;
  let cmdBusy = false;
  let hbBusy = false;
  let expireBusy = false;

  function journalPathFor(instanceName) {
    const safe = String(instanceName || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(cfg.journalDir, `journal-${safe}.json`);
  }

  function readSentJournal(instanceName) {
    try {
      const jp = journalPathFor(instanceName);
      if (!fs.existsSync(jp)) return {};
      const parsed = JSON.parse(fs.readFileSync(jp, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeSentJournal(instanceName, journalObj) {
    try {
      const jp = journalPathFor(instanceName);
      const entries = Object.keys(journalObj || {});
      if (entries.length === 0) {
        if (fs.existsSync(jp)) fs.unlinkSync(jp);
        return;
      }
      fs.mkdirSync(path.dirname(jp), { recursive: true });
      fs.writeFileSync(jp, JSON.stringify(journalObj), 'utf8');
    } catch (_) {}
  }

  function recordAcceptedInJournal(instanceName, msgId, providerResponse) {
    const journal = readSentJournal(instanceName);
    journal[msgId] = { sentAt: new Date().toISOString(), providerResponse };
    writeSentJournal(instanceName, journal);
  }

  function removeFromSentJournal(instanceName, msgId) {
    const journal = readSentJournal(instanceName);
    if (journal[msgId]) {
      delete journal[msgId];
      writeSentJournal(instanceName, journal);
    }
  }

  async function commitSentWithRetry(instanceName, msgId, providerResponse, sentAtIso, maxRetries = 5) {
    let lastErr = null;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const { error } = await supabase
          .from('whatsapp_message_queue')
          .update({
            status: 'sent',
            sent_at: sentAtIso,
            locked_by: null,
            locked_at: null,
            last_error: null,
            provider_response: providerResponse,
            updated_at: new Date().toISOString()
          })
          .eq('id', msgId);

        if (!error) {
          removeFromSentJournal(instanceName, msgId);
          return { committed: true };
        }
        lastErr = error;
      } catch (err) {
        lastErr = err;
      }
      if (attempt < maxRetries - 1) {
        await sleep(Math.min(8000, 400 * Math.pow(2, attempt)));
      }
    }
    return { committed: false, error: lastErr };
  }

  async function reconcileSentJournal(instanceName) {
    const journal = readSentJournal(instanceName);
    const ids = Object.keys(journal);
    if (ids.length === 0) return { reconciled: 0 };

    let reconciled = 0;
    for (const msgId of ids) {
      const entry = journal[msgId];
      if (!entry) continue;
      const res = await commitSentWithRetry(
        instanceName,
        msgId,
        entry.providerResponse || { transport: WORKER_VERSION, reconciledFromJournal: true },
        entry.sentAt || new Date().toISOString(),
        2
      );
      if (res.committed) reconciled++;
    }
    return { reconciled };
  }

  function logMissingSchemaOnce(context, err) {
    const now = Date.now();
    if (now - state.missingSchemaWarnAt > 60000) {
      state.missingSchemaWarnAt = now;
      console.warn(`[Worker] Tabela/RPC ausente (${context}): ${err.message}`);
    }
  }

  async function syncActiveTenants() {
    if (syncBusy || shuttingDown) return state.activeTenants;
    syncBusy = true;
    try {
      const { data, error } = await supabase
        .from('tenants')
        .select('id, slug, name, status, evolution_instance, whatsapp_dispatch_enabled')
        .in('status', ['active', 'trial'])
        .not('evolution_instance', 'is', null);

      if (error) {
        if (isMissingSchemaError(error)) logMissingSchemaOnce('tenants', error);
        else console.warn('[TenantSync] Erro:', error.message);
        return state.activeTenants;
      }

      const list = (data || []).filter((t) => String(t.evolution_instance || '').trim() !== '');
      state.activeTenants = list;
      state.lastTenantSyncAt = new Date().toISOString();

      for (const t of list) {
        const inst = t.evolution_instance;
        if (!state.instances[inst]) {
          state.instances[inst] = {
            tenantId: t.id,
            slug: t.slug,
            connectionState: 'connecting',
            connected: false,
            lastHeartbeatAt: null,
            lastError: null
          };
        }
      }
      return list;
    } catch (err) {
      console.warn('[TenantSync] Erro inesperado:', err.message);
      return state.activeTenants;
    } finally {
      syncBusy = false;
    }
  }

  async function refreshInstanceStatus(instanceName, tenantId) {
    const status = await evo.checkConnectionState(instanceName);
    if (!state.instances[instanceName]) {
      state.instances[instanceName] = { tenantId, connectionState: 'close', connected: false };
    }
    state.instances[instanceName].connectionState = status.state;
    state.instances[instanceName].connected = Boolean(status.connected);
    state.instances[instanceName].lastError = status.error || (status.connected ? null : state.instances[instanceName].lastError);

    if (status.reachable && !state.evolutionVersion) {
      state.evolutionVersion = await evo.fetchVersion();
    }
    return status;
  }

  async function fetchInstanceQueueStats(instanceName, tenantId) {
    try {
      const sinceIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from('whatsapp_message_queue')
        .select('status')
        .eq('tenant_id', tenantId)
        .eq('instance_name', instanceName)
        .gte('created_at', sinceIso);
      if (error) return {};
      const counts = { pending: 0, processing: 0, sent: 0, failed: 0, uncertain: 0, expired: 0, cancelled: 0 };
      for (const row of data || []) {
        if (counts[row.status] !== undefined) counts[row.status]++;
      }
      return counts;
    } catch (_) {
      return {};
    }
  }

  async function runHeartbeatsAll() {
    if (hbBusy || shuttingDown) return;
    hbBusy = true;
    try {
      const tenants = state.activeTenants.length > 0 ? state.activeTenants : await syncActiveTenants();
      const payloads = [];
      const BATCH_CONCURRENCY = 5;

      for (let i = 0; i < tenants.length; i += BATCH_CONCURRENCY) {
        if (shuttingDown) break;
        const slice = tenants.slice(i, i + BATCH_CONCURRENCY);
        const results = await Promise.allSettled(
          slice.map(async (t) => {
            const inst = t.evolution_instance;
            await refreshInstanceStatus(inst, t.id);
            const queueStats = await fetchInstanceQueueStats(inst, t.id);
            const nowIso = new Date().toISOString();
            const versionLabel = state.evolutionVersion
              ? `${WORKER_VERSION} | evo:${state.evolutionVersion}`
              : WORKER_VERSION;
            const instState = state.instances[inst] || {};
            return {
              inst,
              nowIso,
              payload: {
                instance_name: inst,
                tenant_id: t.id,
                worker_id: cfg.workerId,
                worker_hostname: os.hostname(),
                connection_state: instState.connectionState || 'close',
                connected: Boolean(instState.connected),
                dispatch_enabled: Boolean(cfg.queueDispatchEnabled && t.whatsapp_dispatch_enabled !== false),
                evolution_version: versionLabel,
                queue_stats: queueStats,
                last_error: instState.lastError || null,
                last_heartbeat_at: nowIso,
                updated_at: nowIso
              }
            };
          })
        );
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) payloads.push(r.value);
        }
      }

      if (payloads.length > 0) {
        const rows = payloads.map((p) => p.payload);
        const { error } = await supabase
          .from('whatsapp_worker_state')
          .upsert(rows, { onConflict: 'instance_name' });
        if (!error) {
          for (const p of payloads) {
            if (state.instances[p.inst]) state.instances[p.inst].lastHeartbeatAt = p.nowIso;
          }
        } else {
          for (const p of payloads) {
            const singleRes = await supabase
              .from('whatsapp_worker_state')
              .upsert(p.payload, { onConflict: 'instance_name' });
            if (!singleRes?.error && state.instances[p.inst]) {
              state.instances[p.inst].lastHeartbeatAt = p.nowIso;
            }
          }
        }
      }
    } catch (err) {
      console.warn('[Heartbeat] Erro:', err.message);
    } finally {
      hbBusy = false;
    }
  }

  async function sweepExpiredMessages() {
    if (expireBusy || shuttingDown) return;
    expireBusy = true;
    try {
      const { data, error } = await supabase.rpc('expire_whatsapp_queue_messages', {
        p_instance_name: null,
        p_tenant_id: null
      });
      if (error) {
        if (isMissingSchemaError(error)) logMissingSchemaOnce('expire_whatsapp_queue_messages', error);
        return;
      }
      state.lastExpireSweepAt = new Date().toISOString();
      if (Number(data) > 0) state.stats.expired += Number(data);
    } catch (_) {
    } finally {
      expireBusy = false;
    }
  }

  async function validateMessageBeforeSend(msg) {
    if (msg.expires_at && new Date(msg.expires_at).getTime() < Date.now()) {
      return { allow: false, newStatus: 'expired', reason: 'expired_before_send' };
    }
    if (!msg.appointment_id) return { allow: true };

    const { data: apt, error } = await supabase
      .from('appointments')
      .select('id, status, pix_status, date, time, expires_at')
      .eq('tenant_id', msg.tenant_id)
      .eq('id', msg.appointment_id)
      .maybeSingle();

    if (error) return { allow: true };
    if (!apt) return { allow: false, newStatus: 'cancelled', reason: 'appointment_not_found' };

    const msgType = String(msg.message_type || '').toLowerCase();
    const aptStatus = String(apt.status || '').toLowerCase();
    const pixStatus = String(apt.pix_status || '').toLowerCase();
    const meta = msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : {};

    if ((aptStatus === 'cancelled' || aptStatus === 'rejected') && msgType !== 'rejected') {
      return { allow: false, newStatus: 'cancelled', reason: `appointment_${aptStatus}` };
    }
    if (msgType === 'pix_code' || (msgType === 'created' && meta.pixPending)) {
      if (pixStatus === 'paid' || aptStatus === 'confirmed') {
        return { allow: false, newStatus: 'cancelled', reason: 'pix_already_paid' };
      }
      if (pixStatus === 'expired' || (apt.expires_at && new Date(apt.expires_at).getTime() < Date.now())) {
        return { allow: false, newStatus: 'expired', reason: 'pix_hold_expired' };
      }
    }
    if (msgType === 'reminder') {
      if (aptStatus !== 'confirmed') {
        return { allow: false, newStatus: 'cancelled', reason: `reminder_status_${aptStatus}` };
      }
      if ((meta.date && apt.date && meta.date !== apt.date) || (meta.time && apt.time && meta.time !== apt.time)) {
        return { allow: false, newStatus: 'cancelled', reason: 'appointment_rescheduled' };
      }
    }
    return { allow: true };
  }

  async function markQueueTerminal(msgId, status, reason) {
    await supabase
      .from('whatsapp_message_queue')
      .update({
        status,
        locked_by: null,
        locked_at: null,
        last_error: reason,
        updated_at: new Date().toISOString()
      })
      .eq('id', msgId);
  }

  async function processInstanceSlice(tenant) {
    const inst = tenant.evolution_instance;
    if (!cfg.queueDispatchEnabled || tenant.whatsapp_dispatch_enabled === false) {
      return 0;
    }

    await reconcileSentJournal(inst);

    const status = await refreshInstanceStatus(inst, tenant.id);
    if (!status.reachable || !status.connected) return 0;

    const { data: messages, error } = await supabase.rpc('claim_whatsapp_queue_messages', {
      p_worker_id: cfg.workerId,
      p_instance_name: inst,
      p_batch_size: cfg.batchSizePerInstance,
      p_lease_seconds: cfg.leaseSeconds,
      p_tenant_id: tenant.id
    });

    if (error) {
      if (isMissingSchemaError(error)) logMissingSchemaOnce('claim_whatsapp_queue_messages', error);
      return 0;
    }
    if (!Array.isArray(messages) || messages.length === 0) return 0;

    let sentCount = 0;
    for (const msg of messages) {
      if (shuttingDown) break;

      const check = await validateMessageBeforeSend(msg);
      if (!check.allow) {
        await markQueueTerminal(msg.id, check.newStatus, check.reason);
        if (check.newStatus === 'expired') state.stats.expired++;
        else state.stats.cancelled++;
        continue;
      }

      let sentResp = null;
      try {
        const delayMs = msg.message_type === 'pix_code' ? 500 : 1000;
        sentResp = await evo.sendText(inst, msg.recipient_phone, msg.message_text, delayMs);
      } catch (sendErr) {
        const classified = classifySendError(sendErr);
        const attempts = Number(msg.attempts || 1);
        const maxAttempts = Number(msg.max_attempts || 5);

        if (classified.outcome === 'uncertain') {
          state.stats.uncertain++;
          await markQueueTerminal(msg.id, 'uncertain', classified.reason.slice(0, 500));
        } else if (classified.outcome === 'permanent') {
          state.stats.failed++;
          await supabase
            .from('whatsapp_message_queue')
            .update({
              status: 'failed',
              attempts: maxAttempts,
              locked_by: null,
              locked_at: null,
              last_error: classified.reason.slice(0, 500),
              updated_at: new Date().toISOString()
            })
            .eq('id', msg.id);
        } else {
          state.stats.failed++;
          const idx = Math.min(Math.max(attempts - 1, 0), RETRY_DELAYS_SEC.length - 1);
          const nextRetryIso = new Date(Date.now() + RETRY_DELAYS_SEC[idx] * 1000).toISOString();
          await supabase
            .from('whatsapp_message_queue')
            .update({
              status: 'failed',
              next_retry_at: nextRetryIso,
              locked_by: null,
              locked_at: null,
              last_error: classified.reason.slice(0, 500),
              updated_at: new Date().toISOString()
            })
            .eq('id', msg.id);
        }
        continue;
      }

      const providerResponse = {
        transport: WORKER_VERSION,
        instance: inst,
        tenantId: tenant.id,
        phone: sentResp.phone,
        messageId: sentResp.messageId
      };
      const sentAtIso = new Date().toISOString();
      recordAcceptedInJournal(inst, msg.id, providerResponse);
      await commitSentWithRetry(inst, msg.id, providerResponse, sentAtIso, 5);
      state.stats.sent++;
      sentCount++;
      await sleep(cfg.messageDelayMs);
    }

    return sentCount;
  }

  // Round-Robin justo entre todas as instancias ativas (com pre-check leve para evitar RPCs ociosas)
  async function processQueueRoundRobin() {
    if (queueBusy || shuttingDown) return { skipped: 'busy' };
    queueBusy = true;
    try {
      const tenants = state.activeTenants.length > 0 ? state.activeTenants : await syncActiveTenants();
      if (tenants.length === 0) return { processed: 0, instances: 0 };

      let pendingTenantIds = null;
      let pendingInstances = null;
      try {
        const pre = await supabase
          .from('whatsapp_message_queue')
          .select('tenant_id, instance_name')
          .eq('status', 'pending')
          .lte('next_retry_at', new Date().toISOString())
          .limit(200);
        if (pre && !pre.error && Array.isArray(pre.data)) {
          if (pre.data.length === 0) {
            state.rrCursor = (state.rrCursor + 1) % tenants.length;
            return { processed: 0, instances: tenants.length, skipped: 'queue_empty' };
          }
          pendingTenantIds = new Set(pre.data.map((r) => r.tenant_id).filter(Boolean));
          pendingInstances = new Set(pre.data.map((r) => r.instance_name).filter(Boolean));
        }
      } catch (_) {}

      let totalProcessed = 0;
      const len = tenants.length;
      const start = state.rrCursor % len;

      for (let offset = 0; offset < len; offset++) {
        if (shuttingDown) break;
        const tenant = tenants[(start + offset) % len];
        if (
          pendingTenantIds &&
          !pendingTenantIds.has(tenant.id) &&
          (!pendingInstances || !pendingInstances.has(tenant.evolution_instance))
        ) {
          continue;
        }
        totalProcessed += await processInstanceSlice(tenant);
      }

      state.rrCursor = (start + 1) % len;
      return { processed: totalProcessed, instances: len };
    } finally {
      queueBusy = false;
    }
  }

  async function executeWorkerCommand(tenant, cmdRow) {
    const inst = tenant.evolution_instance;
    const cmd = cmdRow.command;
    const payload = cmdRow.payload || {};

    if (cmd === 'refresh_status') {
      const st = await refreshInstanceStatus(inst, tenant.id);
      return {
        instance: inst,
        state: st.state,
        connected: st.connected,
        dispatchEnabled: Boolean(cfg.queueDispatchEnabled && tenant.whatsapp_dispatch_enabled !== false)
      };
    }
    if (cmd === 'get_qrcode') {
      const qr = await evo.getQrCode(inst);
      await refreshInstanceStatus(inst, tenant.id);
      return qr;
    }
    if (cmd === 'request_pairing_code') {
      return await evo.requestPairingCode(inst, payload.phone);
    }
    if (cmd === 'disconnect') {
      const res = await evo.disconnect(inst);
      if (state.instances[inst]) {
        state.instances[inst].connectionState = 'close';
        state.instances[inst].connected = false;
      }
      return res;
    }
    throw new Error(`Comando desconhecido: ${cmd}`);
  }

  async function processCommandsAll() {
    if (cmdBusy || shuttingDown) return;
    cmdBusy = true;
    try {
      const tenants = state.activeTenants.length > 0 ? state.activeTenants : await syncActiveTenants();
      if (tenants.length === 0) return;

      let pendingTenantIds = null;
      let pendingInstances = null;
      try {
        const pre = await supabase
          .from('whatsapp_worker_commands')
          .select('tenant_id, instance_name')
          .eq('status', 'pending')
          .limit(50);
        if (pre && !pre.error && Array.isArray(pre.data)) {
          if (pre.data.length === 0) return;
          pendingTenantIds = new Set(pre.data.map((r) => r.tenant_id).filter(Boolean));
          pendingInstances = new Set(pre.data.map((r) => r.instance_name).filter(Boolean));
        }
      } catch (_) {}

      for (const tenant of tenants) {
        if (shuttingDown) break;
        if (
          pendingTenantIds &&
          !pendingTenantIds.has(tenant.id) &&
          (!pendingInstances || !pendingInstances.has(tenant.evolution_instance))
        ) {
          continue;
        }
        const inst = tenant.evolution_instance;
        const { data: rows, error } = await supabase.rpc('claim_whatsapp_worker_command', {
          p_instance_name: inst,
          p_tenant_id: tenant.id
        });
        if (error) {
          if (isMissingSchemaError(error)) logMissingSchemaOnce('claim_whatsapp_worker_command', error);
          continue;
        }
        if (!Array.isArray(rows) || rows.length === 0) continue;

        for (const cmdRow of rows) {
          try {
            const result = await executeWorkerCommand(tenant, cmdRow);
            await supabase
              .from('whatsapp_worker_commands')
              .update({
                status: 'completed',
                result,
                error: null,
                completed_at: new Date().toISOString()
              })
              .eq('id', cmdRow.id);
            state.stats.commandsProcessed++;
          } catch (err) {
            await supabase
              .from('whatsapp_worker_commands')
              .update({
                status: 'failed',
                error: String(err.message || err).slice(0, 500),
                completed_at: new Date().toISOString()
              })
              .eq('id', cmdRow.id);
          }
        }
      }
    } catch (err) {
      console.warn('[Commands] Erro:', err.message);
    } finally {
      cmdBusy = false;
    }
  }

  function startHealthServer() {
    const server = http.createServer((req, res) => {
      if (req.url === '/health' || req.url === '/') {
        const mem = process.memoryUsage();
        const body = {
          ok: true,
          workerId: cfg.workerId,
          workerVersion: WORKER_VERSION,
          dispatchEnabled: state.dispatchEnabled,
          evolutionVersion: state.evolutionVersion,
          activeTenantsCount: state.activeTenants.length,
          instances: state.instances,
          rssMB: Math.round(mem.rss / (1024 * 1024)),
          lastTenantSyncAt: state.lastTenantSyncAt,
          lastExpireSweepAt: state.lastExpireSweepAt,
          stats: state.stats
        };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(body, null, 2));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
    });

    server.listen(cfg.healthPort, cfg.healthHost, () => {
      console.log(`[Worker] Healthcheck HTTP ativo em http://${cfg.healthHost}:${cfg.healthPort}/health`);
    });
    return server;
  }

  return {
    state,
    syncActiveTenants,
    refreshInstanceStatus,
    runHeartbeatsAll,
    sweepExpiredMessages,
    validateMessageBeforeSend,
    reconcileSentJournal,
    processQueueRoundRobin,
    processCommandsAll,
    executeWorkerCommand,
    startHealthServer,
    isQueueBusy: () => queueBusy,
    markShuttingDown: () => {
      shuttingDown = true;
    }
  };
}

async function main() {
  loadLocalEnv(__dirname);
  const cfg = buildConfig();

  if (!cfg.supabaseUrl || !cfg.supabaseKey || cfg.supabaseUrl.includes('seu-projeto')) {
    console.error('[Worker] Configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY antes de iniciar.');
    process.exit(1);
  }
  if (!cfg.evolutionUrl || !cfg.evolutionApiKey || cfg.evolutionApiKey.includes('sua-chave')) {
    console.error('[Worker] Configure EVOLUTION_API_URL e EVOLUTION_API_KEY antes de iniciar.');
    process.exit(1);
  }

  const supabase = createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const evo = createEvolutionClient(cfg);
  const runtime = createMultiTenantWorkerRuntime({ supabase, evo, cfg });

  const modeLabel = cfg.queueDispatchEnabled ? 'DISPAROS ATIVOS' : 'MODO SEGURO (DISPAROS PAUSADOS)';
  console.log(`[Worker] Iniciando ${cfg.workerId} (${WORKER_VERSION}) [${modeLabel}] em ${cfg.evolutionUrl}`);
  const healthServer = runtime.startHealthServer();

  await runtime.syncActiveTenants();
  await runtime.runHeartbeatsAll();
  await runtime.sweepExpiredMessages();

  const syncTimer = setInterval(() => runtime.syncActiveTenants(), cfg.tenantSyncIntervalMs);
  const hbTimer = setInterval(() => runtime.runHeartbeatsAll(), cfg.heartbeatIntervalMs);
  const cmdTimer = setInterval(() => runtime.processCommandsAll(), cfg.commandPollMs);
  const queueTimer = setInterval(() => runtime.processQueueRoundRobin(), cfg.pollIntervalMs);
  const expTimer = setInterval(() => runtime.sweepExpiredMessages(), cfg.expireSweepMs);

  const shutdown = async (sig) => {
    console.log(`[Worker] Encerrando (${sig})...`);
    runtime.markShuttingDown();
    clearInterval(syncTimer);
    clearInterval(hbTimer);
    clearInterval(cmdTimer);
    clearInterval(queueTimer);
    clearInterval(expTimer);

    const waitDeadline = Date.now() + 8000;
    while (runtime.isQueueBusy() && Date.now() < waitDeadline) {
      await sleep(150);
    }

    healthServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2500);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => {
    console.warn('[Worker] Promise não tratada:', err?.message || err);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Worker] Erro fatal:', err);
    process.exit(1);
  });
}

module.exports = {
  WORKER_VERSION,
  RETRY_DELAYS_SEC,
  PRE_CONNECT_NET_CODES,
  loadLocalEnv,
  normalizeWhatsAppPhone,
  buildConfig,
  PermanentSendError,
  UncertainDeliveryError,
  EvolutionHttpError,
  classifySendError,
  createEvolutionClient,
  createMultiTenantWorkerRuntime
};
