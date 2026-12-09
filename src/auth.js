const crypto = require('crypto');
const { getRuntimeState, saveRuntimeState } = require('./data-access');
const { securityAuthCache, invalidateSecurityAuthCache } = require('./cache');
const { getSecureClientIp } = require('./utils');

const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SUPERADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const APPOINTMENT_ACCESS_TTL_MS = 24 * 60 * 60 * 1000;
const ADMIN_MAX_PIN_ATTEMPTS = 5;
const ADMIN_LOCKOUT_MS = 10 * 60 * 1000;

const revokedSessionTokens = new Set();

function getAdminSessionSecret() {
  return String(process.env.ADMIN_SESSION_SECRET || '').trim();
}

function getSuperAdminSecret() {
  return String(process.env.SUPERADMIN_SECRET || '').trim();
}

function getAppointmentAccessSecret() {
  return (
    getAdminSessionSecret() ||
    String(process.env.CRON_SECRET || '').trim() ||
    'fallback-ephemeral-appointment-secret'
  );
}

// =========================================================================
// PIN HASHING & VALIDATION
// =========================================================================
function isPinHashed(storedPin) {
  return typeof storedPin === 'string' && storedPin.startsWith('scrypt$');
}

function hashPin(plainPin) {
  const clean = String(plainPin || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPin(enteredPin, storedPin) {
  const candidate = String(enteredPin || '').trim();
  const stored = String(storedPin || '').trim();
  if (!candidate || !stored) return false;

  if (isPinHashed(stored)) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const derivedBuf = crypto.scryptSync(candidate, salt, 64);
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (derivedBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(derivedBuf, expectedBuf);
    } catch (_) {
      return false;
    }
  }

  const candBuf = Buffer.from(candidate, 'utf8');
  const storBuf = Buffer.from(stored, 'utf8');
  if (candBuf.length !== storBuf.length) return false;
  return crypto.timingSafeEqual(candBuf, storBuf);
}

function validateNewPinStrength(newPin) {
  const clean = String(newPin || '').trim();
  if (!/^\d{6,12}$/.test(clean)) {
    return { valid: false, message: 'O novo PIN deve conter apenas números e ter no mínimo 6 dígitos.' };
  }
  const weakPins = new Set([
    '123456',
    '654321',
    '000000',
    '111111',
    '222222',
    '333333',
    '444444',
    '555555',
    '666666',
    '777777',
    '888888',
    '999999'
  ]);
  if (weakPins.has(clean)) {
    return { valid: false, message: 'Escolha um PIN menos óbvio (evite sequências como 123456 ou dígitos repetidos).' };
  }
  return { valid: true, clean };
}

// =========================================================================
// PERSISTENT SECURITY AUTH & LOCKOUT (ISOLATED BY TENANT_ID)
// =========================================================================
async function getPersistentSecurityAuth(tenantId, { bypassCache = false } = {}) {
  const fallback = {
    attemptsByIp: {},
    globalAttempts: { count: 0, lockedUntil: 0, updatedAt: 0 },
    minValidIssuedAt: 0
  };
  if (!bypassCache) {
    const cached = securityAuthCache.get(tenantId);
    if (cached) return cached;
  }
  const { version, state } = await getRuntimeState(tenantId, 'admin_security', fallback);
  const normalized = {
    ...fallback,
    ...state,
    attemptsByIp: state.attemptsByIp || {},
    globalAttempts: state.globalAttempts || fallback.globalAttempts,
    _version: version
  };
  securityAuthCache.set(tenantId, normalized, 15 * 1000);
  return normalized;
}

async function savePersistentSecurityAuth(tenantId, secState, expectedVersion = null) {
  const toSave = {
    attemptsByIp: secState.attemptsByIp || {},
    globalAttempts: secState.globalAttempts || { count: 0, lockedUntil: 0, updatedAt: 0 },
    minValidIssuedAt: Number(secState.minValidIssuedAt || 0)
  };
  const res = await saveRuntimeState(tenantId, 'admin_security', toSave, expectedVersion);
  if (res.saved) {
    securityAuthCache.set(tenantId, { ...toSave, _version: res.version }, 15 * 1000);
  } else {
    invalidateSecurityAuthCache(tenantId);
  }
  return res.saved;
}

async function recordFailedLoginAttemptAtomic(tenantId, clientIp) {
  const maxRetries = 3;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const secState = await getPersistentSecurityAuth(tenantId, { bypassCache: true });
    const now = Date.now();
    const ipRecord = secState.attemptsByIp[clientIp] || { count: 0, lockedUntil: 0 };
    const globalRecord = secState.globalAttempts || { count: 0, lockedUntil: 0 };

    const newIpCount = ipRecord.lockedUntil && now >= ipRecord.lockedUntil ? 1 : (ipRecord.count || 0) + 1;
    const newGlobalCount = globalRecord.lockedUntil && now >= globalRecord.lockedUntil ? 1 : (globalRecord.count || 0) + 1;

    const isIpLocked = newIpCount >= ADMIN_MAX_PIN_ATTEMPTS;
    const ipLockUntil = isIpLocked ? now + ADMIN_LOCKOUT_MS : 0;

    const isGlobalThrottled = newGlobalCount >= 30;
    const globalLockUntil = isGlobalThrottled ? now + 30 * 1000 : 0;

    secState.attemptsByIp[clientIp] = { count: newIpCount, lockedUntil: ipLockUntil, updatedAt: now };
    secState.globalAttempts = { count: newGlobalCount, lockedUntil: globalLockUntil, updatedAt: now };

    const ok = await savePersistentSecurityAuth(tenantId, secState, secState._version);
    if (ok) {
      return {
        isIpLocked,
        newIpCount,
        ipLockUntil,
        remainingAttempts: Math.max(0, ADMIN_MAX_PIN_ATTEMPTS - newIpCount)
      };
    }
  }
  return { isIpLocked: false, remainingAttempts: 1 };
}

