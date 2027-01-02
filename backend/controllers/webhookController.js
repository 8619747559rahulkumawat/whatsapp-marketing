const Webhook = require('../models/WebhookEndpoint');
const axios = require('axios');
const { pick } = require('../utils/response');

exports.getWebhooks = async (req, res) => {
  try {
    const webhooks = await Webhook.find({ tenantId: req.tenant._id }).sort({ createdAt: -1 });
    res.json({ success: true, webhooks });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createWebhook = async (req, res) => {
  try {
    const webhook = await Webhook.create({
      ...pick(req.body, ['name', 'url', 'events', 'headers', 'isActive', 'retryConfig']), tenantId: req.tenant._id, userId: req.user._id,
      secret: require('crypto').randomBytes(16).toString('hex')
    });
    res.status(201).json({ success: true, webhook });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateWebhook = async (req, res) => {
  try {
    const webhook = await Webhook.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenant._id },
      { ...pick(req.body, ['name', 'url', 'events', 'headers', 'isActive', 'retryConfig']), updatedAt: new Date() }, { new: true }
    );
    if (!webhook) return res.status(404).json({ success: false, message: 'Webhook not found' });
    res.json({ success: true, webhook });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteWebhook = async (req, res) => {
  try {
    const webhook = await Webhook.findOneAndDelete({ _id: req.params.id, tenantId: req.tenant._id });
    if (!webhook) return res.status(404).json({ success: false, message: 'Webhook not found' });
    res.json({ success: true, message: 'Webhook deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.testWebhook = async (req, res) => {
  try {
    const webhook = await Webhook.findOne({ _id: req.params.id, tenantId: req.tenant._id });
    if (!webhook) return res.status(404).json({ success: false, message: 'Webhook not found' });
    await axios.post(webhook.url, {
      event: 'test',
      timestamp: new Date().toISOString(),
      data: { message: 'This is a test webhook from RSendix CRM' }
    }, {
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Secret': webhook.secret || ''
      },
      timeout: 10000
    });
    res.json({ success: true, message: 'Webhook test sent successfully' });
  } catch (err) {
    res.status(500).json({ success: false, message: `Webhook test failed: ${err.message}` });
  }
};

async function triggerWebhooks(tenantId, event, data) {
  try {
    const webhooks = await Webhook.find({ tenantId, events: event, isActive: true });
    for (const webhook of webhooks) {
      try {
        const response = await axios.post(webhook.url, { event, timestamp: new Date().toISOString(), data }, {
          headers: { 'Content-Type': 'application/json', 'X-Webhook-Secret': webhook.secret || '' },
          timeout: 10000
        });
        await Webhook.findByIdAndUpdate(webhook._id, { lastTriggered: new Date() });
        await WebhookEvent.create({
          tenantId, event, direction: 'outbound', target: webhook.url,
          status: 'success', responseCode: response.status,
          payload: { event, timestamp: new Date().toISOString() }
        }).catch(() => {});
      } catch (err) {
        await Webhook.findByIdAndUpdate(webhook._id, { $inc: { failureCount: 1 } });
        await WebhookEvent.create({
          tenantId, event, direction: 'outbound', target: webhook.url,
          status: 'failed', responseCode: err.response?.status || 0, error: err.message
        }).catch(() => {});
      }
    }
  } catch {}
}

exports.triggerWebhooks = triggerWebhooks;
