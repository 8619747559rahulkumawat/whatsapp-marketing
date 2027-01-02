const mongoose = require('mongoose');
const fetch = require('node-fetch');
const BusinessLead = require('../models/BusinessLead');
const AuditLog = require('../models/AuditLog');
const aiService = require('../services/aiService');

// ---------------------------------------------------------------------------
// PHASE 6 — Private AI Business Growth Engine (platform owner's own lead
// pipeline for website/design/marketing services).
//
// ACCESS CONTROL (server-side, every route — hiding UI is NOT the boundary):
//   - super_admin: always allowed, sees all growth leads.
//   - admin: allowed ONLY when User.growthEngineAccess === true, scoped to
//     leads they created.
//   - everyone else: 403.
// Discovery uses ONLY authorized APIs (Google Places API (New)) — no scraping
// behind logins/CAPTCHAs. Stored contact info is exactly what the source
// returned; nothing is fabricated. No lead is ever contacted automatically —
// the AI assistant produces DRAFTS for human review only.
// ---------------------------------------------------------------------------

const hasGrowthAccess = (user) =>
  !!user && (user.role === 'super_admin' || (user.role === 'admin' && user.growthEngineAccess === true));

const requireGrowthAccess = (req, res, next) => {
  if (!hasGrowthAccess(req.user)) {
    return res.status(403).json({
      success: false,
      message: 'Business Growth Engine is private. Super Admin or authorized Admin access only.'
    });
  }
  return next();
};

const scopeFilter = (req, extra = {}) => {
  const scope = req.user.role === 'super_admin' ? {} : { createdBy: req.user._id };
  return { ...scope, ...extra };
};

const audit = async (req, action, resourceId = '', details = {}) => {
  try {
    const tenantId = req.tenant?._id || req.user?.tenantId;
    if (!tenantId || !req.user?._id) return;
    await AuditLog.create({
      tenantId,
      userId: req.user._id,
      action,
      resource: 'business_lead',
      resourceId: String(resourceId || ''),
      details,
      ipAddress: req.ip || '',
      userAgent: req.headers?.['user-agent'] || ''
    });
  } catch { /* audit is best-effort; never break the main flow */ }
};

const last10 = (v) => String(v || '').replace(/[^0-9]/g, '').slice(-10);
const normName = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const STATUSES = ['new', 'contacted', 'interested', 'converted', 'lost'];
const VERIFICATIONS = ['verified', 'unverified', 'unavailable'];
const SERVICE_FIT_CATS = [
  'manufactur', 'factory', 'industr', 'retail', 'shop', 'store', 'restaurant',
  'hotel', 'clinic', 'hospital', 'school', 'institute', 'construction',
  'textile', 'jewell', 'salon', 'agency', 'real estate'
];

const suggestServices = (lead) => {
  const out = [];
  const cat = String(lead.category || '').toLowerCase();
  if (!String(lead.website || '').trim()) out.push('Website Development', 'Google Business Profile Setup', 'Logo & Branding');
  else out.push('Website Redesign', 'SEO & Google Ads');
  if (/restaurant|hotel|cafe|bakery|food/.test(cat)) out.push('Instagram/Facebook Ads', 'Social Media Marketing');
  if (/manufactur|factory|industr|wholesale/.test(cat)) out.push('B2B Digital Marketing', 'WhatsApp Marketing');
  if (/clinic|hospital|salon|spa|doctor/.test(cat)) out.push('Social Media Marketing', 'WhatsApp Marketing');
  return [...new Set(out)];
};

// Transparent, evidence-based scoring: every point is explained in reasons,
// derived only from fields actually returned by the source.
const scoreLead = (lead) => {
  let score = 0;
  const reasons = [];
  const flags = [...(lead.opportunityFlags || [])];
  const hasWebsite = !!String(lead.website || '').trim();

  if (!hasWebsite) {
    score += 35;
    reasons.push('No official website found — website development opportunity');
    if (!flags.includes('no_website')) flags.push('no_website');
  } else {
    score += 5;
    reasons.push('Has a website — redesign/SEO opportunity can be pitched');
    if (!flags.includes('has_website')) flags.push('has_website');
  }
  if (lead.phone) { score += 15; reasons.push('Public phone number available for outreach'); }
  else reasons.push('No public phone number found');
  if (lead.email) { score += 10; reasons.push('Public email available'); }

  const cat = String(lead.category || '').toLowerCase();
  if (SERVICE_FIT_CATS.some(k => cat.includes(k))) {
    score += 15;
    reasons.push('Business category fits your web/design/marketing services');
  }
  if (typeof lead.rating === 'number') {
    if (lead.rating >= 4) {
      score += 10;
      reasons.push(`Good Google rating (${lead.rating}${lead.userRatingCount ? `, ${lead.userRatingCount} reviews` : ''}) — active business`);
    } else if (lead.rating >= 3) {
      score += 5;
      reasons.push(`Google rating ${lead.rating} — improvement services can be pitched`);
    }
  }
  score = Math.min(100, score);
  const band = score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';
  return { score, band, reasons, flags };
};

