const express = require('express');
const { requireCronOrSuperAdminAuth } = require('../auth');
const { handleMercadoPagoWebhook } = require('../mercadopago');
const whatsappModule = require('../whatsapp');

const router = express.Router();

router.get('/webhook/mercadopago', (req, res) => {
  res.status(200).send('Mercado Pago Webhook Endpoint Active');
});

router.post('/webhook/mercadopago', async (req, res) => {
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
