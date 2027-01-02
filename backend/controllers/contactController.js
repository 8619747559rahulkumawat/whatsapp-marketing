const Contact = require('../models/Contact');
const ContactGroup = require('../models/ContactGroup');
const GroupScrape = require('../models/GroupScrape');
const Session = require('../models/Session');
const whatsappService = require('../services/whatsappService');
const { formatPhoneNumber, calculatePagination } = require('../utils/helpers');
const { buildGroupScrapeRows, normalizeContactExportRows, normalizeExportFormat, sendContactExport } = require('../utils/contactExport');
const csv = require('csv-parser');
const mongoose = require('mongoose');
const { Readable } = require('stream');

// Shared smart-filter builder for contact list + export.
// Supports: search, groupId, tag, status (active|opted_out), source, country (phone prefix digits), from/to dates.
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Import-row normalization: format + validate phone numbers, drop the rest.
// Returns { normalized, invalid } — invalid rows are reported, never saved.
const normalizeContactsForImport = (rows = []) => {
  const normalized = [];
  const invalid = [];
  for (const row of rows) {
    const phone = formatPhoneNumber(row.phone || '');
    if (!/^\+?\d{10,15}$/.test(phone)) {
      invalid.push({ phone: row.phone, reason: 'invalid phone number' });
      continue;
    }
    normalized.push({ ...row, phone });
  }
  return { normalized, invalid };
};

// Resolve the user's CURRENT WhatsApp session server-side: their most recently
// active session that has a live linked socket; falling back to their most
// recently updated session (e.g. socket still restoring after a restart).
// Returns null when the user has no sessions (manual-only contacts stay visible).
const resolveCurrentSessionId = async (userId) => {
  try {
    const sessions = await Session.find({ userId }).sort({ updatedAt: -1, createdAt: -1 }).lean();
    if (!sessions.length) return null;
    for (const s of sessions) {
      const sock = whatsappService.sessions?.get?.(s.sessionId);
      if (sock && sock.user) return s.sessionId;
    }
    return sessions[0].sessionId || null;
  } catch {
    return null;
  }
};

const buildContactListFilter = async (req, baseFilter = {}) => {
  const q = req.query || {};
  const filter = { ...baseFilter };
  if (typeof q.groupId === 'string' && q.groupId && mongoose.Types.ObjectId.isValid(q.groupId)) {
    filter.groups = q.groupId;
  }
  if (typeof q.search === 'string' && q.search.trim()) {
    const rx = new RegExp(escapeRegex(q.search.trim()), 'i');
    filter.$or = [{ name: rx }, { phone: rx }];
  }
  if (typeof q.tag === 'string' && q.tag.trim()) {
    filter.tags = q.tag.trim();
  }
  if (q.status === 'opted_out') {
    filter.isBlacklisted = true;
  } else if (q.status === 'active') {
    filter.$and = [...(filter.$and || []), { $or: [{ isBlacklisted: false }, { isBlacklisted: { $exists: false } }] }];
  }
  if (typeof q.source === 'string' && q.source.trim()) {
    filter.source = q.source.trim();
  }
  if (typeof q.sessionId === 'string' && q.sessionId.trim()) {
    const sid = q.sessionId.trim().slice(0, 100);
    if (sid === '__all__') {
      // Explicit "All Sessions" choice — no session scoping.
    } else if (sid === '__none__') {
      // Contacts not tagged to any WhatsApp session (manual/import/scrape/legacy).
      filter.sessionId = { $in: ['', null] };
    } else {
      filter.sessionId = sid;
    }
  } else if (req.user && req.user._id) {
    // No session chosen (default view): scope to the user's CURRENT session so
    // list + export only ever show the connected WhatsApp number's contacts —
    // previous sessions' numbers never mix in. Explicit "__all__", a specific
    // session id, or "__none__" bypass this default. The resolver only ever
    // returns the requester's OWN sessions, so this is safe for admins too
    // (they can still pick "All Sessions" explicitly).
    const defaultSessionId = await resolveCurrentSessionId(req.user._id);
    if (defaultSessionId) filter.sessionId = defaultSessionId;
  }
  if (typeof q.country === 'string' && /^\d{1,3}$/.test(q.country.trim())) {
    filter.phone = new RegExp(`^\\+?${q.country.trim()}\\d`);
  }
  const fromDate = q.from ? new Date(q.from) : null;
  const toDate = q.to ? new Date(q.to) : null;
  if ((fromDate && !isNaN(fromDate)) || (toDate && !isNaN(toDate))) {
    filter.createdAt = {};
    if (fromDate && !isNaN(fromDate)) filter.createdAt.$gte = fromDate;
    if (toDate && !isNaN(toDate)) filter.createdAt.$lte = toDate;
  }
  return filter;
};