const applyScoring = (doc) => {
  const s = scoreLead(doc);
  doc.score = s.score;
  doc.scoreBand = s.band;
  doc.scoreReasons = s.reasons;
  doc.opportunityFlags = s.flags;
  if (!doc.servicesSuggested || !doc.servicesSuggested.length) doc.servicesSuggested = suggestServices(doc);
  doc.phoneLast10 = last10(doc.phone);
  return doc;
};

const findDuplicate = async (req, candidate) => {
  const base = scopeFilter(req);
  if (candidate.placeId) {
    const byPlace = await BusinessLead.findOne({ ...base, placeId: candidate.placeId }).lean();
    if (byPlace) return byPlace;
  }
  const key10 = last10(candidate.phone);
  if (key10) {
    const byPhone = await BusinessLead.findOne({ ...base, phoneLast10: key10 }).lean();
    if (byPhone) return byPhone;
  }
  const n = normName(candidate.businessName);
  if (n) {
    const all = await BusinessLead.find({ ...base }).select('businessName city').lean();
    const hit = all.find(l => normName(l.businessName) === n && normName(l.city) === normName(candidate.city));
    if (hit) return hit;
  }
  return null;
};

const pickLeadFields = (b) => ({
  businessName: String(b.businessName || '').trim(),
  category: String(b.category || '').trim(),
  phone: String(b.phone || '').trim(),
  email: String(b.email || '').trim().toLowerCase(),
  website: String(b.website || '').trim(),
  city: String(b.city || '').trim(),
  state: String(b.state || '').trim(),
  country: String(b.country || 'India').trim() || 'India',
  address: String(b.address || '').trim(),
  sourceUrl: String(b.sourceUrl || '').trim()
});

exports.createLead = async (req, res) => {
  try {
    const fields = pickLeadFields(req.body || {});
    if (!fields.businessName) {
      return res.status(400).json({ success: false, message: 'businessName is required' });
    }
    if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) {
      return res.status(400).json({ success: false, message: 'Invalid email format' });
    }
    const candidate = { ...fields, source: 'manual', discoveryDate: new Date() };
    const dup = await findDuplicate(req, candidate);
    if (dup) {
      return res.status(409).json({ success: false, message: 'Possible duplicate lead already exists', existingId: dup._id });
    }
    const doc = new BusinessLead({
      ...candidate,
      createdBy: req.user._id,
      tenantId: req.tenant?._id || req.user.tenantId || null
    });
    applyScoring(doc);
    await doc.save();
    await audit(req, 'business_lead.create', doc._id, { businessName: doc.businessName, source: 'manual' });
    return res.status(201).json({ success: true, lead: doc });
  } catch (err) {
    console.error('[BusinessGrowth] createLead error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to create lead' });
  }
};

exports.listLeads = async (req, res) => {
  try {
    const q = req.query || {};
    const filter = scopeFilter(req);
    if (q.status && STATUSES.includes(q.status)) filter.status = q.status;
    if (q.scoreBand && ['high', 'medium', 'low'].includes(q.scoreBand)) filter.scoreBand = q.scoreBand;
    if (q.verificationStatus && VERIFICATIONS.includes(q.verificationStatus)) filter.verificationStatus = q.verificationStatus;
    if (q.city) filter.city = new RegExp(`^${escapeRegex(String(q.city).trim())}$`, 'i');
    if (q.search) {
      const rx = new RegExp(escapeRegex(String(q.search).trim()), 'i');
      filter.$or = [{ businessName: rx }, { category: rx }, { phone: rx }, { email: rx }, { city: rx }];
    }
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 20));
    const sort = q.sort === 'score' ? { score: -1, createdAt: -1 } : { createdAt: -1 };
    const [leads, total] = await Promise.all([
      BusinessLead.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      BusinessLead.countDocuments(filter)
    ]);
    return res.json({ success: true, leads, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    console.error('[BusinessGrowth] listLeads error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to list leads' });
  }
};

