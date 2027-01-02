// Frequency cap configuration + on-demand cap checks.
const { getCapConfig, checkFrequencyCap } = require('../utils/frequencyCap');
const FrequencyCap = require('../models/FrequencyCap');
const { formatPhoneNumber } = require('../utils/helpers');

exports.getCap = async (req, res) => {
  try {
    const cap = await getCapConfig(req.user._id);
    const doc = await FrequencyCap.findOne({ userId: req.user._id }).lean();
    res.json({
      success: true,
      cap: {
        enabled: Boolean(cap.enabled),
        perContactDaily: doc?.perContactDaily ?? 3,
        perContactWeekly: doc?.perContactWeekly ?? 15
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.updateCap = async (req, res) => {
  try {
    const { enabled, perContactDaily, perContactWeekly } = req.body || {};
    const updates = { updatedAt: new Date() };
    if (enabled !== undefined) updates.enabled = Boolean(enabled);
    for (const key of ['perContactDaily', 'perContactWeekly']) {
      if (req.body[key] !== undefined) {
        const n = parseInt(req.body[key], 10);
        if (isNaN(n) || n < 0 || n > 10000) {
          return res.status(400).json({ success: false, message: `${key} must be a number between 0 and 10000` });
        }
        updates[key] = n;
      }
    }
    const cap = await FrequencyCap.findOneAndUpdate(
      { userId: req.user._id },
      { $set: { ...updates, userId: req.user._id, tenantId: req.tenant._id } },
      { new: true, upsert: true }
    );
    res.json({ success: true, cap });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

// Dry-run check for a phone: shows whether a send would be capped.
exports.checkPhone = async (req, res) => {
  try {
    const phone = formatPhoneNumber(String(req.query.phone || ''));
    if (!/^\+?\d{10,15}$/.test(phone)) {
      return res.status(400).json({ success: false, message: 'A valid phone number is required' });
    }
    const verdict = await checkFrequencyCap(req.user._id, phone);
    res.json({ success: true, phone, ...verdict });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};
