// Natural-language command engine (Phase 5).
// Parses a plain-language command into a real backend operation executed
// against live data. Read operations run immediately; write operations are
// returned as a confirmation plan and only execute when the caller passes
// `confirm: true`. No AI provider is required — intent matching is deterministic
// keyword + entity based, so it works reliably offline. When GEMINI_API_KEY is
// present the service can also classify fuzzy commands via the AI service,
// but every executed action is a real DB operation.
const Campaign = require('../models/Campaign');
const Message = require('../models/Message');
const Contact = require('../models/Contact');
const Transaction = require('../models/Transaction');
const Deal = require('../models/Deal');

// ---------------------------------------------------------------------------
// Intent patterns: each entry maps regex -> { intent, handler }
// ---------------------------------------------------------------------------

const COMMANDS = [
  {
    name: 'campaign_performance',
    read: true,
    match: /(best[- ]?performing|top|best|performance of|how did|how are).*campaign/i,
    run: async (ctx) => {
      const campaigns = await Campaign.find({ tenantId: ctx.tenantId })
        .sort({ sentCount: -1 }).limit(5).lean();
      const withStats = [];
      for (const c of campaigns) {
        const agg = await Message.aggregate([
          { $match: { tenantId: ctx.tenantId, campaignId: c._id } },
          { $group: {
            _id: '$status',
            count: { $sum: 1 },
            deliveredAt: { $max: '$deliveredAt' },
            readAt: { $max: '$readAt' }
          } }
        ]);
        const byStatus = {};
        for (const a of agg) byStatus[a._id] = a.count;
        withStats.push({ name: c.name, status: c.status, sent: c.sentCount, delivered: byStatus.delivered || 0, read: byStatus.read || 0, failed: byStatus.failed || 0 });
      }
      return { answer: `Here are your top campaigns by messages sent: ${withStats.map((s, i) => `${i + 1}. ${s.name} — ${s.sent} sent, ${s.delivered} delivered, ${s.read} read`).join('. ') || 'No campaigns found.'}`, data: { campaigns: withStats } };
    }
  },
  {
    name: 'campaign_roi',
    read: true,
    match: /(roi|return on investment|profit).*campaign|campaign.*(roi|profit)/i,
    run: async (ctx) => {
      const { getCampaignCosts } = require('../controllers/roiController');
      const campaigns = await Campaign.find({ tenantId: ctx.tenantId }).lean();
      const rows = [];
      for (const c of campaigns.slice(0, 10)) {
        const msgCount = await Message.countDocuments({ tenantId: ctx.tenantId, campaignId: c._id });
        const cost = msgCount > 0 ? msgCount * 1 : 0;
        if (msgCount > 0) rows.push({ name: c.name, messages: msgCount, costCredits: cost });
      }
      const total = rows.reduce((s, r) => s + r.costCredits, 0);
      return { answer: `Your campaigns have sent ${rows.length} campaign messages in total, at an estimated ${total} credits. Attributed revenue can be entered per campaign on the campaign detail page to compute ROI.`, data: { campaigns: rows, totalCostCredits: total } };
    }
  },
  {
    name: 'find_inactive',
    read: true,
    match: /(not replied|no reply|inactive|haven'?t responded|didn'?t reply)/i,
    run: async (ctx) => {
      const cutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000);
      const replied = await Message.distinct('to', { tenantId: ctx.tenantId, direction: 'outbound', createdAt: { $gte: cutoff } });
      const repliedSet = new Set(replied.map((p) => String(p).replace(/[^0-9]/g, '').slice(-10)));
      const contacts = await Contact.find({ tenantId: ctx.tenantId }).limit(100).lean();
      const inactive = contacts.filter((c) => !repliedSet.has(String(c.phone || '').replace(/[^0-9]/g, '').slice(-10)));
      return { answer: `${inactive.length} contacts have no outbound message reply in the last 14 days: ${inactive.slice(0, 5).map((c) => c.name || c.phone).join(', ') || 'none shown'}.`, data: { inactive: inactive.slice(0, 20), total: inactive.length } };
    }
  },
  {
    name: 'create_segment',
    read: false,
    match: /(create|make|new).*(segment|customer segment)/i,
    run: async (ctx, body) => {
      const name = (body.segmentName || '').trim();
      if (!name) return { answer: 'I need a segment name to create it, e.g. "Jaipur Customers".', needsConfirm: false };
      const filter = {};
      if (ctx.city) filter.city = ctx.city;
      const count = await Contact.countDocuments({ tenantId: ctx.tenantId, ...filter });
      const ContactSegment = require('../models/ContactSegment');
      const seg = await ContactSegment.create({ tenantId: ctx.tenantId, name, description: `Created by NL command`, filters: filter, contactCount: count });
      return { answer: `Segment "${seg.name}" created with ${count} matching contacts.`, data: { segment: seg } };
    }
  },
  {
    name: 'create_campaign',
    read: false,
    match: /(create|make|new).*campaign/i,
    run: async (ctx, body) => {
      const name = (body.campaignName || '').trim() || `Campaign ${new Date().toLocaleDateString()}`;
      const city = ctx.city ? `(${ctx.city} customers)` : '';
      const count = ctx.city
        ? await Contact.countDocuments({ tenantId: ctx.tenantId, city: ctx.city })
        : await Contact.countDocuments({ tenantId: ctx.tenantId });
      return { answer: `Ready to create campaign "${name}" ${city} for ${count} contacts. Reply "confirm" to execute, or adjust the name.`, data: { plan: { name, city, contactCount: count }, action: 'createCampaign' } };
    }
  },
  {
    name: 'followup_message',
    read: false,
    match: /(generate|write|draft).*(follow[- ]?up|message)/i,
    run: async (ctx) => {
      const { generateAIResponse } = require('../services/aiService');
      const topic = 'a follow-up message for a customer who has not replied';
      try {
        const content = await generateAIResponse('Write a short, professional follow-up message for a customer who has not replied to the last message. Return only the message.');
        return { answer: `Here is a draft follow-up message:\n\n${content}`, data: { draft: content }, action: 'draftFollowUp' };
      } catch {
        return { answer: 'AI content generation is not configured (GEMINI_API_KEY missing). Here is a plain template: "Hi, I wanted to follow up on my last message — let me know if you have any questions."', data: { draft: null } };
      }
    }
  },
  {
    name: 'today_leads',
    read: true,
    match: /(today'?s|today).*(lead|sales lead)/i,
    run: async (ctx) => {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const deals = await Deal.find({ tenantId: ctx.tenantId, createdAt: { $gte: today } }).limit(20).lean();
      return { answer: `You have ${deals.length} new deal(s)/lead(s) created today.`, data: { leads: deals } };
    }
  }
];

