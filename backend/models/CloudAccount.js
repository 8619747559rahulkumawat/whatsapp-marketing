const mongoose = require('mongoose');

// Meta Cloud API account + phone-number registry per tenant.
// Stores only non-secret identifiers and statuses — the access token itself
// lives in environment variables and is never persisted.
const cloudAccountSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  phoneNumberId: { type: String, required: true },
  displayPhoneNumber: { type: String },
  businessName: { type: String },
  // Synced from Meta: ACTIVE / PAUSED / BANNED / SEARCHING / FAILED
  status: { type: String, default: 'UNKNOWN' },
  qualityRating: { type: String, default: 'UNKNOWN' }, // GREEN / YELLOW / RED
  accountType: { type: String, default: 'CLOUD' },
  lastSyncedAt: { type: Date },
  lastError: { type: String, default: '' },
  apiErrors: [{
    errorCode: String,
    errorMessage: String,
    occurredAt: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

cloudAccountSchema.index({ tenantId: 1, phoneNumberId: 1 }, { unique: true });

module.exports = mongoose.model('CloudAccount', cloudAccountSchema);
