const mongoose = require('mongoose');

// Short-lived email verification codes (registration OTP). Only the hash
// of the code is stored — never the plain code. Documents self-delete via
// the TTL index on expiresAt once the 10-minute window has passed.
const emailOtpSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, index: true },
  purpose: { type: String, default: 'register', index: true },
  codeHash: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now }
});

emailOtpSchema.index({ email: 1, purpose: 1, createdAt: -1 });
emailOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('EmailOtp', emailOtpSchema);