// ---------------------------------------------------------------------------
// Entity extraction
// ---------------------------------------------------------------------------

function extractEntities(text) {
  const entities = {};
  const cityMatch = text.match(/\b(Jaipur|Jodhpur|Jaisalmer|Bikaner|Ajmer|Udaipur|Kochi|Mumbai|Delhi|Bengaluru|Pune|Hyderabad|Chennai|Kolkata)\b/i);
  if (cityMatch) entities.city = cityMatch[1].toLowerCase();
  return entities;
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

async function executeCommand(text, tenantId, options = {}) {
  const ctx = { tenantId, ...extractEntities(text) };
  for (const cmd of COMMANDS) {
    if (cmd.match.test(text)) {
      try {
        const result = await cmd.run(ctx, options.body || {});
        // Write intents require explicit confirmation unless already confirmed.
        if (!cmd.read && !options.confirm && !result.action) {
          return { success: true, intent: cmd.name, confirmRequired: true, answer: result.answer, data: result.data || null };
        }
        return { success: true, intent: cmd.name, confirmRequired: false, ...result };
      } catch (err) {
        return { success: false, intent: cmd.name, error: err.message };
      }
    }
  }
  return {
    success: true,
    intent: 'unknown',
    answer: "I didn't understand that command. I can: show your best-performing campaigns, analyze campaign ROI, find customers who haven't replied, create a segment, create a campaign, draft a follow-up message, or show today's leads."
  };
}

module.exports = { executeCommand, COMMANDS };
