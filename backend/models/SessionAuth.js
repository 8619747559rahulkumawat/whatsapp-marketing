const mongoose = require('mongoose');

const sessionAuthSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true },
  creds: { type: mongoose.Schema.Types.Mixed, default: null },
  keys: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} },
  updatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

sessionAuthSchema.index({ sessionId: 1 }, { unique: true });

module.exports = mongoose.model('SessionAuth', sessionAuthSchema);