const loadScopedLead = async (req, id) => {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
  return BusinessLead.findOne({ ...scopeFilter(req), _id: id }).lean();
};

exports.getLead = async (req, res) => {
  try {
    const lead = await loadScopedLead(req, req.params.id);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });
    return res.json({ success: true, lead });
  } catch (err) {
    console.error('[BusinessGrowth] getLead error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to load lead' });
  }
};

exports.updateLead = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id || '')) {
      return res.status(404).json({ success: false, message: 'Lead not found' });
    }
    const doc = await BusinessLead.findOne({ ...scopeFilter(req), _id: req.params.id });
    if (!doc) return res.status(404).json({ success: false, message: 'Lead not found' });
    const b = req.body || {};
    const allowedText = ['businessName', 'category', 'phone', 'website', 'city', 'state', 'country', 'address', 'sourceUrl', 'assignedName'];
    for (const f of allowedText) if (b[f] !== undefined) doc[f] = String(b[f]).trim();
    if (b.email !== undefined) {
      const email = String(b.email || '').trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: 'Invalid email format' });
      doc.email = email;
    }
    if (b.status !== undefined) {
      if (!STATUSES.includes(b.status)) return res.status(400).json({ success: false, message: 'Invalid status' });
      doc.status = b.status;
    }
    if (b.verificationStatus !== undefined) {
      if (!VERIFICATIONS.includes(b.verificationStatus)) return res.status(400).json({ success: false, message: 'Invalid verificationStatus' });
      doc.verificationStatus = b.verificationStatus;
      if (b.verificationStatus === 'verified') doc.lastVerifiedAt = new Date();
    }
    if (b.notes !== undefined) doc.notes = String(b.notes || '');
    if (b.followUpDate !== undefined) {
      if (!b.followUpDate) doc.followUpDate = null;
      else {
        const d = new Date(b.followUpDate);
        if (isNaN(d.getTime())) return res.status(400).json({ success: false, message: 'Invalid followUpDate' });
        doc.followUpDate = d;
      }
    }
    if (b.assignedTo !== undefined) {
      if (!b.assignedTo) doc.assignedTo = null;
      else {
        if (!mongoose.Types.ObjectId.isValid(b.assignedTo)) return res.status(400).json({ success: false, message: 'Invalid assignedTo' });
        doc.assignedTo = b.assignedTo;
      }
    }
    if (b.rating !== undefined) doc.rating = (b.rating === '' || b.rating == null) ? null : Number(b.rating);
    if (b.userRatingCount !== undefined) doc.userRatingCount = (b.userRatingCount === '' || b.userRatingCount == null) ? null : Number(b.userRatingCount);
    applyScoring(doc); // recompute transparently; keeps admin-edited services
    await doc.save();
    await audit(req, 'business_lead.update', doc._id, { status: doc.status, verificationStatus: doc.verificationStatus });
    return res.json({ success: true, lead: doc });
  } catch (err) {
    console.error('[BusinessGrowth] updateLead error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to update lead' });
  }
};

exports.deleteLead = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id || '')) {
      return res.status(404).json({ success: false, message: 'Lead not found' });
    }
    const doc = await BusinessLead.findOne({ ...scopeFilter(req), _id: req.params.id });
    if (!doc) return res.status(404).json({ success: false, message: 'Lead not found' });
    await doc.deleteOne();
    await audit(req, 'business_lead.delete', doc._id, { businessName: doc.businessName });
    return res.json({ success: true, message: 'Lead deleted' });
  } catch (err) {
    console.error('[BusinessGrowth] deleteLead error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to delete lead' });
  }
};

exports.getStats = async (req, res) => {
  try {
    const base = scopeFilter(req);
    const [total, newCount, high, verified, contacted, interested, converted] = await Promise.all([
      BusinessLead.countDocuments({ ...base }),
      BusinessLead.countDocuments({ ...base, status: 'new' }),
      BusinessLead.countDocuments({ ...base, scoreBand: 'high' }),
      BusinessLead.countDocuments({ ...base, verificationStatus: 'verified' }),
      BusinessLead.countDocuments({ ...base, status: 'contacted' }),
      BusinessLead.countDocuments({ ...base, status: 'interested' }),
      BusinessLead.countDocuments({ ...base, status: 'converted' })
    ]);
    return res.json({
      success: true,
      stats: { total, newLeads: newCount, highPotential: high, verified, contacted, interested, converted }
    });
  } catch (err) {
    console.error('[BusinessGrowth] getStats error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to load stats' });
  }
};

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@|%]/.test(s)) s = `'${s}`; // spreadsheet formula-injection guard
  return `"${s.replace(/"/g, '""')}"`;
};

