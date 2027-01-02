// Webhook event history: every inbound status callback (Meta Cloud API)
// and every outbound webhook delivery attempt, with response codes. This is
// the audit trail for the status pipeline and for user-configured webhooks.
const mongoose = require('mongoose');

const webhookEventSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', default: null },
  direction: { type: String, enum: ['inbound', 'outbound'], required: true },
  provider: { type: String, default: 'generic' },
  event: { type: String, required: true },
  target: { type: String, default: '' },
  status: { type: String, enum: ['success', 'failed', 'skipped'], default: 'success' },
  responseCode: { type: Number, default: 0 },
  attempts: { type: Number, default: 1 },
  // Truncated payload for audit; full bodies are not stored.
  payload: { type: mongoose.Schema.Types.Mixed, default: null },
  error: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
}, { timestamps: true });

webhookEventSchema.index({ tenantId: 1, direction: 1, createdAt: -1 });
webhookEventSchema.index({ createdAt: -1 });

module.exports = mongoose.model('WebhookEvent', webhookEventSchema);
