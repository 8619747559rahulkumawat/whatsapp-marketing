// Per-user frequency capping configuration. One document per user; the
// send paths (single, bulk, Cloud batch) read it before any message leaves.
const mongoose = require('mongoose');

const frequencyCapSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  enabled: { type: Boolean, default: false },
  // Max messages to a SINGLE contact inside the rolling window.
  perContactDaily: { type: Number, default: 3 },
  perContactWeekly: { type: Number, default: 15 },
  // 0 = unlimited for that window.
  updatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('FrequencyCap', frequencyCapSchema);