exports.exportLeads = async (req, res) => {
  try {
    const format = String(req.query.format || 'csv').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
    const leads = await BusinessLead.find(scopeFilter(req)).sort({ score: -1, createdAt: -1 }).limit(5000).lean();
    if (!leads.length) return res.status(404).json({ success: false, message: 'No leads to export' });

    const headers = ['Business Name', 'Category', 'Phone (public)', 'Email (public)', 'Website', 'City', 'State', 'Country', 'Address', 'Score', 'Band', 'Status', 'Verification', 'Source', 'Source URL', 'Services Suggested', 'Discovery Date'];
    const rowOf = (l) => [l.businessName, l.category, l.phone, l.email, l.website, l.city, l.state, l.country, l.address, l.score, l.scoreBand, l.status, l.verificationStatus, l.source, l.sourceUrl, (l.servicesSuggested || []).join('; '), l.discoveryDate ? new Date(l.discoveryDate).toISOString().slice(0, 10) : ''];
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

    await audit(req, 'business_lead.export', '', { count: leads.length, format });

    if (format === 'csv') {
      const csv = '﻿' + [headers.map(csvCell).join(','), ...leads.map(l => rowOf(l).map(csvCell).join(','))].join('\r\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="business-leads-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Export-Count', String(leads.length));
      return res.send(csv);
    }

    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Business Leads');
    ws.columns = headers.map((h, i) => ({ header: h, key: `c${i}`, width: Math.min(42, Math.max(14, h.length + 4)) }));
    ws.getRow(1).font = { bold: true };
    for (const l of leads) {
      const row = {};
      rowOf(l).forEach((v, i) => { row[`c${i}`] = v; });
      ws.addRow(row);
    }
    const sum = wb.addWorksheet('Summary');
    sum.columns = [{ header: 'Metric', key: 'metric', width: 30 }, { header: 'Value', key: 'value', width: 20 }];
    sum.getRow(1).font = { bold: true };
    sum.addRow({ metric: 'Total Leads', value: leads.length });
    sum.addRow({ metric: 'High Potential', value: leads.filter(l => l.scoreBand === 'high').length });
    sum.addRow({ metric: 'Verified', value: leads.filter(l => l.verificationStatus === 'verified').length });
    sum.addRow({ metric: 'Generated At', value: new Date().toISOString() });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="business-leads-${stamp}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Count', String(leads.length));
    await wb.xlsx.write(res);
    return res.end();
  } catch (err) {
    console.error('[BusinessGrowth] exportLeads error:', err.message);
    if (!res.headersSent) return res.status(500).json({ success: false, message: 'Failed to export leads' });
    return undefined;
  }
};