async function clearIpFailedAttempts(tenantId, clientIp) {
  const secState = await getPersistentSecurityAuth(tenantId, { bypassCache: true });
  delete secState.attemptsByIp[clientIp];
  secState.globalAttempts = { count: 0, lockedUntil: 0, updatedAt: Date.now() };
  await savePersistentSecurityAuth(tenantId, secState, secState._version);
}

async function revokeAllTenantSessions(tenantId) {
  const secState = await getPersistentSecurityAuth(tenantId, { bypassCache: true });
  secState.minValidIssuedAt = Date.now();
  await savePersistentSecurityAuth(tenantId, secState, secState._version);
}

// =========================================================================
// TENANT-BOUND ADMIN SESSION TOKENS
// Format: tenantId.issuedAt.expiresAt.nonce.sig
// =========================================================================
function createAdminSessionToken(tenantId) {
  const secret = getAdminSessionSecret();
  if (!secret) {
    throw new Error('ADMIN_SESSION_SECRET não configurada nas variáveis de ambiente.');
  }
  const issuedAt = Date.now();
  const expiresAt = issuedAt + ADMIN_SESSION_TTL_MS;
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = `${tenantId}.${issuedAt}.${expiresAt}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return { token: `${payload}.${sig}`, issuedAt, expiresAt };
}

function verifyAdminSessionToken(token, expectedTenantId, minValidIssuedAt = 0) {
  const secret = getAdminSessionSecret();
  if (!secret || !token || typeof token !== 'string' || !expectedTenantId || revokedSessionTokens.has(token)) {
    return { valid: false };
  }
  const parts = token.split('.');
  if (parts.length !== 5) {
    return { valid: false };
  }
  const [tokenTenantId, issuedAtStr, expiresAtStr, nonce, sig] = parts;
  if (tokenTenantId !== expectedTenantId) {
    return { valid: false, tenantMismatch: true };
  }
  const issuedAt = Number(issuedAtStr);
  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || Date.now() > expiresAt) {
    return { valid: false, expired: true };
  }
  if (minValidIssuedAt && issuedAt < minValidIssuedAt) {
    return { valid: false, expired: true };
  }
  const payload = `${tokenTenantId}.${issuedAtStr}.${expiresAtStr}.${nonce}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (sig.length !== expectedSig.length) return { valid: false };
  try {
    const isValid = crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'));
    return { valid: isValid, tenantId: tokenTenantId, issuedAt, expiresAt };
  } catch (_) {
    return { valid: false };
  }
}

function extractBearerToken(req) {
  const authHeader = req.headers?.authorization || '';
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  return String(req.query?.token || req.headers?.['x-admin-token'] || '').trim();
}

async function isRequestAdmin(req) {
  if (!req.tenant?.id) return false;
  const token = extractBearerToken(req);
  if (!token) return false;
  const secState = await getPersistentSecurityAuth(req.tenant.id);
  const check = verifyAdminSessionToken(token, req.tenant.id, secState.minValidIssuedAt || 0);
  return Boolean(check.valid);
}

async function requireAdminAuth(req, res, next) {
  try {
    if (!req.tenant?.id) {
      return res.status(400).json({ ok: false, error: 'Contexto de salão ausente.' });
    }
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ ok: false, error: 'Acesso restrito. Faça login com o PIN da profissional.' });
    }
    const secState = await getPersistentSecurityAuth(req.tenant.id);
    const check = verifyAdminSessionToken(token, req.tenant.id, secState.minValidIssuedAt || 0);
    if (!check.valid) {
      return res.status(401).json({
        ok: false,
        expired: Boolean(check.expired),
        error: 'Sessão expirada ou inválida para este salão. Faça login novamente.'
      });
    }
    req.adminSession = check;
    return next();
  } catch (_) {
    return res.status(401).json({ ok: false, error: 'Erro ao validar sessão administrativa.' });
  }
}

// =========================================================================
// APPOINTMENT ACCESS TOKENS (BOUND TO TENANT_ID + APPOINTMENT_ID)
// =========================================================================
function generateAppointmentAccessToken(tenantId, appointmentId, ttlMs = APPOINTMENT_ACCESS_TTL_MS) {
  if (!tenantId || !appointmentId) return '';
  const expMs = Date.now() + Math.max(60 * 1000, Number(ttlMs) || APPOINTMENT_ACCESS_TTL_MS);
  const nonce = crypto.randomBytes(16).toString('hex');
  const sig = crypto
    .createHmac('sha256', getAppointmentAccessSecret())
    .update(`apt-access:v2:${String(tenantId)}:${String(appointmentId)}:${expMs}:${nonce}`)
    .digest('hex');
  return `${expMs}.${nonce}.${sig}`;
}

