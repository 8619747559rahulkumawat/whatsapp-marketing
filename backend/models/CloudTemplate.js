const mongoose = require('mongoose');

// Meta Cloud API message template registry per tenant, synced from Meta.
// Templates are created/approved in the Meta App; this model stores the
// live sync state so the UI can show approval status and quality signals.
const cloudTemplateSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  templateName: { type: String, required: true },
  category: { type: String },
  language: { type: String, default: 'en_US' },
  status: { type: String, default: 'UNKNOWN' }, // APPROVED / PENDING / REJECTED / PAUSED
  qualityRating: { type: String, default: 'UNKNOWN' }, // GREEN / YELLOW / RED
  variables: [String],
  headerType: { type: String },
  footerType: { type: String },
  sampleSentTo: { type: Number, default: 0 },
  lastSyncedAt: { type: Date },
  rawTemplate: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });

cloudTemplateSchema.index({ tenantId: 1, templateName: 1, language: 1 });

module.exports = mongoose.model('CloudTemplate', cloudTemplateSchema);
