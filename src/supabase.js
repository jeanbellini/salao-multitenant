const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

// Load local .env automatically when present (without overwriting OS/Vercel env vars)
(function loadLocalEnv() {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf-8');
      content.split(/\r?\n/).forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.slice(0, eqIdx).trim();
          const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
          if (key && process.env[key] === undefined) {
            process.env[key] = val;
          }
        }
      });
    }
  } catch (e) {
    console.warn('[Env] Could not read local .env file:', e.message);
  }
})();

const isVercel = Boolean(process.env.VERCEL);
const isTestMode = process.env.NODE_ENV === 'test';

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim();
const SUPABASE_KEY = String(
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || ''
).trim();

let supabase = null;
if (SUPABASE_URL && SUPABASE_KEY) {
  try {
    supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  } catch (err) {
    console.warn('[Supabase] Could not initialize client:', err.message);
  }
}

// Isolated in-memory store ONLY for NODE_ENV=test when Supabase is not configured.
// Never reads or writes database.json on disk.
const testStore = {
  tenants: new Map(),
  tenantSettings: new Map(),
  runtimeState: new Map(),
  platformRuntimeState: new Map(),
  categories: new Map(),
  staff: new Map(),
  services: new Map(),
  appointments: new Map(),
  blocks: new Map(),
  clientPackages: new Map(),
  whatsappQueue: [],
  whatsappWorkerState: new Map(),
  whatsappCommands: []
};

function resetTestStore() {
  testStore.tenants.clear();
  testStore.tenantSettings.clear();
  testStore.runtimeState.clear();
  testStore.platformRuntimeState.clear();
  testStore.categories.clear();
  testStore.staff.clear();
  testStore.services.clear();
  testStore.appointments.clear();
  testStore.blocks.clear();
  testStore.clientPackages.clear();
  testStore.whatsappQueue = [];
  testStore.whatsappWorkerState.clear();
  testStore.whatsappCommands = [];
}

async function sb(promise, ctx = '') {
  const res = await promise;
  if (res && res.error) {
    console.error(`[Supabase Error ${ctx}]:`, res.error);
    const err = new Error(res.error.message || `Erro no banco de dados (${ctx})`);
    err.status = 500;
    err.code = res.error.code;
    err.details = res.error.details;
    err.ctx = ctx;
    throw err;
  }
  return res ? res.data : null;
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('Could not find the table') ||
    msg.includes('does not exist')
  );
}

function isPermissionError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === '42501' || msg.includes('permission denied') || msg.includes('row-level security');
}

function ensureDatabaseAvailable() {
  if (supabase) return 'supabase';
  if (isTestMode) return 'test';
  const err = new Error('Supabase não configurado (SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY obrigatórios).');
  err.status = 503;
  err.code = 'SUPABASE_NOT_CONFIGURED';
  throw err;
}

module.exports = {
  supabase,
  isVercel,
  isTestMode,
  testStore,
  resetTestStore,
  sb,
  isMissingTableError,
  isPermissionError,
  ensureDatabaseAvailable
};
