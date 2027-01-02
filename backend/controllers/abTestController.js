// A/B campaign testing (Phase 3). Splits contacts across message variants,
// sends via the real Cloud batch path when configured, and computes winner
// metrics from real Message records.
const ABTest = require('../models/ABTest');
const Campaign = require('../models/Campaign');
const Contact = require('../models/Contact');
const Message = require('../models/Message');
const whatsappCloudService = require('../services/whatsappCloudService');
const { deductCredits, refundCredits } = require('../utils/credits');

exports.createTest = async (req, res) => {
  try {
    const { name, baseCampaignId, variants, variantSize } = req.body;
    if (!name || !baseCampaignId || !Array.isArray(variants) || variants.length < 2) {
      return res.status(400).json({ success: false, message: 'name, baseCampaignId and at least 2 variants are required' });
    }
    const campaign = await Campaign.findOne({ _id: baseCampaignId, tenantId: req.tenant._id });
    if (!campaign) return res.status(404).json({ success: false, message: 'Base campaign not found' });

    const size = Math.min(Number(variantSize) || 50, 250);
    const contacts = await Contact.find({ tenantId: req.tenant._id }).limit(size * variants.length).lean();
    if (contacts.length < variants.length) {
      return res.status(400).json({ success: false, message: 'Need at least one contact per variant to run a test' });
    }

    const labels = variants.map((_, i) => String.fromCharCode(65 + i));
    const split = variants.map(() => []);
    contacts.forEach((c, i) => { split[i % variants.length].push({ name: c.name, phone: c.phone }); });

    const test = await ABTest.create({
      tenantId: req.tenant._id,
      name,
      baseCampaignId: campaign._id,
      status: 'draft',
      variants: variants.map((v, i) => ({
        label: labels[i],
        message: v.message || campaign.message,
        headerType: v.headerType,
        footerType: v.footerType,
        contacts: split[i].map((c) => c.phone)
      }))
    });
    res.status(201).json({ success: true, test });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.listTests = async (req, res) => {
  try {
    const tests = await ABTest.find({ tenantId: req.tenant._id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, tests });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.getTest = async (req, res) => {
  try {
    const test = await ABTest.findOne({ _id: req.params.id, tenantId: req.tenant._id }).lean();
    if (!test) return res.status(404).json({ success: false, message: 'Test not found' });
    res.json({ success: true, test });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.startTest = async (req, res) => {
  try {
    const test = await ABTest.findOne({ _id: req.params.id, tenantId: req.tenant._id });
    if (!test) return res.status(404).json({ success: false, message: 'Test not found' });
    if (test.status !== 'draft') return res.status(400).json({ success: false, message: `Test is ${test.status}, cannot start` });
    if (!whatsappCloudService.isConfigured()) {
      return res.status(503).json({ success: false, code: 'CLOUD_API_UNAVAILABLE', message: 'Meta Cloud API credentials are not configured — cannot send variants.' });
    }

    // Charge upfront for the whole test; refund any variant that fails.
    const perVariant = test.variants.reduce((s, v) => s + (v.contacts ? v.contacts.length : 0), 0);
    const charge = await deductCredits(req.user._id, perVariant, `A/B test "${test.name}"`);
    if (!charge.ok) return res.status(402).json({ success: false, message: charge.reason || 'Insufficient credits' });

    test.status = 'running';
    test.startedAt = new Date();
    await test.save();

    test.jobIds = [];
    for (const variant of test.variants) {
      if (!variant.contacts.length) continue;
      try {
        const job = whatsappCloudService.startTemplateBatch({
          user: req.user,
          tenantId: req.tenant._id,
          contacts: variant.contacts,
          templateName: 'test_message',
          components: [{ type: 'BODY', text: variant.message }]
        });
        test.jobIds.push(job.id);
        variant.sentCount = job.total;
      } catch (err) {
        await refundCredits(req.user._id, variant.contacts.length, `A/B test variant ${variant.label} failed`);
        variant.failedCount = variant.contacts.length;
        variant.sentCount = 0;
      }
    }
    await test.save();
    res.json({ success: true, test });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.finishTest = async (req, res) => {
  try {
    const test = await ABTest.findOne({ _id: req.params.id, tenantId: req.tenant._id });
    if (!test) return res.status(404).json({ success: false, message: 'Test not found' });

    // Recompute every variant metric from real Message records.
    for (const variant of test.variants) {
      const agg = await Message.aggregate([
        { $match: { tenantId: req.tenant._id, to: { $in: variant.contacts || [] } } },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]);
      const by = {}; for (const a of agg) by[a._id] = a.count;
      variant.sentCount = by.sent + by.queued + by.delivered + by.read + by.failed || 0;
      variant.deliveredCount = by.delivered + by.read || 0;
      variant.readCount = by.read || 0;
      variant.failedCount = by.failed || 0;
      variant.costCredits = variant.sentCount;
    }

    // Winner by the configured metric; ties keep the first variant.
    const metric = test.winnerMetric || 'delivered';
    const ranked = [...test.variants].sort((a, b) => (b[metric + 'Count'] || 0) - (a[metric + 'Count'] || 0));
    test.winnerLabel = ranked[0] && ranked[0][metric + 'Count'] > 0 ? ranked[0].label : null;
    test.status = 'completed';
    test.completedAt = new Date();
    await test.save();
    res.json({ success: true, test, ranking: ranked.map((v) => ({ label: v.label, [metric]: v[metric + 'Count'] || 0 })) });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.deleteTest = async (req, res) => {
  try {
    const test = await ABTest.findOneAndDelete({ _id: req.params.id, tenantId: req.tenant._id });
    if (!test) return res.status(404).json({ success: false, message: 'Test not found' });
    res.json({ success: true, message: 'A/B test deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};
