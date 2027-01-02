// Frequency capping engine.
//
// Reads the user's FrequencyCap config and counts real sent/delivered/read
// Message records for a contact inside the rolling window. Returns a verdict
// the send paths use to skip (never silently drop) a recipient.
const FrequencyCap = require('../models/FrequencyCap');
const Message = require('../models/Message');

const DAY_MS = 24 * 60 * 60 * 1000;

const getCapConfig = async (userId) => {
  const cap = await FrequencyCap.findOne({ userId }).lean();
  if (!cap || !cap.enabled) return { enabled: false };
  return {
    enabled: true,
    perContactDaily: Math.max(0, parseInt(cap.perContactDaily, 10) || 0),
    perContactWeekly: Math.max(0, parseInt(cap.perContactWeekly, 10) || 0)
  };
};

const last10Digits = (p) => String(p || '').replace(/[^0-9]/g, '').slice(-10);

// Counts prior outbound messages to the contact inside the window, matched
// on the last-10 phone digits (same rule the consent checks use).
const countRecentToContact = async (userId, phone, since) => {
  const last10 = last10Digits(phone);
  if (last10.length < 10) return 0;
  const rx = new RegExp(last10 + '$');
  return Message.countDocuments({
    userId,
    to: rx,
    status: { $in: ['sent', 'delivered', 'read'] },
    createdAt: { $gte: since }
  });
};

// Returns { allowed, reason, limit, remaining }.
const checkFrequencyCap = async (userId, phone) => {
  const config = await getCapConfig(userId);
  if (!config.enabled) return { allowed: true, reason: '', limit: 0, remaining: Infinity };

  const now = Date.now();
  const checks = [];
  if (config.perContactDaily > 0) {
    const used = await countRecentToContact(userId, phone, new Date(now - DAY_MS));
    checks.push({ window: 'daily', limit: config.perContactDaily, used });
  }
  if (config.perContactWeekly > 0) {
    const used = await countRecentToContact(userId, phone, new Date(now - 7 * DAY_MS));
    checks.push({ window: 'weekly', limit: config.perContactWeekly, used });
  }

  const blocked = checks.find((c) => c.used >= c.limit);
  if (blocked) {
    return {
      allowed: false,
      reason: `Frequency cap reached (${blocked.window}: ${blocked.used}/${blocked.limit})`,
      limit: blocked.limit,
      remaining: 0
    };
  }
  const remaining = checks.length ? Math.min(...checks.map((c) => c.limit - c.used)) : Infinity;
  return { allowed: true, reason: '', limit: checks.length ? Math.min(...checks.map((c) => c.limit)) : 0, remaining };
};

module.exports = { getCapConfig, checkFrequencyCap, countRecentToContact, DAY_MS };
