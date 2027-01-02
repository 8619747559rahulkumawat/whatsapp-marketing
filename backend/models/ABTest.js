const mongoose = require('mongoose');

// A/B campaign test: two variants of the same campaign are sent to equal
// contact groups; results are compared on real delivery/read records.
const abTestSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true },
  status: { type: String, enum: ['draft', 'running', 'completed', 'cancelled'], default: 'draft' },
  baseCampaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
  variants: [{
    label: { type: String, required: true }, // 'A' | 'B' | ...
    message: { type: String, required: true },
    headerType: { type: String },
    footerType: { type: String },
    contacts: [{ type: String }], // phones assigned to this variant
    sentCount: { type: Number, default: 0 },
    deliveredCount: { type: Number, default: 0 },
    readCount: { type: Number, default: 0 },
    replyCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    costCredits: { type: Number, default: 0 }
  }],
  winnerLabel: { type: String },
  winnerMetric: { type: String, default: 'delivered' }, // delivered | read | reply
  startedAt: { type: Date },
  completedAt: { type: Date }
}, { timestamps: true });

abTestSchema.index({ tenantId: 1, status: 1 });

module.exports = mongoose.model('ABTest', abTestSchema);