// Live discovery via Google Places API (New) — authorized API only.
exports.discoverLeads = async (req, res) => {
  try {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        success: false,
        message: 'Live business search is not configured. Set GOOGLE_PLACES_API_KEY in Render Environment.',
        missingEnv: 'GOOGLE_PLACES_API_KEY'
      });
    }
    const query = String(req.body?.query || '').trim();
    if (query.length < 3) {
      return res.status(400).json({ success: false, message: 'query is required (min 3 chars), e.g. "manufacturers in Jaipur"' });
    }
    const maxResults = Math.min(20, Math.max(1, parseInt(req.body?.maxResults, 10) || 10));

    let data;
    try {
      const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Googlemaps-Api-Key': apiKey,
          'X-Googlemaps-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.addressComponents,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.primaryType,places.types,places.rating,places.userRatingCount,places.googleMapsUri'
        },
        body: JSON.stringify({ textQuery: query, maxResultCount: maxResults })
      });
      if (!resp.ok) {
        let gStatus = '';
        let gMsg = '';
        try {
          const ej = await resp.json();
          gStatus = ej?.error?.status || '';
          gMsg = String(ej?.error?.message || '').slice(0, 200);
        } catch { /* non-JSON error body */ }
        console.error('[BusinessGrowth] Places API HTTP', resp.status, gStatus);
        return res.status(502).json({
          success: false,
          message: `Google Places search failed (HTTP ${resp.status}${gStatus ? `: ${gStatus}` : ''}). ${gMsg ? `Google says: ${gMsg}` : 'Check GOOGLE_PLACES_API_KEY, Places API (New) enablement and key restrictions.'}`
        });
      }
      data = await resp.json();
    } catch (e) {
      console.error('[BusinessGrowth] Places fetch error:', e.message);
      return res.status(502).json({ success: false, message: 'Google Places search request failed. Try again.' });
    }

    const places = Array.isArray(data?.places) ? data.places : [];
    let added = 0;
    let skippedDuplicates = 0;
    for (const p of places) {
      const comps = Array.isArray(p.addressComponents) ? p.addressComponents : [];
      const comp = (t) => (comps.find(c => (c.types || []).includes(t))?.longText || '');
      const candidate = {
        businessName: p.displayName?.text || 'Unknown business',
        category: p.primaryType || (p.types || [])[0] || '',
        phone: p.internationalPhoneNumber || p.nationalPhoneNumber || '',
        email: '',
        website: p.websiteUri || '',
        city: comp('locality') || comp('sublocality') || comp('administrative_area_level_3'),
        state: comp('administrative_area_level_1'),
        country: comp('country') || 'India',
        address: p.formattedAddress || '',
        sourceUrl: p.googleMapsUri || '',
        source: 'google_places',
        placeId: p.id || '',
        rating: typeof p.rating === 'number' ? p.rating : null,
        userRatingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
        discoveryDate: new Date()
      };
      const dup = await findDuplicate(req, candidate);
      if (dup) { skippedDuplicates++; continue; }
      try {
        const doc = new BusinessLead({
          ...candidate,
          createdBy: req.user._id,
          tenantId: req.tenant?._id || req.user.tenantId || null
        });
        applyScoring(doc);
        await doc.save();
        added++;
      } catch (saveErr) {
        // Unique placeId race etc. — count as skipped duplicate, keep going.
        skippedDuplicates++;
      }
    }
    await audit(req, 'business_lead.discover', '', { query, added, skippedDuplicates });
    return res.json({ success: true, query, totalFound: places.length, added, skippedDuplicates });
  } catch (err) {
    console.error('[BusinessGrowth] discoverLeads error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to discover businesses' });
  }
};

// Configuration status for the UI badges. Booleans ONLY — never key values.
exports.getDiscoverStatus = async (req, res) => {
  return res.json({
    success: true,
    status: {
      placesConfigured: !!process.env.GOOGLE_PLACES_API_KEY,
      aiConfigured: !!(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY)
    }
  });
};

// AI sales assistant: DRAFTS ONLY. Never contacts anyone automatically.
exports.generatePitch = async (req, res) => {
  try {
    const lead = await loadScopedLead(req, req.params.id);
    if (!lead) return res.status(404).json({ success: false, message: 'Lead not found' });

    if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
      return res.status(503).json({
        success: false,
        message: 'AI is not configured. Set GEMINI_API_KEY or OPENAI_API_KEY in Render Environment to enable pitch generation.',
        missingEnv: 'GEMINI_API_KEY|OPENAI_API_KEY'
      });
    }
    const service = String(req.body?.service || (lead.servicesSuggested || [])[0] || 'Website Development').trim().slice(0, 120);
    const prompt = [
      'You help an Indian web-design and digital-marketing agency write a short outreach draft.',
      'Write ONE professional WhatsApp introduction message (max 120 words) pitching the service below.',
      'Use ONLY these verified facts; do not invent business details, prices, or claims:',
      `Business: ${lead.businessName}`,
      `Category: ${lead.category || 'business'}`,
      `Location: ${[lead.city, lead.state].filter(Boolean).join(', ') || 'India'}`,
      `Existing website: ${lead.website || 'none found'}`,
      `Opportunity evidence: ${(lead.scoreReasons || []).join('; ') || 'general digital presence improvement'}`,
      `Service to pitch: ${service}`,
      'Tone: friendly and respectful; a light Hindi-English mix is fine. End with a soft question, no pressure. No placeholders like [Name].'
    ].join('\n');

    const text = await aiService.generateAIResponse(prompt);
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(502).json({ success: false, message: 'AI provider returned an empty response. Please try again.' });
    }
    await audit(req, 'business_lead.ai_pitch', lead._id, { service });
    return res.json({
      success: true,
      pitch: text.trim(),
      service,
      note: 'Draft only — nothing was sent automatically. Review it and send manually if appropriate.'
    });
  } catch (err) {
    console.error('[BusinessGrowth] generatePitch error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to generate pitch draft' });
  }
};

exports.requireGrowthAccess = requireGrowthAccess;
exports._scoreLead = scoreLead;
exports._hasGrowthAccess = hasGrowthAccess;
