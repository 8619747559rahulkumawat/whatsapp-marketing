const path = require('path');
const fs = require('fs');
const Session = require('../models/Session');
const Contact = require('../models/Contact');
const Chat = require('../models/Chat');
const GroupScrape = require('../models/GroupScrape');
const whatsappService = require('../services/whatsappService');
const { generateSessionId } = require('../utils/helpers');
const { buildGroupScrapeRows, normalizeContactExportRows, normalizeExportFormat, sendContactExport } = require('../utils/contactExport');
const mongoose = require('mongoose');

exports.getSessions = async (req, res) => {
  try {
    const filter = (req.user.role === 'admin' || req.user.role === 'super_admin') ? {} : { userId: req.user._id };
    
    let query = Session.find(filter).sort({ createdAt: -1 });
    if (req.user.role === 'admin' || req.user.role === 'super_admin') {
      query = query.populate('userId', 'name email phone');
    }
    
    const sessions = await query;
    
    // Sync actual connection status from in-memory Map so frontend shows correct status
    for (const session of sessions) {
      const sock = whatsappService.sessions.get(session.sessionId);
      if (sock && sock.user) {
        session.status = 'connected';
      } else if (sock) {
        session.status = 'connecting';
      } else {
        // No live socket (e.g. right after a server restart): any QR stored
        // in the DB is stale/dead and must never be shown. Clearing it here
        // makes the frontend poll /qr, which starts a fresh socket and
        // returns a live QR. A DB status of 'connected' with no socket is
        // shown as 'connecting' until restore finishes/fails.
        session.qr = '';
        session.qrCode = '';
        if (session.status === 'connected') session.status = 'connecting';
      }
    }
    
    if (req.user.role === 'admin' || req.user.role === 'super_admin') {
      const sanitizedSessions = sessions.map(session => {
        const sessionObj = session.toObject ? session.toObject() : { ...session };
        
        // Super admins can see/control every session (including QR codes);
        // tenant admins only see QR codes for their own sessions.
        if (req.user.role !== 'super_admin' && sessionObj.userId && sessionObj.userId._id && sessionObj.userId._id.toString() !== req.user._id.toString()) {
          sessionObj.qrCode = null;
          sessionObj.qr = null;
          sessionObj.batteryLevel = null;
        }
        
        return sessionObj;
      });
      
      res.json({ success: true, sessions: sanitizedSessions });
    } else {
      res.json({ success: true, sessions });
    }
  } catch (err) {
    console.error('Error in getSessions:', err);
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.createSession = async (req, res) => {
  try {
    const { name } = req.body;
    const sessionId = generateSessionId();
    const session = await Session.create({
      userId: req.user._id,
      tenantId: req.user.tenantId,
      sessionId,
      name: name || `Session ${Date.now()}`,
      status: 'connecting'
    });
    whatsappService.connectSession(sessionId, req.app.get('io')).catch(err => {
      console.error('Session connect error:', err);
    });
    res.status(201).json({ success: true, session });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getSessionQr = async (req, res) => {
  try {
    const session = await Session.findOne({ sessionId: req.params.id });
    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    const qrState = await whatsappService.waitForSessionQr(req.params.id, req.app.get('io'));
    res.json({
      success: true,
      qr: qrState?.qr || session.qr || '',
      status: qrState?.status || session.status
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.disconnectSession = async (req, res) => {
  try {
    await whatsappService.disconnectSession(req.params.id);
    res.json({ success: true, message: 'Session disconnected' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.deleteSession = async (req, res) => {
  try {
    await whatsappService.removeSession(req.params.id);
    res.json({ success: true, message: 'Session removed' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.reconnectSession = async (req, res) => {
  try {
    const session = await Session.findOne({ sessionId: req.params.id });
    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    session.status = 'connecting';
    await session.save();
    whatsappService.connectSession(req.params.id, req.app.get('io')).catch(err => {
      console.error('Reconnect error:', err);
    });
    res.json({ success: true, message: 'Reconnecting...' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getGroups = async (req, res) => {
  try {
    const groups = await whatsappService.getGroups(req.params.id);
    res.json({ success: true, groups });
  } catch (err) {
    // Operational errors (not connected / WhatsApp too slow) must reach the
    // user as-is — a generic "Internal server error" hides what to fix.
    res.status(500).json({ success: false, message: (err.message || 'Failed to fetch groups').slice(0, 300) });
  }
};

exports.getSessionStatus = async (req, res) => {
  try {
    const status = await whatsappService.getConnectionStatus(req.params.id);
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.pairingCode = async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) {
      return res.status(400).json({ success: false, message: 'Phone number is required' });
    }
    const session = await Session.findOne({ sessionId: req.params.id });
    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    const result = await whatsappService.createPairingSession(req.params.id, phone, req.app.get('io'));
    if (req.app.get('io')) {
      req.app.get('io').emit('pairing:code', { sessionId: req.params.id, pairingCode: result.pairingCode });
    }
    res.json({ success: true, pairingCode: result.pairingCode });
  } catch (err) {
    console.error('[PairingCode] Error:', err.message);
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getContactChat = async (req, res) => {
  try {
    const { id, jid } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const sock = await whatsappService.getReadySocket(id);
    if (!sock || !sock.user) {
      return res.status(400).json({ success: false, message: 'WhatsApp session not connected' });
    }
    const contactJid = jid.includes('@') ? jid : `${jid}@s.whatsapp.net`;
    const rawMessages = await whatsappService.loadMessages(id, contactJid, limit);
    const messages = (rawMessages || []).map(m => {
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
      const isMe = key.fromMe;
      return {
        msgId: key.id || '',
        sender, senderPhone,
        content, type,
        isMe: !!isMe,
        timestamp: new Date((m.messageTimestamp || 0) * 1000)
      };
    });
    messages.sort((a, b) => a.timestamp - b.timestamp);
    res.json({ success: true, messages, total: messages.length });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getSessionDiagnostics = async (req, res) => {
  try {
    const session = await Session.findOne({ sessionId: req.params.id })
      .select('sessionId status errorMessage errorDetails lastErrorAt qr createdAt updatedAt');
    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    const baileysVersion = whatsappService.getSavedVersion ? whatsappService.getSavedVersion() : null;
    res.json({
      success: true,
      diagnostics: {
        sessionId: session.sessionId,
        status: session.status,
        hasError: !!session.errorMessage,
        errorMessage: session.errorMessage || null,
        errorDetails: session.errorDetails || null,
        lastErrorAt: session.lastErrorAt || null,
        hasQR: !!session.qr,
        baileysVersion,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

// ---------------------------------------------------------------------------
// Read contacts.json from session disk directory (persisted by Baileys events)
// ---------------------------------------------------------------------------
const readContactsFromDisk = (sessionId) => {
  const dir = path.join(process.cwd(), process.env.SESSIONS_DIR || 'sessions', sessionId);
  const file = path.join(dir, 'contacts.json');
  if (fs.existsSync(file)) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const entries = Object.entries(raw).filter(([jid]) => jid && !jid.includes('@g.us') && !jid.includes('@broadcast'));
      console.log('[DiskContacts] Found', entries.length, 'contacts in', file);
      return entries.map(([jid, c]) => ({
        phone: jid.split('@')[0] || '',
        name: c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '',
        jid: jid,
        lid: jid.endsWith('@lid'),
        pushName: c.name || '',
        verifiedName: c.verifiedName || '',
        isBusiness: !!c.business
      })).filter(c => { const n = c.phone.replace(/[^0-9]/g, ''); return c.lid || (n.length >= 10 && n.length <= 13); });
    } catch (e) {
      console.log('[DiskContacts] Parse error:', e.message);
    }
  } else {
    console.log('[DiskContacts] No contacts.json at', file);
  }
  return [];
};

// ---------------------------------------------------------------------------
// Auto-sync: fetch contacts from ALL possible Baileys sources + disk + save to MongoDB
// ---------------------------------------------------------------------------
const autoSyncContactsToDb = async (sessionId, userId, tenantId) => {
  console.log('[AutoSync] Starting auto-sync for', { sessionId, userId });
  let syncedCount = 0;
  const rawContacts = [];

  // 1) getAllContacts (checks in-memory map, sock.contacts, then contacts.json)
  try {
    const waContacts = await whatsappService.getAllContacts(sessionId);
    console.log('[AutoSync] getAllContacts returned', waContacts.length);
    for (const c of waContacts) {
      if (c.phone && c.phone.length >= 10 && c.phone.length <= 13) rawContacts.push({ phone: c.phone, name: c.name || '', jid: c.jid || '' });
    }
  } catch (e) { console.log('[AutoSync] getAllContacts error:', e.message); }

  // 2) Direct socket contacts
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    if (sock?.contacts) {
      let entries = [];
      if (sock.contacts instanceof Map) {
        for (const [jid, c] of sock.contacts) {
          if (jid && !jid.includes('@g.us') && !jid.includes('@lid') && !jid.includes('@broadcast')) entries.push([jid, c]);
        }
      } else if (typeof sock.contacts === 'object') {
        entries = Object.entries(sock.contacts).filter(([j]) => j && !j.includes('@g.us') && !j.includes('@lid') && !j.includes('@broadcast'));
      }
      console.log('[AutoSync] Socket contacts:', entries.length);
      for (const [jid, c] of entries) {
        const raw = jid.split('@')[0].replace(/[^0-9]/g, '');
        if (raw.length >= 10 && raw.length <= 13) rawContacts.push({ phone: raw, name: c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '', jid });
      }
    }
  } catch (e) { console.log('[AutoSync] Socket error:', e.message); }

  // 3) Baileys store contacts
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    if (sock?.store?.contacts) {
      const store = sock.store.contacts;
      let entries = [];
      if (store instanceof Map) {
        for (const [jid, c] of store) {
          if (jid && !jid.includes('@g.us') && !jid.includes('@lid') && !jid.includes('@broadcast')) entries.push([jid, c]);
        }
      } else if (typeof store === 'object') {
        entries = Object.entries(store).filter(([j]) => j && !j.includes('@g.us') && !j.includes('@lid') && !j.includes('@broadcast'));
      }
      console.log('[AutoSync] Store contacts:', entries.length);
      for (const [jid, c] of entries) {
        const raw = jid.split('@')[0].replace(/[^0-9]/g, '');
        if (raw.length >= 10 && raw.length <= 13) rawContacts.push({ phone: raw, name: c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '', jid });
      }
    }
  } catch (e) { console.log('[AutoSync] Store error:', e.message); }

  // 4) Read contacts.json from disk directly
  try {
    const diskContacts = readContactsFromDisk(sessionId);
    console.log('[AutoSync] Disk contacts:', diskContacts.length);
      for (const c of diskContacts) {
        // Skip unresolved @lid entries here (their digits are not a phone
        // number); getAllContacts above already resolves LIDs it can.
        if (c.phone && !c.lid) rawContacts.push(c);
      }
  } catch (e) { console.log('[AutoSync] Disk error:', e.message); }

  // 5) Extract from sock.chats / store.chats (catches non-saved numbers who've messaged the user)
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    let chats = [];
    if (sock?.store?.chats) {
      const store = sock.store.chats;
      if (store instanceof Map) chats = Array.from(store.keys());
      else if (Array.isArray(store)) chats = store.map(c => c.id).filter(Boolean);
      else if (typeof store === 'object') chats = Object.keys(store);
    }
    if (sock?.chats) {
      if (sock.chats instanceof Map) chats = [...chats, ...Array.from(sock.chats.keys())];
      else if (Array.isArray(sock.chats)) chats = [...chats, ...sock.chats.map(c => c.id).filter(Boolean)];
      else if (typeof sock.chats === 'object') chats = [...chats, ...Object.keys(sock.chats)];
    }
    chats = [...new Set(chats)].filter(j => j && !j.includes('@g.us') && !j.includes('@broadcast') && !j.includes('@lid') && j.split('@')[0].replace(/[^0-9]/g, '').length >= 10);
    console.log('[AutoSync] Chat JIDs:', chats.length);
    for (const jid of chats) {
      const raw = jid.split('@')[0].replace(/[^0-9]/g, '');
      if (raw.length >= 10 && raw.length <= 13) rawContacts.push({ phone: raw, name: '', jid });
    }
  } catch (e) { console.log('[AutoSync] Chats error:', e.message); }

  // 6) Fetch all participating groups and extract members (concurrent, max 10)
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    if (sock?.groupFetchAllParticipating) {
      console.log('[AutoSync] Fetching all groups to extract members...');
      const groupsMap = await sock.groupFetchAllParticipating();
      const groupIds = Object.keys(groupsMap || {}).slice(0, 10);
      console.log('[AutoSync] Found', Object.keys(groupsMap || {}).length, 'groups, processing', groupIds.length);
      let added = 0;
      await Promise.allSettled(groupIds.map(gid =>
        Promise.race([
          sock.groupMetadata(gid),
          new Promise((_, reject) => setTimeout(() => reject(new Error('groupMetadata timeout')), 5000))
        ]).then(meta => {
          for (const p of meta.participants || []) {
            const jid = p.id || p.jid || '';
            const raw = jid.split('@')[0].replace(/[^0-9]/g, '');
            if (raw.length >= 10 && raw.length <= 13) {
              rawContacts.push({ phone: raw, name: p.name || p.pushName || '', jid, group: meta.subject || '' });
              added++;
            }
          }
        }).catch(() => {})
      ));
      console.log('[AutoSync] Extracted', added, 'contacts from groups');
    }
  } catch (e) { console.log('[AutoSync] Group extraction error:', e.message); }

  if (!rawContacts.length) {
    console.log('[AutoSync] No raw contacts found from ANY source');
    return 0;
  }

  // Deduplicate by phone (last 10 digits)
  const seen = new Set();
  const unique = [];
  for (const c of rawContacts) {
    const digits = c.phone.replace(/[^0-9]/g, '');
    const key = digits.slice(-10);
    if (!key || key.length < 10 || seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...c, phone: digits, phoneKey: key });
  }
  console.log('[AutoSync] Unique contacts to save:', unique.length);

  // Bulk upsert into MongoDB in chunks of 500
  const chunkSize = 500;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const ops = chunk.map(c => ({
      updateOne: {
        filter: { tenantId, phone: c.phoneKey },
        update: {
          $setOnInsert: { userId, tenantId, phone: c.phoneKey, name: c.name || '', source: 'whatsapp_sync', sessionId, createdAt: new Date() },
          // Always tag with the syncing session so exports can scope to the current number's contacts.
          $set: { updatedAt: new Date(), sessionId, ...(c.name ? { name: c.name } : {}) }
        },
        upsert: true
      }
    }));
    try {
      const result = await Contact.bulkWrite(ops, { ordered: false });
      syncedCount += (result.upsertedCount || 0) + (result.modifiedCount || 0);
    } catch (e) { console.log('[AutoSync] Bulk write chunk error:', e.message); }
  }

  console.log('[AutoSync] Synced', syncedCount, 'contacts to MongoDB for session', sessionId);
  return syncedCount;
};

// ---------------------------------------------------------------------------
// Collect contacts from ALL possible sources (read-only, no DB writes)
// ---------------------------------------------------------------------------
const isRealPhone = (jid) => {
  const raw = String(jid || '');
  if (raw.includes('@lid') || raw.includes('@g.us') || raw.includes('@broadcast')) return false;
  const n = raw.split('@')[0].replace(/[^0-9]/g, '');
  return n.length >= 10 && n.length <= 13;
};

// Resolve a Baileys JID (PN or @lid) to plain phone digits via the socket's
// LID mapping. Returns '' when unresolvable. Baileys 7 keys most contacts by
// @lid, so without this the export only sees the few PN-keyed contacts
// (the "only 21 numbers, no names" bug).
const resolveJidToPhone = async (sock, jid) => {
  if (!jid || typeof jid !== 'string' || jid.includes('@g.us') || jid.includes('@broadcast')) return '';
  const digits = (s) => String(s || '').split('@')[0].replace(/[^0-9]/g, '');
  if (jid.endsWith('@s.whatsapp.net')) {
    const n = digits(jid);
    return (n.length >= 10 && n.length <= 13) ? n : '';
  }
  if (jid.endsWith('@lid')) {
    try {
      const pnJid = await sock?.signalRepository?.lidMapping?.getPNForLID?.(jid);
      const n = digits(pnJid);
      return (n.length >= 10 && n.length <= 13) ? n : '';
    } catch { return ''; }
  }
  return '';
};

const collectSessionContacts = async (sessionId, userId) => {
  const results = { sources: {}, all: new Map() };

  // Source 1: Direct socket contacts (sock.contacts — THE authoritative Baileys contact list)
  // MUST be first — this is what Baileys knows from auth state + server sync
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    if (sock?.contacts) {
      let entries = [];
      if (sock.contacts instanceof Map) {
        for (const [jid, c] of sock.contacts) {
          if (jid && !jid.includes('@g.us') && !jid.includes('@broadcast')) entries.push([jid, c]);
        }
      } else if (typeof sock.contacts === 'object') {
        entries = Object.entries(sock.contacts).filter(([j]) => j && !j.includes('@g.us') && !j.includes('@broadcast'));
      }
      results.sources.socketContacts = entries.length;
      for (const [jid, c] of entries) {
        const p = await resolveJidToPhone(sock, jid);
        if (!p || results.all.has(p)) continue;
        const name = c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '';
        console.log('[CollectContacts][Source1:SocketContacts]', { jid, phone: p, name, rawContact: { id: c.id, name: c.name, notify: c.notify, verifiedName: c.verifiedName, pushName: c.pushName, fullName: c.fullName } });
        results.all.set(p, { name, group: 'WhatsApp Contacts', phone: p });
      }
    }
  } catch (e) { results.sources.socketContactsError = e.message; }

  // Source 2: GroupScrape participants
  const scrapes = await GroupScrape.find({ sessionId })
    .select('sessionId groupJid groupName groupSubject participants totalMembers')
    .sort({ createdAt: -1 })
    .lean();
  results.sources.groupScrapes = scrapes.length;
  let fromScrapes = 0;
  for (const scrape of scrapes) {
    for (const m of scrape.participants || []) {
      const p = m.phone || (m.jid ? m.jid.split('@')[0] : '');
      if (!p || results.all.has(p)) continue;
      results.all.set(p, { name: m.name || '', group: scrape.groupName || scrape.groupSubject || 'Group', phone: p });
      fromScrapes++;
    }
  }
  results.sources.fromScrapes = fromScrapes;

  // Source 3: getAllContacts (Baileys sessionsContactMap — populated by events, may have extra names)
  try {
    const waContacts = await Promise.race([
      whatsappService.getAllContacts(sessionId),
      new Promise((_, reject) => setTimeout(() => reject(new Error('getAllContacts timeout')), 10000))
    ]);
    results.sources.waContacts = waContacts.length;
    for (const c of waContacts) {
      if (!c.phone || results.all.has(c.phone)) continue;
      results.all.set(c.phone, { name: c.name || '', group: 'WhatsApp Contacts', phone: c.phone });
    }
  } catch (e) { results.sources.waContactsError = e.message; }

  // Source 4: Baileys store contacts (if available)
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    if (sock?.store?.contacts) {
      const store = sock.store.contacts;
      let entries = [];
      if (store instanceof Map) {
        for (const [jid, c] of store) {
          if (jid && !jid.includes('@g.us') && !jid.includes('@broadcast')) entries.push([jid, c]);
        }
      } else if (typeof store === 'object') {
        entries = Object.entries(store).filter(([j]) => j && !j.includes('@g.us') && !j.includes('@broadcast'));
      }
      results.sources.storeContacts = entries.length;
      for (const [jid, c] of entries) {
        const p = await resolveJidToPhone(sock, jid);
        if (!p || results.all.has(p)) continue;
        const name = c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '';
        console.log('[CollectContacts][Source4:StoreContacts]', { jid, phone: p, name, rawContact: { id: c.id, name: c.name, notify: c.notify, verifiedName: c.verifiedName, pushName: c.pushName, fullName: c.fullName } });
        results.all.set(p, { name, group: 'WhatsApp Contacts', phone: p });
      }
    }
  } catch (e) { results.sources.storeContactsError = e.message; }

  // Source 5: Saved MongoDB contacts for THIS session only (userId + sessionId).
  // Previously this matched by userId alone, so contacts synced by PREVIOUS
  // sessions were exported again under every session — the "old numbers keep
  // coming" bug. The live sources above already cover the connected session's
  // real contacts, so DB rows here must be strictly session-tagged.
  try {
    const savedContacts = await Contact.find({ userId, sessionId }).lean();
    results.sources.savedContacts = savedContacts.length;
    for (const c of savedContacts) {
      const p = c.phone;
      if (!p || !isRealPhone(p + '@s.whatsapp.net')) continue;
      const cDate = c.createdAt || c.updatedAt || '';
      if (results.all.has(p)) {
        const ex = results.all.get(p);
        if (c.name && !ex.name) ex.name = c.name;
        if (c.address) ex.address = c.address;
        if (cDate && !ex.dateAdded) ex.dateAdded = cDate;
      } else {
        results.all.set(p, { name: c.name || '', group: 'Saved Contacts', phone: p, address: c.address || c.city || '', dateAdded: cDate });
      }
    }
  } catch (e) { results.sources.savedContactsError = e.message; }

  // Source 6: Imported contacts (source=scrape)
  try {
    const importedContacts = await Contact.find({ userId, sessionId, source: 'scrape' }).lean();
    results.sources.importedContacts = importedContacts.length;
    for (const c of importedContacts) {
      const p = c.phone;
      if (!p || results.all.has(p)) continue;
      results.all.set(p, { name: c.name || '', group: 'Imported Contacts', phone: p, address: c.address || c.city || '', dateAdded: c.createdAt || c.updatedAt || '' });
    }
  } catch (e) { /* skip */ }

  // Source 7: contacts.json from disk (persisted by Baileys events)
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    const diskContacts = readContactsFromDisk(sessionId);
    results.sources.diskContacts = diskContacts.length;
    for (const c of diskContacts) {
      const p = c.lid ? await resolveJidToPhone(sock, c.jid) : c.phone;
      if (!p || results.all.has(p) || !isRealPhone(p)) continue;
      results.all.set(p, { name: c.name || '', group: 'WhatsApp Contacts (Disk)', phone: p });
    }
  } catch (e) { results.sources.diskContactsError = e.message; }

  // Source 8: Fetch all participating groups and extract members (concurrent, max 10 groups)
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    if (sock?.groupFetchAllParticipating && results.all.size < 50) {
      console.log('[CollectContacts] Fetching all groups for contacts...');
      const groupsMap = await Promise.race([
        sock.groupFetchAllParticipating(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('groupFetchAllParticipating timeout')), 10000))
      ]).catch(() => ({}));
      const groupIds = Object.keys(groupsMap || {}).slice(0, 10);
      console.log('[CollectContacts] Found', Object.keys(groupsMap || {}).length, 'groups, processing', groupIds.length);
      let groupContactCount = 0;
      await Promise.allSettled(groupIds.map(gid =>
        Promise.race([
          sock.groupMetadata(gid),
          new Promise((_, reject) => setTimeout(() => reject(new Error('groupMetadata timeout')), 5000))
        ]).then(async meta => {
          for (const p of meta.participants || []) {
            const jid = p.id || p.jid || '';
            const attrPhone = p.phone ? String(p.phone).split('@')[0].replace(/[^0-9]/g, '') : '';
            const phone = (attrPhone.length >= 10 && attrPhone.length <= 13) ? attrPhone : await resolveJidToPhone(sock, jid);
            if (phone && isRealPhone(phone) && !results.all.has(phone)) {
              const name = p.name || p.pushName || '';
              results.all.set(phone, { name, group: meta.subject || 'WhatsApp Group', phone });
              groupContactCount++;
            }
          }
        }).catch(() => {})
      ));
      results.sources.groupMembers = groupContactCount;
      console.log('[CollectContacts] Extracted', groupContactCount, 'contacts from groups');
    }
  } catch (e) { results.sources.groupMembersError = e.message; }

  // Source 9: Extract from recent chats (catches non-saved numbers who've messaged the user)
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    let chatJids = [];
    if (sock?.store?.chats) {
      const store = sock.store.chats;
      if (store instanceof Map) chatJids = Array.from(store.keys());
      else if (Array.isArray(store)) chatJids = store.map(c => c.id).filter(Boolean);
      else if (typeof store === 'object') chatJids = Object.keys(store);
    }
    if (sock?.chats) {
      if (sock.chats instanceof Map) chatJids = [...chatJids, ...Array.from(sock.chats.keys())];
      else if (Array.isArray(sock.chats)) chatJids = [...chatJids, ...sock.chats.map(c => c.id).filter(Boolean)];
      else if (typeof sock.chats === 'object') chatJids = [...chatJids, ...Object.keys(sock.chats)];
    }
    chatJids = [...new Set(chatJids)].filter(j => j && !j.includes('@g.us') && !j.includes('@broadcast'));
    results.sources.chatJids = chatJids.length;
    let chatAdded = 0;
    for (const jid of chatJids) {
      const p = await resolveJidToPhone(sock, jid);
      if (!p || results.all.has(p)) continue;
      const name = sock?.store?.contacts?.get?.(jid)?.name || sock?.contacts?.get?.(jid)?.name || '';
      results.all.set(p, { name: name || '', group: 'From Chats', phone: p });
      chatAdded++;
    }
    if (chatAdded > 0) console.log('[CollectContacts] Added', chatAdded, 'contacts from recent chats');
  } catch (e) { results.sources.chatJidsError = e.message; }

  // Phase N: Enrich empty names from Chat model (waName from message history)
  try {
    const emptyNamePhones = [];
    for (const [phone, c] of results.all) {
      if (!c.name && phone) emptyNamePhones.push(phone);
    }
    if (emptyNamePhones.length > 0) {
      const chatNames = await Chat.find({ waPhone: { $in: emptyNamePhones } })
        .select('waPhone waName')
        .sort({ createdAt: -1 })
        .lean();
      const nameMap = new Map();
      for (const ch of chatNames) {
        if (ch.waPhone && ch.waName && ch.waName !== ch.waPhone && !/^\d+$/.test(ch.waName) && !nameMap.has(ch.waPhone)) {
          nameMap.set(ch.waPhone, ch.waName);
        }
      }
      let enriched = 0;
      for (const [phone, c] of results.all) {
        if (!c.name && nameMap.has(phone)) {
          c.name = nameMap.get(phone);
          enriched++;
        }
      }
      if (enriched > 0) console.log('[CollectContacts] Enriched', enriched, 'contacts with names from Chat model');
      results.sources.chatModelEnriched = enriched;
    }
  } catch (e) { console.log('[CollectContacts] Chat model enrichment error:', e.message); }

  // Phase N+1: Enrich from sessionsContactMap (Baileys in-memory event-driven contacts)
  try {
    const cmap = whatsappService.sessionsContactMap?.get?.(sessionId);
    if (cmap && cmap.size > 0) {
      const cmapByDigits = new Map();
      for (const [jid, c] of cmap) {
        if (!jid || jid.includes('@g.us')) continue;
        const digits = jid.split('@')[0].replace(/[^0-9]/g, '');
        const last10 = digits.length >= 10 ? digits.slice(-10) : '';
        if (last10 && !cmapByDigits.has(last10)) {
          cmapByDigits.set(last10, c);
        }
      }
      console.log('[CollectContacts] sessionsContactMap lookup map:', cmapByDigits.size, 'entries from', cmap.size, 'total');
      let enriched = 0;
      for (const [phone, c] of results.all) {
        if (!c.name && phone) {
          const last10 = phone.replace(/[^0-9]/g, '').slice(-10);
          if (!last10) continue;
          const waContact = cmapByDigits.get(last10);
          if (waContact) {
            const name = waContact.name || waContact.notify || waContact.verifiedName || waContact.pushName || waContact.fullName || '';
            if (name && !/^\d+$/.test(name)) {
              c.name = name;
              enriched++;
            }
          }
        }
      }
      if (enriched > 0) console.log('[CollectContacts] Enriched', enriched, 'contacts with names from sessionsContactMap');
      results.sources.eventMapEnriched = enriched;
    }
  } catch (e) { console.log('[CollectContacts] sessionsContactMap enrichment error:', e.message); }

  // Phase N+2: Final enrichment from sock.contacts + sock.store.contacts by last-10-digits
  try {
    const sock = whatsappService.sessions?.get?.(sessionId);
    const sockByName = new Map();
    const addSockContact = (jid, c) => {
      if (!jid || jid.includes('@g.us')) return;
      const digits = jid.split('@')[0].replace(/[^0-9]/g, '');
      const last10 = digits.length >= 10 ? digits.slice(-10) : '';
      if (!last10 || sockByName.has(last10)) return;
      const name = c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '';
      if (name && !/^\d+$/.test(name)) sockByName.set(last10, name);
    };
    if (sock?.contacts) {
      if (sock.contacts instanceof Map) { for (const [jid, c] of sock.contacts) addSockContact(jid, c); }
      else if (typeof sock.contacts === 'object') { for (const [jid, c] of Object.entries(sock.contacts)) addSockContact(jid, c); }
    }
    if (sock?.store?.contacts) {
      const store = sock.store.contacts;
      if (store instanceof Map) { for (const [jid, c] of store) addSockContact(jid, c); }
      else if (typeof store === 'object') { for (const [jid, c] of Object.entries(store)) addSockContact(jid, c); }
    }
    let enriched = 0;
    for (const [phone, c] of results.all) {
      if (!c.name && phone) {
        const last10 = phone.replace(/[^0-9]/g, '').slice(-10);
        const name = sockByName.get(last10);
        if (name) { c.name = name; enriched++; }
      }
    }
    if (enriched > 0) console.log('[CollectContacts] Final enrichment added', enriched, 'names from sock.contacts/store');
  } catch (e) { console.log('[CollectContacts] sock enrichment error:', e.message); }

  // Phase N+3: Enrich empty names from saved DB contacts (same user, ANY session).
  // Inclusion above is strictly session-scoped; this only borrows the SAVED NAME
  // for a phone already in the current session's list. DB phone formats vary
  // (synced docs store last-10, event-synced docs store full digits), so match
  // by last-10 in memory, preferring the current session's own doc.
  try {
    const missing = [...results.all.values()].filter(c => !c.name && c.phone);
    if (missing.length > 0) {
      const dbRows = await Contact.find({ userId }).select('phone name sessionId').lean();
      const byLast10 = new Map();
      for (const r of dbRows) {
        const key = String(r.phone || '').replace(/[^0-9]/g, '').slice(-10);
        if (key.length < 10 || !r.name) continue;
        const prev = byLast10.get(key);
        if (!prev || r.sessionId === sessionId) byLast10.set(key, r.name);
      }
      let enriched = 0;
      for (const c of missing) {
        const key = String(c.phone).replace(/[^0-9]/g, '').slice(-10);
        const name = byLast10.get(key);
        if (name) { c.name = name; enriched++; }
      }
      if (enriched > 0) console.log('[CollectContacts] Enriched', enriched, 'contacts with saved names from DB');
      results.sources.dbNameEnriched = enriched;
    }
  } catch (e) { console.log('[CollectContacts] DB name enrichment error:', e.message); }

  results.total = results.all.size;
  return results;
};

// ---------------------------------------------------------------------------
// GET /api/debug/session/:sessionId  —  rich diagnostics
// ---------------------------------------------------------------------------
exports.getSessionDebug = async (req, res) => {
  const sessionId = String(req.params.id || '').trim();
  try {
    const session = await Session.findOne({ sessionId }).select('sessionId status qr createdAt updatedAt').lean();
    const sock = whatsappService.sessions?.get?.(sessionId);

    // Count contacts in MongoDB
    const contactsCount = await Contact.countDocuments({ userId: req.user._id });
    const scrapedContactsCount = await Contact.countDocuments({ userId: req.user._id, source: 'scrape' });
    const groupScrapes = await GroupScrape.find({ sessionId }).lean();
    const groupMembersCount = groupScrapes.reduce((sum, s) => sum + (s.participants?.length || 0), 0);

    // List all MongoDB collection names
    const collections = await mongoose.connection.db?.listCollections().toArray() || [];
    const databaseCollections = collections.map(c => c.name).sort();

    // Live WhatsApp store contacts count
    let storeContactsCount = 0;
    if (sock?.store?.contacts) {
      const store = sock.store.contacts;
      if (store instanceof Map) storeContactsCount = store.size;
      else if (typeof store === 'object') storeContactsCount = Object.keys(store).length;
    }

    // Socket contacts count
    let socketContactsCount = 0;
    if (sock?.contacts) {
      if (sock.contacts instanceof Map) socketContactsCount = sock.contacts.size;
      else if (typeof sock.contacts === 'object') socketContactsCount = Object.keys(sock.contacts).length;
    }

    res.json({
      success: true,
      sessionId,
      sessionExists: !!session,
      connected: sock?.user ? true : false,
      dbStatus: session?.status || 'unknown',
      contactsCount: contactsCount || 0,
      scrapedContactsCount: scrapedContactsCount || 0,
      groupMembersCount: groupMembersCount || 0,
      storeContactsCount: storeContactsCount || 0,
      socketContactsCount: socketContactsCount || 0,
      databaseCollections
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

// ---------------------------------------------------------------------------
// GET /api/sessions/:sessionId/contacts/count
// ---------------------------------------------------------------------------
exports.getContactCount = async (req, res) => {
  const sessionId = String(req.params.id || '').trim();
  try {
    const count = await Contact.countDocuments({ userId: req.user._id });
    const scrapedCount = await Contact.countDocuments({ userId: req.user._id, source: 'scrape' });
    const groupScrapes = await GroupScrape.find({ sessionId }).lean();
    const groupMembers = groupScrapes.reduce((sum, s) => sum + (s.participants?.length || 0), 0);
    res.json({ success: true, count: count + groupMembers, dbContacts: count, scrapedContacts: scrapedCount, groupMembers });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

// ---------------------------------------------------------------------------
// GET /api/sessions/:sessionId/contacts/export  —  export with auto-sync
// ---------------------------------------------------------------------------
exports.exportContacts = async (req, res) => {
  const sessionId = String(req.params.id || '').trim();
  const format = normalizeExportFormat(req.query.format || req.params.format);
  const startTime = Date.now();

  console.log('[ExportContacts] ====== START ======', { sessionId, format, userId: req.user?._id?.toString() });

  let responded = false;
  const safeJson = (status, body) => {
    if (responded || res.headersSent) return;
    responded = true;
    res.status(status).json(body);
  };

  try {
    if (!sessionId || sessionId.length < 3 || sessionId.length > 256) {
      return safeJson(422, { success: false, message: 'Invalid session ID format' });
    }

    const tenantId = req.tenant?._id || req.user?.tenantId;
    const sessionFilter = { sessionId };
    if (req.user.role !== 'admin' && req.user.role !== 'super_admin') sessionFilter.userId = req.user._id;
    if (tenantId) sessionFilter.tenantId = tenantId;

    const session = await Session.findOne(sessionFilter).lean();
    console.log('[ExportContacts] Session found:', !!session, 'Status:', session?.status);
    if (!session) {
      return safeJson(404, { success: false, message: 'Session not found or access denied' });
    }

    const exportUserId = session.userId || req.user._id;

    // Verify session is still connected before expensive operations
    const sock = whatsappService.sessions?.get?.(sessionId);
    // Baileys 7: sock.ws is a wrapper without readyState — use the shared
    // helper (isOpen/inner socket) or Export wrongly thinks the session is
    // down and skips every live source.
    const isConnected = whatsappService.isSocketTrulyReady
      ? whatsappService.isSocketTrulyReady(sock)
      : !!(sock?.user && sock?.ws?.readyState === 1);
    if (!isConnected && session.status === 'connected') {
      console.log('[ExportContacts] Session DB says connected but socket not ready. Proceeding with DB-only contacts.');
    }

    // Phase 0: Wait for Baileys to sync contacts (up to 8s, need at least 5 contacts)
    if (isConnected) {
      console.log('[ExportContacts] Phase 0: waiting for contact sync...');
      const syncedCount = await whatsappService.waitForContactSync(sessionId, 5, 8000);
      console.log('[ExportContacts] Phase 0 done:', syncedCount, 'contacts synced');
    }

    // Phase 1: collect from ALL existing sources — wrapped in 60s master timeout
    let collected;
    try {
      collected = await Promise.race([
        collectSessionContacts(sessionId, exportUserId),
        new Promise((_, reject) => setTimeout(() => reject(new Error('collection timeout')), 60000))
      ]);
    } catch (e) {
      console.log('[ExportContacts] Phase 1 collection error/timeout:', e.message, '- falling back to DB only');
      collected = { sources: { fallback: 'db-only' }, all: new Map(), total: 0 };
    }
    console.log('[ExportContacts] Phase 1 collection:', collected.total, 'sources:', collected.sources);

    // Phase 2: if empty and connected, auto-sync Baileys store contacts to MongoDB
    if (collected.total === 0 && isConnected) {
      console.log('[ExportContacts] Phase 2: auto-syncing Baileys contacts to MongoDB...');
      let synced = 0;
      try {
        synced = await Promise.race([
          autoSyncContactsToDb(sessionId, exportUserId, tenantId),
          new Promise((_, reject) => setTimeout(() => reject(new Error('autoSync timeout')), 30000))
        ]);
      } catch (e) { console.log('[ExportContacts] AutoSync error/timeout:', e.message); }
      console.log('[ExportContacts] Auto-sync result:', synced, 'contacts saved');
      if (synced > 0) {
        try {
          collected = await Promise.race([
            collectSessionContacts(sessionId, exportUserId),
            new Promise((_, reject) => setTimeout(() => reject(new Error('collection timeout')), 30000))
          ]);
        } catch (e) { console.log('[ExportContacts] Phase 2 re-collection timeout:', e.message); }
        console.log('[ExportContacts] Phase 2 collection after sync:', collected.total);
      }
    }

    // Phase 3: supplementary direct read from sock.contacts + store (always run for connected sessions)
    if (isConnected) {
      console.log('[ExportContacts] Phase 3: supplementary direct socket read...');
      let added = 0;

      if (sock?.contacts) {
        const entries = sock.contacts instanceof Map ? [...sock.contacts] : typeof sock.contacts === 'object' ? Object.entries(sock.contacts) : [];
        for (const [jid, c] of entries) {
          if (!jid || jid.includes('@g.us') || jid.includes('@broadcast')) continue;
          const p = await resolveJidToPhone(sock, jid);
          if (!p || collected.all.has(p)) continue;
          const name = c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '';
          console.log('[ExportContacts][Phase3:SocketContacts]', { jid, phone: p, name, rawContact: { id: c.id, name: c.name, notify: c.notify, verifiedName: c.verifiedName, pushName: c.pushName, fullName: c.fullName } });
          collected.all.set(p, { name, group: 'WhatsApp Contacts', phone: p, admin: '-', sessionId, groupJid: jid, scrapedAt: '', address: '' });
          added++;
        }
      }

      if (sock?.store?.contacts) {
        const store = sock.store.contacts;
        const entries = store instanceof Map ? [...store] : typeof store === 'object' ? Object.entries(store) : [];
        for (const [jid, c] of entries) {
          if (!jid || jid.includes('@g.us') || jid.includes('@broadcast')) continue;
          const p = await resolveJidToPhone(sock, jid);
          if (!p || collected.all.has(p)) continue;
          const name = c.name || c.notify || c.verifiedName || c.pushName || c.fullName || '';
          console.log('[ExportContacts][Phase3:StoreContacts]', { jid, phone: p, name, rawContact: { id: c.id, name: c.name, notify: c.notify, verifiedName: c.verifiedName, pushName: c.pushName, fullName: c.fullName } });
          collected.all.set(p, { name, group: 'WhatsApp Contacts', phone: p, admin: '-', sessionId, groupJid: jid, scrapedAt: '', address: '' });
          added++;
        }
      }

      if (added > 0) {
        collected.total = collected.all.size;
        console.log('[ExportContacts] Phase 3 added', added, 'more contacts, total:', collected.total);
      } else {
        console.log('[ExportContacts] Phase 3: no new contacts from direct socket read');
      }
    }

    const rawContacts = Array.from(collected.all.values()).map(c => ({
      ...c, admin: c.admin || '-', sessionId, groupJid: c.groupJid || '', scrapedAt: c.scrapedAt || '', address: c.address || ''
    }));

    // Free collected map memory
    collected.all.clear();

    console.log('[ExportContacts] Raw contacts before normalization:', rawContacts.length, 'Session:', sessionId);

    // Diagnostic: log sample contacts to verify correct data
    const sampleSize = Math.min(5, rawContacts.length);
    for (let i = 0; i < sampleSize; i++) {
      const c = rawContacts[i];
      console.log('[ExportContacts][Sample #' + (i + 1) + ']', {
        phone: c.phone,
        name: c.name,
        group: c.group,
        rawEntry: { phone: c.phone, name: c.name, group: c.group }
      });
    }
    const withNames = rawContacts.filter(c => c.name && c.name !== 'Unknown').length;
    const withoutNames = rawContacts.filter(c => !c.name || c.name === 'Unknown').length;
    console.log('[ExportContacts] Name stats:', { withNames, withoutNames, total: rawContacts.length });

    if (!rawContacts.length) {
      console.log('[ExportContacts] No contacts from ANY source after all fallbacks');
      return safeJson(404, {
        success: false,
        message: 'No phone contacts found to export after checking all sources.',
        diagnostics: collected.sources
      });
    }

    console.log('[ExportContacts] Generating', format, 'file for', rawContacts.length, 'raw contacts');
    await sendContactExport(res, rawContacts, { format, filenameBase: `WhatsApp_Contacts_${new Date().toISOString().slice(0, 10)}` });

    console.log('[ExportContacts] ====== SUCCESS ======', {
      sessionId, format, rawCount: rawContacts.length, durationMs: Date.now() - startTime
    });
  } catch (err) {
    console.error('[ExportContacts] Error:', err.message, err.stack);
    safeJson(500, { success: false, message: err.message });
  }
};
