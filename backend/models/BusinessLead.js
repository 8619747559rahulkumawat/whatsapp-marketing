const mongoose = require('mongoose');

// PRIVATE Business Growth Engine lead (Phase 6 — platform owner's own
// business development pipeline; website/design/marketing services).
// Access is enforced server-side in routes/businessGrowth.js: only
// super_admin, or an admin explicitly granted growthEngineAccess, may
// list/read/export these records. Normal customers never see this data.
// Contact fields store ONLY what a permitted source returned — never
// fabricated information.
const businessLeadSchema = new mongoose.Schema({
  businessName: { type: String, required: true, trim: true },
  category: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  phoneLast10: { type: String, default: '', index: true },
  email: { type: String, default: '', trim: true, lowercase: true },
  website: { type: String, default: '', trim: true },
  city: { type: String, default: '', trim: true },
  state: { type: String, default: '', trim: true },
  country: { type: String, default: 'India', trim: true },
  address: { type: String, default: '', trim: true },
  sourceUrl: { type: String, default: '', trim: true },
  source: { type: String, enum: ['manual', 'google_places', 'import'], default: 'manual' },
  placeId: { type: String, default: '' },
  rating: { type: Number, default: null },
  userRatingCount: { type: Number, default: null },
  opportunityFlags: [{ type: String }],
  servicesSuggested: [{ type: String }],
  score: { type: Number, default: 0 },
  scoreBand: { type: String, enum: ['high', 'medium', 'low'], default: 'low' },
  scoreReasons: [{ type: String }],
  status: { type: String, enum: ['new', 'contacted', 'interested', 'converted', 'lost'], default: 'new' },
  verificationStatus: { type: String, enum: ['verified', 'unverified', 'unavailable'], default: 'unverified' },
  notes: { type: String, default: '' },
  followUpDate: { type: Date, default: null },
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  assignedName: { type: String, default: '', trim: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', default: null },
  discoveryDate: { type: Date, default: Date.now },
  lastVerifiedAt: { type: Date, default: null }
}, { timestamps: true });

businessLeadSchema.index({ createdBy: 1, score: -1 });
businessLeadSchema.index({ createdBy: 1, status: 1 });
businessLeadSchema.index(
  { placeId: 1 },
  { unique: true, partialFilterExpression: { placeId: { $type: 'string', $ne: '' } } }
);

module.exports = mongoose.model('BusinessLead', businessLeadSchema);
