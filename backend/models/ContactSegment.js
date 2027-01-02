// Saved contact segments: a named, validated filter bundle reused when
// selecting recipients (campaigns, bulk sends, exports). Filters use the
// same shape as the Contacts list filters: groupId, tag, status, source,
// country, search, from/to.
const mongoose = require('mongoose');

const contactSegmentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
  name: { type: String, required: true, trim: true },
  filters: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  // Cached count from the last resolve/preview — informational only.
  contactCount: { type: Number, default: 0 },
  description: { type: String, default: '', trim: true },
  lastUsedAt: { type: Date, default: null }
}, { timestamps: true });

contactSegmentSchema.index({ userId: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('ContactSegment', contactSegmentSchema);
