process.env.NODE_ENV = 'test';
process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || 'load20_test_admin_secret_1234567890';
process.env.SUPERADMIN_SECRET = process.env.SUPERADMIN_SECRET || 'load20_test_superadmin_secret_123456';
process.env.CRON_SECRET = process.env.CRON_SECRET || 'load20_test_cron_secret_123456';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const app = require('../server');
const { testStore, resetTestStore } = require('../src/supabase');
const { buildConfig, createMultiTenantWorkerRuntime } = require('../queue-worker/index');

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.floor((p / 100) * sortedArr.length));
  return sortedArr[idx];
}

async function main() {
  resetTestStore();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalFetch = global.fetch;

  async function req(urlPath, opts = {}) {
    const t0 = Date.now();
    const res = await originalFetch(base + urlPath, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers || {})
      }
    });
    const ms = Date.now() - t0;
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (_) {}
    return { status: res.status, text, json, ms };
  }

  let passed = 0;
  function pass(label) {
    passed++;
    console.log(`  [PASS] ${label}`);
  }

  try {
    const TOTAL_TENANTS = 20;
    console.log(`=== 1. Provisionamento Simultaneo de ${TOTAL_TENANTS} Saloes ===`);

    const saLogin = await req('/api/superadmin/login', {
      method: 'POST',
      body: JSON.stringify({ secret: process.env.SUPERADMIN_SECRET })
    });
    assert.strictEqual(saLogin.status, 200);
    const saToken = saLogin.json.token;

    const tenantInputs = Array.from({ length: TOTAL_TENANTS }, (_, idx) => {
      const n = String(idx + 1).padStart(2, '0');
      const slug = `salao-${n}`;
      const pin = `741${String(idx + 100)}`;
      return {
        idx,
        n,
        slug,
        name: `Studio Beleza ${n}`,
        pin,
        customDomain: idx >= 10 ? `${slug}.com.br` : null
      };
    });

    const createdResults = await Promise.all(
      tenantInputs.map((ti) =>
        req('/api/superadmin/tenants', {
          method: 'POST',
          headers: { Authorization: `Bearer ${saToken}` },
          body: JSON.stringify({
            name: ti.name,
            slug: ti.slug,
            customDomain: ti.customDomain,
            adminPin: ti.pin,
            landingFolder: '_default',
            phoneFormatted: `(11) 99000-00${ti.n}`
          })
        })
      )
    );

    const tenants = createdResults.map((res, idx) => {
      assert.strictEqual(res.status, 201, `Falha ao criar ${tenantInputs[idx].slug}: ${res.text}`);
      return { ...tenantInputs[idx], id: res.json.tenant.id };
    });
    assert.strictEqual(tenants.length, TOTAL_TENANTS);
    pass(`${TOTAL_TENANTS} saloes provisionados com sucesso (10 por slug, 10 por dominio proprio)`);

    console.log(`=== 2. SSR Concorrente & Isolamento Visual (${TOTAL_TENANTS} requests simultaneos) ===`);
    const ssrResponses = await Promise.all(
      tenants.map((t) =>
        t.customDomain
          ? req('/', { headers: { 'x-forwarded-host': t.customDomain } })
          : req(`/s/${t.slug}`)
      )
    );
    const ssrLatencies = ssrResponses.map((r) => r.ms).sort((a, b) => a - b);
    ssrResponses.forEach((res, idx) => {
      const t = tenants[idx];
      assert.strictEqual(res.status, 200);
      assert.ok(res.text.includes(`"slug":"${t.slug}"`), `SSR sem slug ${t.slug}`);
      assert.ok(res.text.includes(t.name), `SSR sem nome ${t.name}`);
      const neighbor = tenants[(idx + 1) % TOTAL_TENANTS];
      assert.ok(!res.text.includes(`"slug":"${neighbor.slug}"`), `Vazamento de ${neighbor.slug} em ${t.slug}`);
    });
    pass(
      `20 SSR simultaneos sem vazamento (p50=${percentile(ssrLatencies, 50)}ms, p95=${percentile(ssrLatencies, 95)}ms, max=${ssrLatencies[ssrLatencies.length - 1]}ms)`
    );

    console.log('=== 3. Logins Admin, Catalogo & Isolamento Cross-Tenant (20 saloes) ===');
    const loginResponses = await Promise.all(
      tenants.map((t) =>
        req(`/api/t/${t.slug}/admin/login`, {
          method: 'POST',
          body: JSON.stringify({ pin: t.pin })
        })
      )
    );
    loginResponses.forEach((res, idx) => {
      assert.strictEqual(res.status, 200);
      assert.ok(res.json.token);
      tenants[idx].adminToken = res.json.token;
    });

    const crossCheck = await req(`/api/t/${tenants[19].slug}/appointments`, {
      headers: { Authorization: `Bearer ${tenants[0].adminToken}` }
    });
    assert.strictEqual(crossCheck.status, 401);

    const catalogResults = await Promise.all(
      tenants.map(async (t) => {
        const svcRes = await req(`/api/t/${t.slug}/services`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${t.adminToken}` },
          body: JSON.stringify({
            name: `Procedimento Exclusivo ${t.n}`,
            category: 'Principais',
            price: 120 + t.idx * 5,
            duration: 60,
            maintenanceIntervalDays: 20,
            active: true
          })
        });
        assert.ok(svcRes.status === 200 || svcRes.status === 201, `Service status=${svcRes.status}`);

        const stfRes = await req(`/api/t/${t.slug}/staff`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${t.adminToken}` },
          body: JSON.stringify({
            name: `Profissional ${t.n}`,
            role: 'Especialista',
            active: true
          })
        });
        assert.ok(stfRes.status === 200 || stfRes.status === 201, `Staff status=${stfRes.status}`);
        return { serviceId: svcRes.json.id, staffId: stfRes.json.id };
      })
    );
    tenants.forEach((t, idx) => {
      t.serviceId = catalogResults[idx].serviceId;
      t.staffId = catalogResults[idx].staffId;
    });
    pass('20 admins autenticados, catalogo e equipe isolados, cross-tenant rejeitado (401)');

    console.log('=== 4. Carga Concorrente de 100 Agendamentos (5 por salao x 20 saloes) ===');
    const bookingDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const times = ['09:00', '10:30', '13:30', '15:00', '16:30'];

    const bookingJobs = [];
    for (const t of tenants) {
      for (let slotIdx = 0; slotIdx < times.length; slotIdx++) {
        bookingJobs.push({ t, time: times[slotIdx], slotIdx });
      }
    }

    const bookingResponses = await Promise.all(
      bookingJobs.map((job) =>
        req(`/api/t/${job.t.slug}/appointments`, {
          method: 'POST',
          body: JSON.stringify({
            clientName: `Cliente ${job.t.n}-${job.slotIdx + 1}`,
            clientPhone: `11988${job.t.n}${String(job.slotIdx + 1).padStart(4, '0')}`,
            serviceId: job.t.serviceId,
            staffId: job.t.staffId,
            date: bookingDate,
            time: job.time,
            paymentMethod: 'salon'
          })
        })
      )
    );

    const bookLatencies = bookingResponses.map((r) => r.ms).sort((a, b) => a - b);
    bookingResponses.forEach((res, idx) => {
      assert.strictEqual(res.status, 201, `Agendamento ${idx} falhou: ${res.text}`);
    });

    const listChecks = await Promise.all(
      tenants.map((t) =>
        req(`/api/t/${t.slug}/appointments`, {
          headers: { Authorization: `Bearer ${t.adminToken}` }
        })
      )
    );
    listChecks.forEach((res, idx) => {
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.length, 5, `Esperado 5 agendamentos em ${tenants[idx].slug}, veio ${res.json.length}`);
    });
    pass(
      `100 agendamentos concorrentes criados e isolados (p50=${percentile(bookLatencies, 50)}ms, p95=${percentile(bookLatencies, 95)}ms, max=${bookLatencies[bookLatencies.length - 1]}ms)`
    );

    console.log('=== 5. Automacao Batch WhatsApp em 20 Saloes Simultaneos ===');
    const { dateKeyInSaoPaulo } = require('../src/utils');
    const twentyDaysAgo = dateKeyInSaoPaulo(Date.now() - 20 * 24 * 60 * 60 * 1000);
    for (const t of tenants) {
      testStore.appointments.get(t.id).push({
        tenant_id: t.id,
        id: `AG-MAINT-${t.n}`,
        client_name: `Retorno ${t.n}`,
        client_phone: `11977${t.n}0001`,
        service_id: t.serviceId,
        service_name: `Procedimento Exclusivo ${t.n}`,
        service_price: 150,
        staff_id: t.staffId,
        staff_name: `Profissional ${t.n}`,
        addons: [],
        total_price: 150,
        date: twentyDaysAgo,
        time: '14:00',
        duration: 60,
        status: 'completed',
        pix_deposit_amount: 0,
        pix_status: 'waived',
        pix_payment_data: {},
        reminder_sent: false,
        maintenance_sent: false,
        followup_sent: true,
        created_at: new Date(Date.now() - 21 * 24 * 60 * 60 * 1000).toISOString()
      });
    }

    const cronRes = await req('/api/cron/whatsapp-automations?force=1', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.strictEqual(cronRes.status, 200);
    assert.strictEqual(cronRes.json.ok, true);
    assert.strictEqual(cronRes.json.tenantsChecked, TOTAL_TENANTS);
    assert.ok(cronRes.json.maintenancesSent >= TOTAL_TENANTS);
    pass(`Cron batch processou ${cronRes.json.tenantsChecked} saloes em ${cronRes.ms}ms (${cronRes.json.maintenancesSent} retornos enfileirados)`);

    console.log('=== 6. Queue-Worker Round-Robin & Pre-Check Ocioso (20 Saloes / 60 Mensagens) ===');
    const tmpJournalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-load20-worker-'));
    const tenantRows = tenants.map((t) => ({
      id: t.id,
      slug: t.slug,
      name: t.name,
      status: 'active',
      evolution_instance: t.slug,
      whatsapp_dispatch_enabled: true
    }));

    const mockQueue = [];
    for (const t of tenants) {
      for (let m = 1; m <= 3; m++) {
        mockQueue.push({
          id: `q-${t.n}-${m}`,
          tenant_id: t.id,
          instance_name: t.slug,
          recipient_phone: `5511966${t.n}000${m}`,
          message_text: `Mensagem ${m} de ${t.slug}`,
          message_type: 'created',
          status: 'pending',
          next_retry_at: new Date(Date.now() - 1000).toISOString(),
          attempts: 1,
          max_attempts: 5
        });
      }
    }

    let claimMessageRpcs = 0;
    let claimCommandRpcs = 0;
    const sentDispatches = [];

    const mockSupabase = {
      from(table) {
        let eqStatus = null;
        return {
          select() { return this; },
          in() { return this; },
          eq(col, val) {
            if (col === 'status') eqStatus = val;
            return this;
          },
          lte() { return this; },
          limit() {
            if (table === 'whatsapp_message_queue' && eqStatus === 'pending') {
              return Promise.resolve({
                data: mockQueue.filter((m) => m.status === 'pending' && !m._claimed),
                error: null
              });
            }
            if (table === 'whatsapp_worker_commands' && eqStatus === 'pending') {
              return Promise.resolve({ data: [], error: null });
            }
            return Promise.resolve({ data: [], error: null });
          },
          not() { return Promise.resolve({ data: tenantRows, error: null }); },
          gte() { return Promise.resolve({ data: [], error: null }); },
          update(patch) {
            return {
              eq(col, val) {
                const found = mockQueue.find((m) => m[col] === val);
                if (found) Object.assign(found, patch);
                return Promise.resolve({ error: null });
              }
            };
          },
          upsert() { return Promise.resolve({ error: null }); }
        };
      },
      rpc(fnName, params) {
        if (fnName === 'claim_whatsapp_queue_messages') {
          claimMessageRpcs++;
          const items = mockQueue
            .filter((m) => m.instance_name === params.p_instance_name && m.status === 'pending' && !m._claimed)
            .slice(0, params.p_batch_size);
          items.forEach((i) => {
            i._claimed = true;
            i.status = 'processing';
          });
          return Promise.resolve({ data: items, error: null });
        }
        if (fnName === 'claim_whatsapp_worker_command') {
          claimCommandRpcs++;
          return Promise.resolve({ data: [], error: null });
        }
        return Promise.resolve({ data: 0, error: null });
      }
    };

    const mockEvo = {
      fetchVersion: async () => '2.3.7',
      checkConnectionState: async () => ({ reachable: true, exists: true, state: 'open', connected: true }),
      sendText: async (inst, phone, text) => {
        sentDispatches.push({ inst, number: phone, text });
        return { phone, messageId: `evo-${sentDispatches.length}` };
      },
      getQrCode: async (inst) => ({ instance: inst, state: 'connecting', base64: 'data:image/png;base64,ABC' })
    };

    const workerCfg = buildConfig({
      supabaseUrl: 'https://mock.supabase.co',
      supabaseKey: 'mock_secret',
      evolutionUrl: 'http://mock-evo:8080',
      evolutionApiKey: 'mock_evo_key',
      queueDispatchEnabled: true,
      batchSizePerInstance: 2,
      messageDelayMs: 5,
      journalDir: tmpJournalDir,
      workerId: 'load20-worker'
    });

    const worker = createMultiTenantWorkerRuntime({
      cfg: workerCfg,
      supabase: mockSupabase,
      evo: mockEvo
    });
    await worker.syncActiveTenants();

    const tWorker0 = Date.now();
    const r1 = await worker.processQueueRoundRobin();
    const r2 = await worker.processQueueRoundRobin();
    const workerDispatchMs = Date.now() - tWorker0;

    assert.strictEqual(r1.processed, 40, `Rodada 1 deveria enviar 40 (2 por salao), enviou ${r1.processed}`);
    assert.strictEqual(r2.processed, 20, `Rodada 2 deveria enviar 20 restantes, enviou ${r2.processed}`);
    assert.strictEqual(sentDispatches.length, 60);

    // Pre-check ocioso: com fila e comandos vazios, ZERO RPCs de claim devem ser disparadas!
    const rpcsBeforeIdle = claimMessageRpcs;
    const rIdle = await worker.processQueueRoundRobin();
    await worker.processCommandsAll();
    assert.strictEqual(rIdle.skipped, 'queue_empty');
    assert.strictEqual(claimMessageRpcs, rpcsBeforeIdle, 'Pre-check falhou: disparou RPC de fila com fila vazia!');
    assert.strictEqual(claimCommandRpcs, 0, 'Pre-check falhou: disparou RPC de comando sem comandos pendentes!');

    await worker.runHeartbeatsAll();
    fs.rmSync(tmpJournalDir, { recursive: true, force: true });
    pass(`Worker Round-Robin despachou 60 msgs entre 20 saloes em ${workerDispatchMs}ms com 0 RPCs ociosas`);

    console.log(`\nALL ${passed} 20-TENANT LOAD & ISOLATION CHECKS PASSED!`);
  } finally {
    global.fetch = originalFetch;
    server.close();
  }
}

main().catch((err) => {
  console.error('\n[20-TENANT LOAD TEST FAILURE]:', err);
  process.exit(1);
});