function extractAppointmentAccessToken(req) {
  const headerToken = req.headers?.['x-appointment-token'];
  const queryToken = req.query?.accessToken;
  return String(headerToken || queryToken || '').trim();
}

function verifyAppointmentAccessToken(tenantId, appointmentId, token) {
  if (!tenantId || !appointmentId || !token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expMsStr, nonce, sig] = parts;
  const expMs = Number(expMsStr);
  if (
    !Number.isFinite(expMs) ||
    Date.now() > expMs ||
    !/^[a-f0-9]{16,64}$/i.test(nonce) ||
    !/^[a-f0-9]{64}$/i.test(sig)
  ) {
    return false;
  }
  const expectedSig = crypto
    .createHmac('sha256', getAppointmentAccessSecret())
    .update(`apt-access:v2:${String(tenantId)}:${String(appointmentId)}:${expMsStr}:${nonce}`)
    .digest('hex');
  try {
    const sigBuf = Buffer.from(sig, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (sigBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expectedBuf);
  } catch (_) {
    return false;
  }
}

// =========================================================================
// SUPER-ADMIN & CRON AUTH
// =========================================================================
function verifySuperAdminSecret(candidate) {
  const expected = getSuperAdminSecret();
  const provided = String(candidate || '').trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createSuperAdminSessionToken() {
  const secret = getSuperAdminSecret();
  if (!secret) {
    throw new Error('SUPERADMIN_SECRET não configurada nas variáveis de ambiente.');
  }
  const issuedAt = Date.now();
  const expiresAt = issuedAt + SUPERADMIN_SESSION_TTL_MS;
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = `superadmin.${issuedAt}.${expiresAt}.${nonce}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return { token: `${payload}.${sig}`, issuedAt, expiresAt };
}

function verifySuperAdminSessionToken(token) {
  const secret = getSuperAdminSecret();
  if (!secret || !token || typeof token !== 'string') return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 5 || parts[0] !== 'superadmin') return { valid: false };
  const [, issuedAtStr, expiresAtStr, nonce, sig] = parts;
  const issuedAt = Number(issuedAtStr);
  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || Date.now() > expiresAt) {
    return { valid: false, expired: true };
  }
  const payload = `superadmin.${issuedAtStr}.${expiresAtStr}.${nonce}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (sig.length !== expectedSig.length) return { valid: false };
  try {
    const valid = crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'));
    return { valid, issuedAt, expiresAt };
  } catch (_) {
    return { valid: false };
  }
}

function requireSuperAdminAuth(req, res, next) {
  if (!getSuperAdminSecret()) {
    return res.status(500).json({
      ok: false,
      error: 'SUPERADMIN_SECRET não configurada no servidor.'
    });
  }
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ ok: false, error: 'Autenticação Super-Admin obrigatória.' });
  }
  const check = verifySuperAdminSessionToken(token);
  if (!check.valid) {
    return res.status(401).json({ ok: false, expired: Boolean(check.expired), error: 'Sessão Super-Admin inválida ou expirada.' });
  }
  req.superAdminSession = check;
  return next();
}

function hasValidCronSecret(req) {
  const expected = String(process.env.CRON_SECRET || '').trim();
  if (!expected) return false;
  const bearer = extractBearerToken(req);
  const headerSecret = String(req.headers?.['x-cron-secret'] || '').trim();
  const provided = bearer || headerSecret;
  if (!provided) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function requireCronOrSuperAdminAuth(req, res, next) {
  if (hasValidCronSecret(req)) return next();
  const token = extractBearerToken(req);
  if (token && verifySuperAdminSessionToken(token).valid) return next();
  return res.status(401).json({
    ok: false,
    error: 'Não autorizado. Informe CRON_SECRET ou sessão Super-Admin.'
  });
}

module.exports = {
  ADMIN_LOCKOUT_MS,
  ADMIN_MAX_PIN_ATTEMPTS,
  revokedSessionTokens,
  getAdminSessionSecret,
  getSuperAdminSecret,
  isPinHashed,
  hashPin,
  verifyPin,
  validateNewPinStrength,
  getPersistentSecurityAuth,
  savePersistentSecurityAuth,
  recordFailedLoginAttemptAtomic,
  clearIpFailedAttempts,
  revokeAllTenantSessions,
  createAdminSessionToken,
  verifyAdminSessionToken,
  extractBearerToken,
  isRequestAdmin,
  requireAdminAuth,
  generateAppointmentAccessToken,
  extractAppointmentAccessToken,
  verifyAppointmentAccessToken,
  verifySuperAdminSecret,
  createSuperAdminSessionToken,
  verifySuperAdminSessionToken,
  requireSuperAdminAuth,
  hasValidCronSecret,
  requireCronOrSuperAdminAuth,
  getSecureClientIp
};
