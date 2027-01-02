// Meta Cloud API account management (Phase 3).
// Reads live account/phone/template state from the Meta Graph API and caches
// it in CloudAccount / CloudTemplate collections. Fails cleanly with a clear
// configuration message when credentials are absent — never fakes status.
const whatsappCloudService = require('../services/whatsappCloudService');
const CloudAccount = require('../models/CloudAccount');
const CloudTemplate = require('../models/CloudTemplate');

function authError(res, err) {
  const msg = (err && err.message) || 'Meta Cloud API call failed';
  if (/token|401|unauthorized|ENOTFOUND|ECONNREFUSED|fetch failed/i.test(msg)) {
    return res.status(503).json({ success: false, code: 'CLOUD_API_UNAVAILABLE', message: 'Meta Cloud API is not configured or unreachable. Set WHATSAPP_CLOUD_ACCESS_TOKEN and WHATSAPP_CLOUD_PHONE_NUMBER_ID.' });
  }
  return res.status(502).json({ success: false, message: msg });
}

exports.syncAccount = async (req, res) => {
  try {
    if (!whatsappCloudService.isConfigured()) {
      return res.status(503).json({ success: false, code: 'CLOUD_API_UNAVAILABLE', message: 'Meta Cloud API credentials are not configured.' });
    }
    const phoneNumber = await whatsappCloudService.getPhoneNumber(req.tenant._id);
    const fmt = (n) => (n === undefined || n === null) ? undefined : n;
    let account = await CloudAccount.findOne({ tenantId: req.tenant._id });
    if (!account) {
      account = await CloudAccount.create({ tenantId: req.tenant._id, phoneNumberId: phoneNumber.id || String(req.tenant._id) });
    }
    account.displayPhoneNumber = fmt(phoneNumber.display_phone_number);
    account.businessName = fmt(phoneNumber.name);
    account.status = fmt(phoneNumber.status) || 'ACTIVE';
    account.qualityRating = fmt(phoneNumber.quality_rating) || 'UNKNOWN';
    account.accountType = 'CLOUD';
    account.lastSyncedAt = new Date();
    account.lastError = '';
    await account.save();
    res.json({ success: true, account });
  } catch (err) {
    authError(res, err);
  }
};

exports.getAccount = async (req, res) => {
  try {
    const account = await CloudAccount.findOne({ tenantId: req.tenant._id }).lean();
    if (!account) return res.json({ success: true, account: null, message: 'Not synced yet — run a sync to fetch live Meta account state.' });
    res.json({ success: true, account });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.syncTemplates = async (req, res) => {
  try {
    if (!whatsappCloudService.isConfigured()) {
      return res.status(503).json({ success: false, code: 'CLOUD_API_UNAVAILABLE', message: 'Meta Cloud API credentials are not configured.' });
    }
    const templates = await whatsappCloudService.getTemplates(req.tenant._id);
    const normalized = (templates || []).map((t) => ({
      templateName: t.name || 'unknown',
      category: t.category || '',
      language: (t.languages && t.languages[0]) || 'en_US',
      status: t.status || 'UNKNOWN',
      qualityRating: t.quality_rating || t.qualityRating || 'UNKNOWN',
      variables: (t.components || []).flatMap((c) => (c.type === 'BODY' ? (c.sub_type === 'TEXT' ? [c.text] : []) : [])),
      headerType: (t.components || []).find((c) => c.type === 'HEADER')?.sub_type || null,
      footerType: (t.components || []).find((c) => c.type === 'FOOTER')?.sub_type || null,
      sampleSentTo: t.sample_sent_to || 0,
      rawTemplate: t
    }));
    let updated = 0, created = 0;
    for (const t of normalized) {
      const existing = await CloudTemplate.findOne({ tenantId: req.tenant._id, templateName: t.templateName, language: t.language });
      if (existing) { Object.assign(existing, t, { lastSyncedAt: new Date() }); await existing.save(); updated++; }
      else { await CloudTemplate.create({ tenantId: req.tenant._id, ...t }); created++; }
    }
    res.json({ success: true, synced: normalized.length, created, updated, templates: normalized });
  } catch (err) {
    authError(res, err);
  }
};

exports.getTemplates = async (req, res) => {
  try {
    const templates = await CloudTemplate.find({ tenantId: req.tenant._id }).sort({ templateName: 1 }).lean();
    res.json({ success: true, templates });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.getErrorMonitoring = async (req, res) => {
  try {
    const accounts = await CloudAccount.find({ tenantId: req.tenant._id }).lean();
    const recentErrors = accounts.flatMap((a) => (a.apiErrors || []).map((e) => ({ ...e, source: a.phoneNumberId })));
    res.json({
      success: true,
      monitored: accounts.map((a) => ({ phoneNumberId: a.phoneNumberId, status: a.status, qualityRating: a.qualityRating, lastSyncedAt: a.lastSyncedAt, lastError: a.lastError })),
      recentErrors: recentErrors.slice(-50).reverse()
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};
