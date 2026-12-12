process.env.NODE_ENV = 'test';
process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || 'isolation_test_admin_secret_1234567890';
process.env.SUPERADMIN_SECRET = process.env.SUPERADMIN_SECRET || 'isolation_test_superadmin_secret_123456';
process.env.CRON_SECRET = process.env.CRON_SECRET || 'isolation_test_cron_secret_123456';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const app = require('../server');
const { testStore, resetTestStore } = require('../src/supabase');
const { buildConfig, createMultiTenantWorkerRuntime } = require('../queue-worker/index');

async function main() {
  resetTestStore();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const originalFetch = global.fetch;

  async function req(urlPath, opts = {}) {
    const res = await originalFetch(base + urlPath, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers || {})
      }
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (_) {}
    return { status: res.status, text, json };
  }

  let passed = 0;
  function pass(label) {
    passed++;
    console.log(`  [PASS] ${label}`);
  }

  try {
    console.log('=== 1. Super-Admin Auth & Provisionamento de Tenants ===');
    const saPage = await req('/superadmin');
    assert.strictEqual(saPage.status, 200);
    assert.ok(saPage.text.includes('Console Super-Admin'));
    pass('GET /superadmin retorna HTML 200');

    const saLogin = await req('/api/superadmin/login', {
      method: 'POST',
      body: JSON.stringify({ secret: process.env.SUPERADMIN_SECRET })
    });
    assert.strictEqual(saLogin.status, 200);
    const saToken = saLogin.json.token;
    assert.ok(saToken);
    pass('Login Super-Admin gera token válido');

    const createA = await req('/api/superadmin/tenants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        name: 'Salão Alpha',
        slug: 'salao-a',
        customDomain: 'agendamento.salaoa.com.br',
        landingFolder: 'studio-demo',
        evolutionInstance: 'salao-a',
        adminPin: '112233'
      })
    });
    assert.strictEqual(createA.status, 201);
    const tenantA = createA.json.tenant;

    const createB = await req('/api/superadmin/tenants', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        name: 'Salão Beta',
        slug: 'salao-b',
        landingFolder: '_default',
        evolutionInstance: 'salao-b',
        adminPin: '445566'
      })
    });
    assert.strictEqual(createB.status, 201);
    const tenantB = createB.json.tenant;
    pass('Dois tenants (salao-a e salao-b) provisionados');

    // SSR via slug & custom domain
    const ssrA = await req('/s/salao-a');
    assert.strictEqual(ssrA.status, 200);
    assert.ok(ssrA.text.includes('/api/t/salao-a'));
    assert.ok(ssrA.text.includes('/tenants/studio-demo/theme.css'));

    const ssrDomainA = await req('/', { headers: { 'x-forwarded-host': 'agendamento.salaoa.com.br' } });
    assert.strictEqual(ssrDomainA.status, 200);
    assert.ok(ssrDomainA.text.includes('/api/t/salao-a'));

    const ssrB = await req('/s/salao-b');
    assert.strictEqual(ssrB.status, 200);
    assert.ok(ssrB.text.includes('/tenants/_default/theme.css'));
    pass('SSR por slug e por custom_domain funciona com isolamento de vitrine');

    console.log('=== 2. Isolamento Completo de Dados (Catálogo, Equipe, Slots, Bloqueios, Pacotes) ===');
    const loginA = await req('/api/t/salao-a/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin: '112233' })
    });
    assert.strictEqual(loginA.status, 200);
    const tokenA = loginA.json.token;

    const loginB = await req('/api/t/salao-b/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin: '445566' })
    });
    assert.strictEqual(loginB.status, 200);
    const tokenB = loginB.json.token;

    const png1x1 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const svcA = await req('/api/t/salao-a/services', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        name: 'Lash Volume Brasileiro',
        category: 'Cílios',
        price: 180,
        duration: 120,
        image: png1x1,
        maintenanceIntervalDays: 20
      })
    });
    assert.strictEqual(svcA.status, 201);
    assert.ok(svcA.json.image.startsWith(`/mock-storage/${tenantA.id}/`));

    const svcB = await req('/api/t/salao-b/services', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({
        name: 'Corte Masculino Degradê',
        category: 'Barbearia',
        price: 60,
        duration: 45
      })
    });
    assert.strictEqual(svcB.status, 201);

    const listA = await req('/api/t/salao-a/services');
    const listB = await req('/api/t/salao-b/services');
    assert.ok(listA.json.some((s) => s.name === 'Lash Volume Brasileiro'));
    assert.ok(!listA.json.some((s) => s.name === 'Corte Masculino Degradê'));
    assert.ok(listB.json.some((s) => s.name === 'Corte Masculino Degradê'));
    assert.ok(!listB.json.some((s) => s.name === 'Lash Volume Brasileiro'));
    pass('Catálogo e imagens totalmente isolados entre tenants');

    // Staff, Blocks & Client Packages isolation
    const staffA = await req('/api/t/salao-a/staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ name: 'Juliana Lash', role: 'Lash Designer' })
    });
    assert.strictEqual(staffA.status, 201);
    const staffListB = await req('/api/t/salao-b/staff');
    assert.ok(!staffListB.json.some((s) => s.name === 'Juliana Lash'));

    const blkA = await req('/api/t/salao-a/blocks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ date: '2027-03-10', startTime: '00:00', endTime: '23:59', reason: 'Feriado Alpha' })
    });
    assert.strictEqual(blkA.status, 201);
    const slotsA = await req('/api/t/salao-a/slots?date=2027-03-10&duration=60');
    const slotsB = await req('/api/t/salao-b/slots?date=2027-03-10&duration=60');
    assert.strictEqual(slotsA.json.length, 0);
    assert.ok(slotsB.json.length > 0);

    const pkgA = await req('/api/t/salao-a/client-packages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ clientName: 'Carla', clientPhone: '11988881111', packageName: 'Pacote Cílios' })
    });
    assert.strictEqual(pkgA.status, 201);
    const pkgListB = await req('/api/t/salao-b/client-packages', {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.strictEqual(pkgListB.json.length, 0);
    pass('Equipe, bloqueios, slots e pacotes de clientes isolados');

    console.log('=== 3. Isolamento de Sessão Admin (Cross-Tenant Token Rejection) ===');
    for (const [method, endpoint] of [
      ['GET', '/api/t/salao-b/appointments'],
      ['POST', '/api/t/salao-b/services'],
      ['POST', '/api/t/salao-b/settings'],
      ['GET', '/api/t/salao-b/whatsapp/queue']
    ]) {
      const r = await req(endpoint, {
        method,
        headers: { Authorization: `Bearer ${tokenA}` },
        body: method === 'POST' ? JSON.stringify({}) : undefined
      });
      assert.strictEqual(r.status, 401, `Esperado 401 em ${method} ${endpoint}, recebido ${r.status}`);
    }
    pass('Token Admin de salao-a rejeitado com 401 em todas as rotas de salao-b');

    console.log('=== 4. Suspensão & Reativação via Super-Admin ===');
    const suspB = await req(`/api/superadmin/tenants/${tenantB.id}/status`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({ status: 'suspended' })
    });
    assert.strictEqual(suspB.status, 200);

    const apiBlocked = await req('/api/t/salao-b/settings');
    assert.strictEqual(apiBlocked.status, 403);
    assert.strictEqual(apiBlocked.json.code, 'TENANT_SUSPENDED');

    const webBlocked = await req('/s/salao-b');
    assert.strictEqual(webBlocked.status, 403);

    const apiStillOk = await req('/api/t/salao-a/settings');
    assert.strictEqual(apiStillOk.status, 200);

    const reactivateB = await req(`/api/superadmin/tenants/${tenantB.id}/status`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({ status: 'active' })
    });
    assert.strictEqual(reactivateB.status, 200);
    assert.strictEqual((await req('/api/t/salao-b/settings')).status, 200);
    pass('Suspensão bloqueia apenas salao-b (403 TENANT_SUSPENDED) e reativação restaura acesso');

    console.log('=== 5. Reset de PIN pelo Super-Admin ===');
    const resetB = await req(`/api/superadmin/tenants/${tenantB.id}/reset-pin`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({ newPin: '998877' })
    });
    assert.strictEqual(resetB.status, 200);

    const oldTokenTry = await req('/api/t/salao-b/appointments', {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.strictEqual(oldTokenTry.status, 401);

    const oldPinTry = await req('/api/t/salao-b/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin: '445566' })
    });
    assert.strictEqual(oldPinTry.status, 401);

    const newPinLogin = await req('/api/t/salao-b/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin: '998877' })
    });
    assert.strictEqual(newPinLogin.status, 200);
    pass('Reset de PIN revoga sessões antigas e autentica com o novo PIN');

    console.log('=== 6. Agendamento + Webhook PIX Isolado + Fila WhatsApp + Automação Universal ===');
    const mpWebhookSecret = 'mp_webhook_secret_salao_a_xyz';
    const saveMpSettings = await req('/api/t/salao-a/settings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        pixRequired: true,
        pixMode: 'automatic',
        pixType: 'fixed',
        pixAmount: 40,
        requireManualApproval: false,
        mercadopagoToken: 'APP_USR-1234567890-fake-token-for-test',
        mercadopagoWebhookSecret: mpWebhookSecret
      })
    });
    assert.strictEqual(saveMpSettings.status, 200);

    // Mock global.fetch ONLY for api.mercadopago.com calls
    global.fetch = async (url, opts) => {
      const sUrl = String(url);
      if (sUrl === 'https://api.mercadopago.com/v1/payments') {
        return new Response(
          JSON.stringify({
            id: 987654321,
            point_of_interaction: {
              transaction_data: {
                qr_code: '000201010212MOCK_MP_PIX_QR',
                qr_code_base64: 'iVBORw0KGgo=',
                ticket_url: 'https://mp.test/ticket'
              }
            }
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (sUrl === 'https://api.mercadopago.com/v1/payments/987654321') {
        const bodyData = JSON.parse(JSON.stringify({
          id: 987654321,
          status: 'approved',
          external_reference: global.__MP_TEST_EXT_REF__
        }));
        return new Response(JSON.stringify(bodyData), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return originalFetch(url, opts);
    };

    const aptPix = await req('/api/t/salao-a/appointments', {
      method: 'POST',
      body: JSON.stringify({
        clientName: 'Fernanda PIX',
        clientPhone: '11966665555',
        serviceId: svcA.json.id,
        date: '2027-03-11',
        time: '10:00',
        chosenPaymentMode: 'deposit'
      })
    });
    assert.strictEqual(aptPix.status, 201);
    assert.strictEqual(aptPix.json.status, 'pending_pix');
    assert.strictEqual(aptPix.json.pixDepositAmount, 40);
    assert.ok(aptPix.json.accessToken);

    // Sem accessToken retorna 401; com accessToken retorna 200
    assert.strictEqual((await req(`/api/t/salao-a/appointments/${aptPix.json.id}`)).status, 401);
    assert.strictEqual(
      (
        await req(`/api/t/salao-a/appointments/${aptPix.json.id}`, {
          headers: { 'x-appointment-token': aptPix.json.accessToken }
        })
      ).status,
      200
    );

    // Assinatura invalida -> 401
    const badSig = await req(`/api/webhook/mercadopago?tenant=${tenantA.id}`, {
      method: 'POST',
      headers: { 'x-signature': 'ts=1700000000,v1=' + '0'.repeat(64) },
      body: JSON.stringify({ data: { id: '987654321' } })
    });
    assert.strictEqual(badSig.status, 401);

    // Assinatura valida com external_reference de OUTRO tenant -> nao da baixa
    const tsNow = Math.floor(Date.now() / 1000);
    const reqId = 'req-test-1';
    const manifest = `id:987654321;request-id:${reqId};ts:${tsNow};`;
    const validSig = crypto.createHmac('sha256', mpWebhookSecret).update(manifest).digest('hex');

    global.__MP_TEST_EXT_REF__ = `${tenantB.id}:${aptPix.json.id}`;
    const crossWh = await req(`/api/webhook/mercadopago?tenant=${tenantA.id}`, {
      method: 'POST',
      headers: { 'x-signature': `ts=${tsNow},v1=${validSig}`, 'x-request-id': reqId },
      body: JSON.stringify({ data: { id: '987654321' } })
    });
    assert.strictEqual(crossWh.status, 200);
    const stillPending = await req(`/api/t/salao-a/appointments/${aptPix.json.id}`, {
      headers: { 'x-appointment-token': aptPix.json.accessToken }
    });
    assert.strictEqual(stillPending.json.status, 'pending_pix');

    // Assinatura valida com external_reference correto -> baixa atomica + WhatsApp
    global.__MP_TEST_EXT_REF__ = `${tenantA.id}:${aptPix.json.id}`;
    const okWh = await req(`/api/webhook/mercadopago?tenant=${tenantA.id}`, {
      method: 'POST',
      headers: { 'x-signature': `ts=${tsNow},v1=${validSig}`, 'x-request-id': reqId },
      body: JSON.stringify({ data: { id: '987654321' } })
    });
    assert.strictEqual(okWh.status, 200);

    const paidApt = await req(`/api/t/salao-a/appointments/${aptPix.json.id}`, {
      headers: { 'x-appointment-token': aptPix.json.accessToken }
    });
    assert.strictEqual(paidApt.json.status, 'confirmed');
    assert.strictEqual(paidApt.json.pixStatus, 'paid');

    const pixCodeMsg = testStore.whatsappQueue.find(
      (q) => q.tenant_id === tenantA.id && q.appointment_id === aptPix.json.id && q.message_type === 'pix_code'
    );
    assert.strictEqual(pixCodeMsg.status, 'cancelled');
    const paidMsg = testStore.whatsappQueue.find(
      (q) => q.tenant_id === tenantA.id && q.appointment_id === aptPix.json.id && q.message_type === 'paid'
    );
    assert.ok(paidMsg && paidMsg.instance_name === 'salao-a');
    pass('Agendamento PIX + Webhook HMAC isolado + fila WhatsApp validados');

    // Automacao universal de retorno (nao-unhas, maintenance_interval_days = 20)
    const { dateKeyInSaoPaulo } = require('../src/utils');
    const twentyDaysAgo = dateKeyInSaoPaulo(Date.now() - 20 * 24 * 60 * 60 * 1000);
    testStore.appointments.get(tenantA.id).push({
      tenant_id: tenantA.id,
      id: 'AG-MAINT-TEST',
      client_name: 'Beatriz Retorno',
      client_phone: '11955554444',
      service_id: svcA.json.id,
      service_name: 'Lash Volume Brasileiro',
      service_price: 180,
      staff_id: null,
      staff_name: 'Juliana Lash',
      addons: [],
      total_price: 180,
      date: twentyDaysAgo,
      time: '14:00',
      duration: 120,
      status: 'completed',
      pix_deposit_amount: 0,
      pix_status: 'waived',
      pix_payment_data: {},
      reminder_sent: false,
      maintenance_sent: false,
      followup_sent: true,
      created_at: new Date(Date.now() - 21 * 24 * 60 * 60 * 1000).toISOString()
    });

    const cronRes = await req('/api/cron/whatsapp-automations?force=1', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.strictEqual(cronRes.status, 200);
    assert.strictEqual(cronRes.json.ok, true);
    assert.ok(cronRes.json.maintenancesSent >= 1);
    const maintMsg = testStore.whatsappQueue.find(
      (q) => q.tenant_id === tenantA.id && q.appointment_id === 'AG-MAINT-TEST' && q.message_type === 'maintenance'
    );
    assert.ok(maintMsg && maintMsg.instance_name === 'salao-a');
    pass('Automação universal de retorno (maintenance_interval_days > 0) disparada em batch');

    console.log('=== 7. Queue-Worker Multi-Instância (Round-Robin) ===');
    const tmpJournalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-worker-test-'));
    const sentDispatches = [];
    const mockQueue = [
      { id: 'q1', tenant_id: tenantA.id, instance_name: 'salao-a', recipient_phone: '5511999991111', message_text: 'Oi A1', message_type: 'created', attempts: 1, max_attempts: 5 },
      { id: 'q2', tenant_id: tenantA.id, instance_name: 'salao-a', recipient_phone: '5511999991111', message_text: 'Oi A2', message_type: 'created', attempts: 1, max_attempts: 5 },
      { id: 'q3', tenant_id: tenantB.id, instance_name: 'salao-b', recipient_phone: '5511999992222', message_text: 'Oi B1', message_type: 'created', attempts: 1, max_attempts: 5 }
    ];

    const mockSupabase = {
      from(table) {
        return {
          select() { return this; },
          in() { return this; },
          not() {
            return Promise.resolve({
              data: [
                { id: tenantA.id, slug: 'salao-a', name: 'Salão A', status: 'active', evolution_instance: 'salao-a', whatsapp_dispatch_enabled: true },
                { id: tenantB.id, slug: 'salao-b', name: 'Salão B', status: 'active', evolution_instance: 'salao-b', whatsapp_dispatch_enabled: true }
              ],
              error: null
            });
          },
          eq() { return this; },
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
          const items = mockQueue
            .filter((m) => m.instance_name === params.p_instance_name && !m._claimed)
            .slice(0, params.p_batch_size);
          items.forEach((i) => { i._claimed = true; });
          return Promise.resolve({ data: items, error: null });
        }
        return Promise.resolve({ data: [], error: null });
      }
    };

    const mockEvo = {
      fetchVersion: async () => '2.2.0',
      checkConnectionState: async () => ({ reachable: true, exists: true, state: 'open', connected: true }),
      sendText: async (inst, phone, text) => {
        sentDispatches.push({ inst, phone, text });
        return { phone, messageId: `msg_${sentDispatches.length}` };
      },
      getQrCode: async (inst) => ({ instance: inst, state: 'connecting', base64: 'data:image/png;base64,ABC' })
    };

    const workerCfg = buildConfig({
      supabaseUrl: 'https://mock.supabase.co',
      supabaseKey: 'sb_secret_mock',
      evolutionUrl: 'http://localhost:8080',
      evolutionApiKey: 'mock_key',
      queueDispatchEnabled: true,
      batchSizePerInstance: 1,
      messageDelayMs: 200,
      journalDir: tmpJournalDir
    });
    const runtime = createMultiTenantWorkerRuntime({ supabase: mockSupabase, evo: mockEvo, cfg: workerCfg });
    await runtime.syncActiveTenants();
    const rr1 = await runtime.processQueueRoundRobin();
    assert.strictEqual(rr1.processed, 2); // 1 from salao-a + 1 from salao-b (fair Round-Robin!)
    assert.strictEqual(sentDispatches[0].inst, 'salao-a');
    assert.strictEqual(sentDispatches[1].inst, 'salao-b');

    const qrCmd = await runtime.executeWorkerCommand(
      { id: tenantB.id, evolution_instance: 'salao-b', whatsapp_dispatch_enabled: true },
      { command: 'get_qrcode', payload: {} }
    );
    assert.strictEqual(qrCmd.instance, 'salao-b');
    fs.rmSync(tmpJournalDir, { recursive: true, force: true });
    pass('Worker multi-instância processa Round-Robin justo e comandos isolados por instância');

    console.log(`\nALL ${passed} ISOLATION & REGRESSION TESTS PASSED!`);
  } finally {
    global.fetch = originalFetch;
    server.close();
  }
}

main().catch((err) => {
  console.error('\n[TEST FAILURE]:', err);
  process.exit(1);
});