exports.getContacts = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const filter = await buildContactListFilter(req, isAdmin ? {} : { userId: req.user._id });
    const { skip, limit, page } = calculatePagination(req.query.page, req.query.limit);
    const contacts = await Contact.find(filter)
      .populate('groups', 'name')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    
    // If user is admin, hide sensitive contact data for other users' contacts
    if (isAdmin) {
      const sanitizedContacts = contacts.map(contact => {
        // Convert to plain object to avoid modifying original Mongoose document
        const contactObj = contact.toObject ? contact.toObject() : { ...contact };
        
        // If contact belongs to another user, hide sensitive fields
        if (contactObj.userId && contactObj.userId.toString() !== req.user._id.toString()) {
          // Hide potentially sensitive data, keeping only essential system-level info
          contactObj.name = '[Private Contact]';
          contactObj.phone = '[Private]';
          contactObj.email = '[Private]';
          contactObj.tags = [];
          contactObj.customFields = {};
          // Keep groups for system monitoring
          // Keep timestamps for system monitoring
        }
        
        return contactObj;
      });
      
      const total = await Contact.countDocuments(filter);
      res.json({
        success: true,
        contacts: sanitizedContacts,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) }
      });
    } else {
      const total = await Contact.countDocuments(filter);
      res.json({
        success: true,
        contacts,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) }
      });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getContact = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const filter = isAdmin ? { _id: req.params.id } : { _id: req.params.id, userId: req.user._id };
    const contact = await Contact.findOne(filter).populate('groups', 'name');
    if (!contact) {
      return res.status(404).json({ success: false, message: 'Contact not found' });
    }
    res.json({ success: true, contact });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createContact = async (req, res) => {
  try {
    const { name, phone, countryCode, email, tags, groups, customFields } = req.body;
    const formattedPhone = formatPhoneNumber(phone, countryCode || process.env.DEFAULT_COUNTRY_CODE || '91');
    const exists = await Contact.findOne({ tenantId: req.tenant?._id || req.user.tenantId, phone: formattedPhone });
    if (exists) {
      return res.status(400).json({ success: false, message: 'Contact with this phone already exists' });
    }
    const contact = await Contact.create({
      userId: req.user._id,
      tenantId: req.tenant?._id || req.user.tenantId,
      name,
      phone: formattedPhone,
      countryCode: countryCode || process.env.DEFAULT_COUNTRY_CODE || '91',
      email,
      tags: tags || [],
      groups: groups || [],
      customFields: customFields || {}
    });
    if (groups && groups.length > 0) {
      for (const gId of groups) {
        await ContactGroup.findByIdAndUpdate(gId, { $inc: { contactCount: 1 } });
      }
    }
    // Automation flows with trigger "contact_added" (single adds only; bulk imports intentionally excluded).
    try {
      const automationService = require('../services/automationService');
      automationService.triggerAutomation('contact_added', {
        tenantId: contact.tenantId,
        userId: contact.userId,
        contact,
        phone: contact.phone
      }).catch(() => {});
    } catch { /* automation is best-effort */ }
    res.status(201).json({ success: true, contact });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateContact = async (req, res) => {
  try {
    const allowed = ['name', 'phone', 'email', 'countryCode', 'tags', 'groups', 'customFields', 'notes', 'isBlacklisted', 'blacklistReason', 'source'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    const isAdminUser = ['admin', 'super_admin'].includes(req.user.role);
    const scopedFilter = isAdminUser ? { _id: req.params.id } : { _id: req.params.id, userId: req.user._id };
    const contact = await Contact.findOneAndUpdate(scopedFilter, updates, { new: true, runValidators: true });
    if (!contact) {
      return res.status(404).json({ success: false, message: 'Contact not found' });
    }
    res.json({ success: true, contact });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteContact = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const filter = isAdmin ? { _id: req.params.id } : { _id: req.params.id, userId: req.user._id };
    const contact = await Contact.findOneAndDelete(filter);
    if (!contact) {
      return res.status(404).json({ success: false, message: 'Contact not found' });
    }
    if (contact.groups && contact.groups.length > 0) {
      for (const gId of contact.groups) {
        await ContactGroup.findByIdAndUpdate(gId, { $inc: { contactCount: -1 } });
      }
    }
    res.json({ success: true, message: 'Contact deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.importContacts = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'CSV or Excel file required' });
    }
    const results = [];
    const isExcel = /xlsx|xls|spreadsheetml|ms-excel/i.test(`${req.file.originalname || ''} ${req.file.mimetype || ''}`);
    if (isExcel) {
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer);
      const ws = wb.worksheets[0];
      if (ws) {
        let headerMap = null;
        ws.eachRow({ includeEmpty: false }, (row) => {
          const values = row.values; // 1-indexed (values[0] is undefined)
          const cells = Array.from({ length: ws.columnCount }, (_, i) => {
            const v = values[i + 1];
            return v && typeof v === 'object' && v.text != null ? String(v.text).trim() : (v == null ? '' : String(v).trim());
          });
          if (!headerMap) {
            const lower = cells.map(h => String(h).trim().toLowerCase());
            const findIdx = (...names) => lower.findIndex(h => names.includes(h));
            const nameIdx = findIdx('name', 'contact name', 'full_name', 'full name');
            const phoneIdx = findIdx('phone', 'phone number', 'mobile', 'mobile_number', 'number');
            const emailIdx = findIdx('email', 'email address');
            headerMap = {
              name: nameIdx >= 0 ? nameIdx : 0,
              phone: phoneIdx >= 0 ? phoneIdx : 1,
              email: emailIdx >= 0 ? emailIdx : 2
            };
            if (phoneIdx < 0 && nameIdx < 0) {
              // No recognizable headers — treat the first row as data
              results.push({ name: cells[0] || '', phone: cells[1] || '', email: cells[2] || '' });
            }
            return;
          }
          results.push({
            name: cells[headerMap.name] || '',
            phone: cells[headerMap.phone] || '',
            email: cells[headerMap.email] || ''
          });
        });
      }
    } else {
      const stream = Readable.from(req.file.buffer.toString());
      await new Promise((resolve, reject) => {
        stream
          .pipe(csv())
          .on('data', (data) => results.push(data))
          .on('end', resolve)
          .on('error', reject);
      });
    }

    // Normalize rows: name / phone / email / tags / group from common header
    // spellings. Tags and group columns are supported per the import spec.
    const pick = (row, ...keys) => {
      for (const k of keys) {
        const v = row[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
      }
      return '';
    };
    const normalized = results.map((row) => ({
      name: pick(row, 'name', 'Name', 'contact name', 'Contact Name', 'full_name', 'full name'),
      phone: pick(row, 'phone', 'Phone', 'phone number', 'Phone Number', 'mobile', 'Mobile', 'mobile_number', 'number'),
      email: pick(row, 'email', 'Email', 'email address'),
      tags: pick(row, 'tags', 'Tags').split(/[,;]/).map((t) => t.trim()).filter(Boolean),
      group: pick(row, 'group', 'Group')
    }));

    // Validation: format the phone, drop invalid rows, dedupe within the file
    // by last-10 digits (same rule the rest of the app uses).
    const { normalized: valid, invalid } = normalizeContactsForImport(normalized);
    const existing = new Set(
      (await Contact.find({ userId: req.user._id, phone: { $in: valid.map((r) => r.phone) } }).select('phone').lean())
        .map((c) => String(c.phone).replace(/[^0-9]/g, '').slice(-10))
    );
    const previewRows = [];
    let duplicates = 0;
    for (const row of valid) {
      const last10 = row.phone.replace(/[^0-9]/g, '').slice(-10);
      if (existing.has(last10) || previewRows.some((r) => r.last10 === last10)) {
        duplicates++;
        continue;
      }
      previewRows.push({ ...row, last10 });
    }

    // Preview mode: report exactly what a save would do — nothing is written.
    if (String(req.query.preview || '').toLowerCase() === 'true') {
      return res.json({
        success: true,
        preview: true,
        total: results.length,
        valid: previewRows.length,
        invalid: invalid.length,
        duplicates,
        willImport: previewRows.length,
        rows: previewRows.map((r) => ({ name: r.name, phone: r.phone, email: r.email, tags: r.tags, group: r.group }))
      });
    }

    let imported = 0;
    let skipped = 0;
    for (const row of previewRows) {
      try {
        const exists = await Contact.findOne({ userId: req.user._id, phone: row.phone });
        if (!exists) {
          await Contact.create({
            userId: req.user._id,
            tenantId: req.tenant?._id || req.user.tenantId,
            name: row.name,
            phone: row.phone,
            email: row.email,
            tags: row.tags,
            groups: row.group ? [row.group] : [],
            source: 'import'
          });
          imported++;
        } else {
          skipped++;
        }
      } catch { skipped++; }
    }
    res.json({ success: true, imported, skipped, total: results.length });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.exportContacts = async (req, res) => {
  try {
    const format = normalizeExportFormat(req.query.format || req.params.format);
    const isAdminUser = ['admin', 'super_admin'].includes(req.user.role);
    const filter = await buildContactListFilter(req, isAdminUser ? {} : { userId: req.user._id });

    // Optional selected-contacts export: ?ids=<mongoId,mongoId,...>
    const rawIds = String(req.query.ids || '').trim();
    if (rawIds) {
      const ids = rawIds.split(',').map(s => s.trim()).filter(s => mongoose.Types.ObjectId.isValid(s));
      if (!ids.length) {
        return res.status(400).json({ success: false, message: 'No valid contact ids provided for selected export' });
      }
      filter._id = { $in: ids };
    }

    const contacts = await Contact.find(filter).lean();
    
    if (!contacts.length) {
      return res.status(404).json({ success: false, message: 'No contacts found to export' });
    }

    const rows = contacts.map(c => ({
      name: c.name || '',
      phone: c.phone || '',
      source: c.source || 'CRM Contacts',
      group: 'CRM Contacts',
      dateAdded: c.createdAt || c.updatedAt || (c._id && typeof c._id.getTimestamp === 'function' ? c._id.getTimestamp() : ''),
      address: c.address || c.city || '',
      admin: '-',
      sessionId: '',
      groupJid: '',
      scrapedAt: ''
    }));

    await sendContactExport(res, rows, {
      format,
      filenameBase: `WhatsApp_Contacts_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`
    });
  } catch (err) {
    console.error('[ExportContacts] CRM export error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
    }
  }
};

exports.bulkDelete = async (req, res) => {
  try {
    const { ids } = req.body;
    const contacts = await Contact.find({ _id: { $in: ids }, userId: req.user._id });
    const groupUpdates = {};
    for (const contact of contacts) {
      if (contact.groups && contact.groups.length > 0) {
        for (const gId of contact.groups) {
          groupUpdates[gId] = (groupUpdates[gId] || 0) + 1;
        }
      }
    }
    for (const [gId, count] of Object.entries(groupUpdates)) {
      await ContactGroup.findByIdAndUpdate(gId, { $inc: { contactCount: -count } });
    }
    await Contact.deleteMany({ _id: { $in: ids }, userId: req.user._id });
    res.json({ success: true, message: `${ids.length} contacts deleted` });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getGroups = async (req, res) => {
  try {
    const filter = ['admin', 'super_admin'].includes(req.user.role) ? {} : { userId: req.user._id };
    const groups = await ContactGroup.find(filter).sort({ name: 1 });
    res.json({ success: true, groups });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createGroup = async (req, res) => {
  try {
    const { name, description } = req.body;
    const group = await ContactGroup.create({
      userId: req.user._id,
      tenantId: req.tenant?._id || req.user.tenantId,
      name,
      description
    });
    res.status(201).json({ success: true, group });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateGroup = async (req, res) => {
  try {
    // Whitelist updatable fields + scope to the caller's tenant
    // (previously any body field / any tenant's group could be modified).
    const updates = {};
    if (typeof req.body.name === 'string') updates.name = req.body.name;
    if (typeof req.body.description === 'string') updates.description = req.body.description;
    const filter = { _id: req.params.id };
    if (req.user.role !== 'super_admin' && req.tenant?._id) filter.tenantId = req.tenant._id;
    const group = await ContactGroup.findOneAndUpdate(filter, updates, { new: true });
    if (!group) {
      return res.status(404).json({ success: false, message: 'Group not found' });
    }
    res.json({ success: true, group });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteGroup = async (req, res) => {
  try {
    const group = await ContactGroup.findByIdAndDelete(req.params.id);
    if (group) {
      await Contact.updateMany({ groups: group._id }, { $pull: { groups: group._id } });
    }
    res.json({ success: true, message: 'Group deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getTagStats = async (req, res) => {
  try {
    const filter = ['admin', 'super_admin'].includes(req.user.role) ? {} : { userId: req.user._id };
    const contacts = await Contact.find(filter).lean();
    const tagMap = {};
    for (const c of contacts) {
      if (c.tags && Array.isArray(c.tags)) {
        for (const tag of c.tags) {
          tagMap[tag] = (tagMap[tag] || 0) + 1;
        }
      }
    }
    const stats = Object.entries(tagMap).map(([tag, count]) => ({ tag, count }));
    res.json({ success: true, stats });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getContactVariables = async (req, res) => {
  try {
    const filter = ['admin', 'super_admin'].includes(req.user.role) ? {} : { userId: req.user._id };
    const contacts = await Contact.find(filter).lean().limit(100);
    const variables = new Set();
    for (const c of contacts) {
      if (c.customFields && typeof c.customFields === 'object') {
        Object.keys(c.customFields).forEach(k => variables.add(k));
      }
    }
    res.json({ success: true, variables: Array.from(variables) });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.addContactsToGroup = async (req, res) => {
  try {
    const { contactIds } = req.body;
    const group = await ContactGroup.findOne({ _id: req.params.id, userId: req.user._id });
    if (!group) {
      return res.status(404).json({ success: false, message: 'Group not found or access denied' });
    }
    const result = await Contact.updateMany(
      { _id: { $in: contactIds }, userId: req.user._id },
      { $addToSet: { groups: req.params.id } }
    );
    const addedCount = result.modifiedCount || 0;
    group.contactCount = await Contact.countDocuments({ groups: req.params.id, userId: req.user._id });
    await group.save();
    res.json({ success: true, message: `${addedCount} contacts added to group` });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getGroupScrapes = async (req, res) => {
  try {
    const filter = { tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id };
    const scrapes = await GroupScrape.find(filter).sort({ createdAt: -1 });
    res.json({ success: true, scrapes });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.startGroupScrape = async (req, res) => {
  try {
    const { groupJid, groupName, sessionId } = req.body;
    if (!groupJid || !sessionId) {
      return res.status(400).json({ success: false, message: 'Group JID and session ID required' });
    }
    const session = await Session.findOne({ sessionId, userId: req.user._id });
    if (!session) return res.status(403).json({ success: false, message: 'Session not found or access denied' });

    const sock = await whatsappService.getReadySocket(sessionId);
    if (!sock || !sock.user) {
      return res.status(400).json({ success: false, message: 'WhatsApp session not connected. Please scan QR code first.' });
    }

    let participants = [];
    let groupSubject = groupName || groupJid;
    try {
      const metadata = await (whatsappService.withTimeout
        ? whatsappService.withTimeout(sock.groupMetadata(groupJid), 30000, 'Timed out fetching group members from WhatsApp. Please try again in a minute, or reconnect the session from WhatsApp Sessions.')
        : sock.groupMetadata(groupJid));
      groupSubject = metadata.subject || groupSubject;
      participants = await Promise.all((metadata.participants || []).map(async (p) => {
        // Baileys 7 participants may carry a @lid id; the real phone number
        // is then in p.phoneNumber, or resolvable via the LID mapping.
        let phone = '';
        const pnJid = p.phoneNumber || (p.id?.endsWith('@s.whatsapp.net') ? p.id : '');
        if (pnJid) phone = String(pnJid).split('@')[0].replace(/[^0-9]/g, '').slice(-10);
        if (!phone && p.id?.endsWith('@lid')) {
          try {
            const resolved = await sock.signalRepository?.lidMapping?.getPNForLID?.(p.id);
            if (resolved) phone = String(resolved).split('@')[0].replace(/[^0-9]/g, '').slice(-10);
          } catch { /* LID mapping unavailable */ }
        }
        const store = sock.contacts;
        const contact = (store instanceof Map ? store.get(p.id) : store?.[p.id])
          || (p.phoneNumber ? (store instanceof Map ? store.get(p.phoneNumber) : store?.[p.phoneNumber]) : undefined);
        return {
          jid: p.id,
          name: contact?.name || contact?.notify || contact?.verifiedName || contact?.pushName || '',
          phone,
          isAdmin: ['admin', 'superadmin'].includes(p.admin || '')
        };
      }));
    } catch (err) {
      // Do NOT save an empty "completed" scrape on failure — the user would
      // see a successful-looking scrape with 0 members and blame the data.
      // Return a clear, retryable error instead.
      console.log(`[GroupScrape] Could not fetch metadata for ${groupJid}:`, err.message);
      const isTimeout = /timed out/i.test(err.message || '');
      return res.status(isTimeout ? 504 : 500).json({
        success: false,
        message: isTimeout ? err.message : `Could not fetch members of this group from WhatsApp (${String(err.message || 'unknown error').slice(0, 160)}). Make sure the group JID is correct and the session is connected, then try again.`
      });
    }

    // Dedupe by resolved phone (fallback jid) — the same person can appear
    // under both PN and LID participant entries.
    participants = Array.from(new Map(participants.map(p => [p.phone || p.jid, p])).values());

    const scrape = await GroupScrape.create({
      tenantId: req.tenant?._id || req.user?.tenantId,
      userId: req.user._id,
      sessionId,
      groupJid,
      groupName: groupSubject,
      groupSubject,
      participants,
      totalMembers: participants.length,
      status: 'completed'
    });
    res.status(201).json({ success: true, scrape, message: `Group scraped successfully with ${participants.length} members.` });
  } catch (err) {
    res.status(500).json({ success: false, message: (err.message || 'Failed to scrape group').slice(0, 300) });
  }
};

exports.scrapeAllGroups = async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) {
      return res.status(400).json({ success: false, message: 'Session ID required' });
    }
    const session = await Session.findOne({ sessionId, userId: req.user._id });
    if (!session) return res.status(403).json({ success: false, message: 'Session not found or access denied' });

    const sock = await whatsappService.getReadySocket(sessionId);
    if (!sock || !sock.user) {
      return res.status(400).json({ success: false, message: 'WhatsApp session not connected. Please scan QR code first.' });
    }

    const allGroups = await (whatsappService.withTimeout
      ? whatsappService.withTimeout(sock.groupFetchAllParticipating(), 60000, 'Timed out fetching your WhatsApp groups. Please check the session on the WhatsApp Sessions page (reconnect if needed), then try again.')
      : sock.groupFetchAllParticipating());
    const groupEntries = Object.entries(allGroups);
    if (!groupEntries.length) {
      return res.status(400).json({ success: false, message: 'No WhatsApp groups found on this account.' });
    }

    // groupFetchAllParticipating already returns every group's participants.
    // The old code re-fetched groupMetadata once per group (N extra WhatsApp
    // round-trips) — that alone made "Scrape All Groups" time out. Reuse the
    // participants from this single call and dedupe first, then resolve.
    const rawByKey = new Map();
    for (const [, g] of groupEntries) {
      for (const p of (g.participants || [])) {
        const pnJid = p.phoneNumber || (p.id?.endsWith('@s.whatsapp.net') ? p.id : '');
        const phoneKey = pnJid ? String(pnJid).split('@')[0].replace(/[^0-9]/g, '').slice(-10) : '';
        const key = phoneKey || p.id;
        if (key && !rawByKey.has(key)) rawByKey.set(key, p);
      }
    }

    const participants = [];
    for (const p of rawByKey.values()) {
      // Resolve real phone number: p.phoneNumber (Baileys 7 @lid
      // participants) or LID mapping; never store raw LID digits.
      let phone = '';
      const pnJid = p.phoneNumber || (p.id?.endsWith('@s.whatsapp.net') ? p.id : '');
      if (pnJid) phone = String(pnJid).split('@')[0].replace(/[^0-9]/g, '').slice(-10);
      if (!phone && p.id?.endsWith('@lid')) {
        try {
          const resolved = await sock.signalRepository?.lidMapping?.getPNForLID?.(p.id);
          if (resolved) phone = String(resolved).split('@')[0].replace(/[^0-9]/g, '').slice(-10);
        } catch { /* LID mapping unavailable */ }
      }
      const store = sock.contacts;
      const contact = (store instanceof Map ? store.get(p.id) : store?.[p.id])
        || (p.phoneNumber ? (store instanceof Map ? store.get(p.phoneNumber) : store?.[p.phoneNumber]) : undefined);
      participants.push({
        jid: p.id,
        name: contact?.name || contact?.notify || contact?.verifiedName || contact?.pushName || '',
        phone,
        isAdmin: ['admin', 'superadmin'].includes(p.admin || '')
      });
    }

    const scrape = await GroupScrape.create({
      tenantId: req.tenant?._id || req.user?.tenantId,
      userId: req.user._id,
      sessionId,
      groupJid: groupEntries.map(([jid]) => jid).join(','),
      groupName: `All Groups (${groupEntries.length} groups, ${participants.length} unique members)`,
      groupSubject: `Bulk scrape from ${groupEntries.length} groups`,
      participants,
      totalMembers: participants.length,
      status: 'completed'
    });

    res.status(201).json({
      success: true,
      scrape,
      message: `Scraped ${participants.length} unique members from ${groupEntries.length} groups.`
    });
  } catch (err) {
    res.status(500).json({ success: false, message: (err.message || 'Failed to scrape all groups').slice(0, 300) });
  }
};

exports.getGroupScrapeMembers = async (req, res) => {
  try {
    const scrape = await GroupScrape.findOne({ _id: req.params.id, tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id });
    if (!scrape) return res.status(404).json({ success: false, message: 'Scrape not found' });
    res.json({ success: true, members: scrape.participants || [] });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.exportGroupScrape = async (req, res) => {
  const scrapeId = String(req.params.id || '').trim();
  const format = normalizeExportFormat(req.query.format || req.params.format);

  try {
    if (!mongoose.Types.ObjectId.isValid(scrapeId)) {
      console.warn('[ExportGroupScrape] Invalid scrape ID', { scrapeId, format });
      return res.status(422).json({ success: false, message: 'Invalid scrape ID' });
    }

    const tenantId = req.tenant?._id || req.user?.tenantId;
    const filter = { _id: scrapeId };
    if (tenantId) filter.tenantId = tenantId;
    if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
      filter.userId = req.user._id;
    }

    const scrape = await GroupScrape.findOne(filter)
      .select('sessionId groupJid groupName groupSubject participants createdAt totalMembers status')
      .lean();
    console.log('[ExportGroupScrape] Database query result', {
      scrapeId,
      sessionId: scrape?.sessionId || '',
      format,
      found: !!scrape,
      participantCount: scrape?.participants?.length || 0,
      filter
    });

    if (!scrape) return res.status(404).json({ success: false, message: 'Scrape not found' });

    let participants = scrape.participants || [];
    // Optional selected-members export: ?phones=<10digit,10digit,...>
    const rawPhones = String(req.query.phones || '').trim();
    if (rawPhones) {
      const wanted = new Set(rawPhones.split(',').map(s => s.replace(/[^0-9]/g, '').slice(-10)).filter(s => s.length === 10));
      if (wanted.size) {
        participants = participants.filter(m => wanted.has(String(m.phone || (m.jid || '').split('@')[0]).replace(/[^0-9]/g, '').slice(-10)));
        scrape.participants = participants;
      }
    }
    const phones = Array.from(new Set(participants.map(m => m.phone || m.jid?.split('@')[0]).filter(Boolean)));
    const existingContacts = await Contact.find({ userId: req.user._id, phone: { $in: phones } }).lean();
    const rows = buildGroupScrapeRows([scrape], existingContacts);
    console.log('[ExportGroupScrape] Contact count', {
      scrapeId,
      sessionId: scrape.sessionId || '',
      format,
      contactCount: rows.length,
      savedContactMatches: existingContacts.length
    });

    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'No contacts found to export' });
    }

    await sendContactExport(res, rows, {
      format,
      filenameBase: `Group_Members_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`
    });
  } catch (err) {
    console.error('[ExportGroupScrape] Error stack', {
      scrapeId,
      format,
      stack: err.stack || err.message
    });
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.importGroupScrape = async (req, res) => {
  try {
    const scrape = await GroupScrape.findOne({ _id: req.params.id, tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id });
    if (!scrape) return res.status(404).json({ success: false, message: 'Scrape not found' });
    let imported = 0;
    for (const m of (scrape.participants || [])) {
      const rawPhone = m.phone || m.jid?.split('@')[0];
      if (!rawPhone) continue;
      const phone = formatPhoneNumber(rawPhone);
      const exists = await Contact.findOne({ userId: req.user._id, phone });
      if (!exists) {
        await Contact.create({
          userId: req.user._id,
          tenantId: req.tenant?._id || req.user?.tenantId,
          name: m.name || '',
          phone,
          source: 'scrape',
          tags: scrape.groupName ? [scrape.groupName] : []
        });
        imported++;
      }
    }
    await GroupScrape.findByIdAndUpdate(scrape._id, { $set: { imported: true, importedCount: imported } });
    res.json({ success: true, imported, total: scrape.participants?.length || 0 });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteGroupScrape = async (req, res) => {
  try {
    await GroupScrape.findOneAndDelete({ _id: req.params.id, tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id });
    res.json({ success: true, message: 'Scrape deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.scrapeGroupMessages = async (req, res) => {
  try {
    const { groupJid, sessionId, limit: msgLimit = 50 } = req.body;
    if (!groupJid || !sessionId) {
      return res.status(400).json({ success: false, message: 'Group JID and session ID required' });
    }
    const session = await Session.findOne({ sessionId, userId: req.user._id });
    if (!session) return res.status(403).json({ success: false, message: 'Session not found or access denied' });
    const sock = await whatsappService.getReadySocket(sessionId);
    if (!sock || !sock.user) {
      return res.status(400).json({ success: false, message: 'WhatsApp session not connected' });
    }
    const rawMessages = await whatsappService.loadMessages(sessionId, groupJid, msgLimit);
    const messages = Array.isArray(rawMessages) ? rawMessages : [];
    const parsed = messages.map(m => {
      const key = m.key;
      const msg = m.message;
      let content = '';
      let type = 'text';
      if (msg) {
        if (msg.conversation) { content = msg.conversation; }
        else if (msg.extendedTextMessage?.text) { content = msg.extendedTextMessage.text; }
        else if (msg.imageMessage) { content = '[Image]'; type = 'image'; }
        else if (msg.videoMessage) { content = '[Video]'; type = 'video'; }
        else if (msg.audioMessage) { content = '[Audio]'; type = 'audio'; }
        else if (msg.documentMessage) { content = `[Document: ${msg.documentMessage.fileName || ''}]`; type = 'document'; }
        else if (msg.stickerMessage) { content = '[Sticker]'; type = 'sticker'; }
        else { content = '[Message]'; type = 'other'; }
      }
      const sender = key.participant || key.remoteJid || '';
      const senderPhone = sender.split('@')[0] || '';
      return {
        msgId: key.id || '',
        sender,
        senderJid: sender,
        senderName: '',
        senderPhone: senderPhone,
        content,
        type,
        timestamp: new Date((m.messageTimestamp || 0) * 1000),
        quotedMsg: ''
      };
    });
    parsed.sort((a, b) => a.timestamp - b.timestamp);
    const filter = { groupJid, sessionId, tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id };
    const existing = await GroupScrape.findOne(filter);
    if (existing) {
      existing.messages = parsed;
      existing.totalMessages = parsed.length;
      await existing.save();
    } else {
      await GroupScrape.create({
        tenantId: req.tenant?._id || req.user?.tenantId,
        userId: req.user._id,
        sessionId,
        groupJid,
        groupName: req.body.groupName || '',
        messages: parsed,
        totalMessages: parsed.length,
        status: 'completed'
      });
    }
    res.json({ success: true, messages: parsed, total: parsed.length });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getScrapedMessages = async (req, res) => {
  try {
    const scrape = await GroupScrape.findOne({ _id: req.params.id, tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id });
    if (!scrape) return res.status(404).json({ success: false, message: 'Scrape not found' });
    res.json({ success: true, messages: scrape.messages || [], total: scrape.totalMessages || 0 });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.exportGroupMessages = async (req, res) => {
  try {
    const scrape = await GroupScrape.findOne({ _id: req.params.id, tenantId: req.tenant?._id || req.user?.tenantId, userId: req.user._id });
    if (!scrape) return res.status(404).json({ success: false, message: 'Scrape not found' });
    const msgs = scrape.messages || [];
    if (!msgs.length) return res.status(400).json({ success: false, message: 'No messages to export' });
    const ExcelJS = require('exceljs');
    const data = msgs.map(m => ({
      'Sender Number': m.senderPhone || '',
      'Sender JID': m.senderJid || m.sender || '',
      'Content': m.content || '',
      'Type': m.type || 'text',
      'Timestamp': m.timestamp ? new Date(m.timestamp).toISOString() : '',
      'Message ID': m.msgId || ''
    }));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Messages');
    ws.columns = Object.keys(data[0]).map((key) => ({ header: key, key, width: 24 }));
    ws.addRows(data);
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=group-messages-${scrape._id}.xlsx`);
    res.send(buf);
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};
