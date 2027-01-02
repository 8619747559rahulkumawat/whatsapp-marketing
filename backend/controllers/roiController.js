// Campaign ROI + financial analytics. All numbers come from real records:
// Message counts per campaign, estimated send cost from message types,
// credit ledger from Transactions, and user-entered attributed revenue for
// the ROI calculator. Nothing is invented.
const mongoose = require('mongoose');
const Campaign = require('../models/Campaign');
const Message = require('../models/Message');
const Transaction = require('../models/Transaction');

// Credits-per-message by type, mirroring utils/helpers.calculateCreditsNeeded.
const CREDITS_BY_TYPE = { text: 1, button: 1, image: 2, video: 2, document: 2, audio: 2 };

exports.getCampaignCosts = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const scope = isAdmin ? { tenantId: req.tenant._id } : { userId: req.user._id };
    const campaigns = await Campaign.find(scope).sort({ createdAt: -1 });

    const rows = [];
    for (const campaign of campaigns) {
      const [sent, delivered, failed, byType] = await Promise.all([
        Message.countDocuments({ campaignId: campaign._id, status: { $in: ['sent', 'delivered', 'read'] } }),
        Message.countDocuments({ campaignId: campaign._id, status: { $in: ['delivered', 'read'] } }),
        Message.countDocuments({ campaignId: campaign._id, status: 'failed' }),
        Message.aggregate([
          { $match: { campaignId: campaign._id, status: { $in: ['sent', 'delivered', 'read'] } } },
          { $group: { _id: '$messageType', count: { $sum: 1 } } }
        ])
      ]);
      const cost = byType.reduce((sum, t) => sum + (t.count * (CREDITS_BY_TYPE[t._id] || 1)), 0);
      rows.push({
        campaignId: campaign._id,
        name: campaign.name,
        status: campaign.status,
        messagesSent: sent,
        delivered: delivered,
        failed,
        estimatedCostCredits: cost,
        deliveryRate: sent > 0 ? ((delivered / sent) * 100).toFixed(1) : '0.0'
      });
    }
    res.json({ success: true, campaigns: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

// ROI calculator: real cost from the ledger + user-attributed revenue.
exports.calculateRoi = async (req, res) => {
  try {
    const { campaignId, revenue } = req.body || {};
    const rev = Number(revenue);
    if (!campaignId || !mongoose.Types.ObjectId.isValid(String(campaignId))) {
      return res.status(400).json({ success: false, message: 'Valid campaignId is required' });
    }
    if (isNaN(rev) || rev < 0) {
      return res.status(400).json({ success: false, message: 'Revenue must be a non-negative number' });
    }

    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const campaign = await Campaign.findOne({ _id: campaignId, ...(isAdmin ? { tenantId: req.tenant._id } : { userId: req.user._id }) });
    if (!campaign) return res.status(404).json({ success: false, message: 'Campaign not found' });

    const [sent, byType] = await Promise.all([
      Message.countDocuments({ campaignId: campaign._id, status: { $in: ['sent', 'delivered', 'read'] } }),
      Message.aggregate([
        { $match: { campaignId: campaign._id, status: { $in: ['sent', 'delivered', 'read'] } } },
        { $group: { _id: '$messageType', count: { $sum: 1 } } }
      ])
    ]);
    const cost = byType.reduce((sum, t) => sum + (t.count * (CREDITS_BY_TYPE[t._id] || 1)), 0);
    const roi = cost > 0 ? ((rev - cost) / cost) * 100 : (rev > 0 ? null : 0);
    const cpl = sent > 0 ? (cost / sent) : 0;

    res.json({
      success: true,
      result: {
        campaignId: campaign._id,
        campaignName: campaign.name,
        messagesSent: sent,
        costCredits: cost,
        revenue: rev,
        profitCredits: rev - cost,
        roiPercent: roi === null ? null : Number(roi.toFixed(2)),
        costPerMessage: Number(cpl.toFixed(4))
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

// Financial summary: real ledger totals from Transactions.
exports.getFinancialSummary = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const scope = isAdmin ? { tenantId: req.tenant._id } : { userId: req.user._id };
    const [purchased, spent, refunds, messageAgg] = await Promise.all([
      Transaction.aggregate([
        { $match: { ...scope, type: 'credit' } },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
      ]),
      Transaction.aggregate([
        { $match: { ...scope, type: 'debit' } },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
      ]),
      Transaction.aggregate([
        { $match: { ...scope, type: 'refund' } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      Message.aggregate([
        { $match: scope },
        { $group: { _id: null, sent: { $sum: { $cond: [{ $in: ['$status', ['sent', 'delivered', 'read']] }, 1, 0] } }, failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } } } }
      ])
    ]);
    const purchases = (purchased[0] || { total: 0 }).total || 0;
    const spend = (spent[0] || { total: 0 }).total || 0;
    const refunded = (refunds[0] || { total: 0 }).total || 0;
    const msg = messageAgg[0] || { sent: 0, failed: 0 };
    res.json({
      success: true,
      summary: {
        creditsPurchased: purchases,
        creditsSpent: spend,
        creditsRefunded: refunded,
        netCreditsUsed: spend - refunded,
        messagesSent: msg.sent || 0,
        messagesFailed: msg.failed || 0,
        avgCostPerMessage: msg.sent > 0 ? Number(((spend - refunded) / msg.sent).toFixed(4)) : 0
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

