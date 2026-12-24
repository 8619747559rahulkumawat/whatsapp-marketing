const User = require('../models/User');
const Transaction = require('../models/Transaction');

/**
 * Atomic credit helpers.
 *
 * - deductCredits: atomically checks balance and deducts in one update,
 *   so concurrent sends cannot overspend. Returns the updated user or
 *   null when balance is insufficient.
 * - refundCredits: returns credits (e.g. for failed/skipped sends).
 * - Admin / super_admin are exempt (they manage the platform and are
 *   seeded with a large balance); every other role is charged.
 */

const isExempt = (user) => user && (user.role === 'admin' || user.role === 'super_admin');

async function deductCredits(userId, count, description) {
  const amount = Math.max(0, parseInt(count, 10) || 0);
  if (amount === 0) return { ok: true, balance: null, deducted: 0 };

  const user = await User.findById(userId).select('credits role tenantId');
  if (!user) return { ok: false, reason: 'User not found' };
  if (isExempt(user)) return { ok: true, balance: user.credits, deducted: 0, exempt: true };

  const updated = await User.findOneAndUpdate(
    { _id: userId, credits: { $gte: amount } },
    { $inc: { credits: -amount, totalCreditsUsed: amount } },
    { new: true }
  );
  if (!updated) {
    return { ok: false, reason: 'Insufficient credits', balance: user.credits };
  }

  await Transaction.create({
    userId: updated._id,
    tenantId: updated.tenantId,
    type: 'debit',
    amount,
    balanceBefore: updated.credits + amount,
    balanceAfter: updated.credits,
    description: description || `Sent ${amount} message(s)`,
    status: 'completed'
  }).catch((err) => console.error('[Credits] Transaction log failed:', err.message));

  return { ok: true, balance: updated.credits, deducted: amount };
}

async function refundCredits(userId, count, description) {
  const amount = Math.max(0, parseInt(count, 10) || 0);
  if (amount === 0) return { ok: true };
  const user = await User.findById(userId).select('credits role tenantId');
  if (!user || isExempt(user)) return { ok: true };

  const updated = await User.findByIdAndUpdate(
    userId,
    { $inc: { credits: amount, totalCreditsUsed: -amount } },
    { new: true }
  );
  await Transaction.create({
    userId: updated._id,
    tenantId: updated.tenantId,
    type: 'credit',
    amount,
    balanceBefore: updated.credits - amount,
    balanceAfter: updated.credits,
    description: description || `Refund of ${amount} credit(s)`,
    status: 'completed'
  }).catch((err) => console.error('[Credits] Transaction log failed:', err.message));
  return { ok: true, balance: updated.credits };
}

async function checkBalance(userId, needed) {
  const user = await User.findById(userId).select('credits role');
  if (!user) return { ok: false, reason: 'User not found' };
  if (isExempt(user)) return { ok: true, balance: user.credits, exempt: true };
  if ((user.credits || 0) < needed) {
    return { ok: false, reason: 'Insufficient credits', balance: user.credits, needed };
  }
  return { ok: true, balance: user.credits };
}

module.exports = { deductCredits, refundCredits, checkBalance, isExempt };
