const mongoose = require('mongoose');
const Message = require('../models/Message');
const Chat = require('../models/Chat');
const Contact = require('../models/Contact');
const User = require('../models/User');
const whatsappService = require('../services/whatsappService');
const whatsappCloudService = require('../services/whatsappCloudService');
const { formatPhoneNumber, calculateCreditsNeeded } = require('../utils/helpers');
const { deductCredits, refundCredits } = require('../utils/credits');
const { checkFrequencyCap } = require('../utils/frequencyCap');

// --- Consent enforcement helpers (opted-out = isBlacklisted on Contact) ---
const last10Digits = (p) => String(p || '').replace(/[^0-9]/g, '').slice(-10);

const getOptedOutPhoneSet = async (userId) => {
  try {
    const blocked = await Contact.find({ userId, isBlacklisted: true }).select('phone').lean();
    return new Set(blocked.map((c) => last10Digits(c.phone)).filter((s) => s.length >= 10));
  } catch {
    return new Set();
  }
};

const isPhoneOptedOut = async (userId, phone) => {
  const last10 = last10Digits(phone);
  if (last10.length < 10) return false;
  try {
    const found = await Contact.findOne({ userId, phone: { $regex: `${last10}$` } }).select('isBlacklisted').lean();
    return Boolean(found?.isBlacklisted);
  } catch {
    return false;
  }
};

exports.sendMessage = async (req, res) => {
  try {
    const { sessionId, to, messageType, message, mediaUrl, buttons } = req.body;
    if (!sessionId || !to || !message) {
      return res.status(400).json({ success: false, message: 'sessionId, to, and message are required' });
    }
    const phone = formatPhoneNumber(to);
    console.log(`[MessageController] sendMessage: sessionId=${sessionId}, to=${phone}, type=${messageType || 'text'}`);

    // Consent enforcement: never message a contact who has opted out (checked BEFORE any credit charge).
    if (await isPhoneOptedOut(req.user._id, phone)) {
      return res.status(400).json({
        success: false,
        code: 'OPTED_OUT',
        message: 'This contact has opted out of messages. Remove the opt-out from Contacts if they consented again.'
      });
    }

    // Frequency cap: never charge or send to a contact that hit the cap.
    const capVerdict = await checkFrequencyCap(req.user._id, phone);
    if (!capVerdict.allowed) {
      return res.status(429).json({ success: false, code: 'FREQUENCY_CAPPED', message: capVerdict.reason });
    }

    // Charge credits atomically before sending; refund if the send fails.
    const cost = calculateCreditsNeeded(1, buttons && buttons.length > 0 ? 'button' : (messageType || 'text'));
    const charge = await deductCredits(req.user._id, cost, `Single message to ${phone}`);
    if (!charge.ok) {
      return res.status(402).json({ success: false, message: charge.reason || 'Insufficient credits', code: 'INSUFFICIENT_CREDITS', balance: charge.balance });
    }

    let result;
    try {
      if (buttons && buttons.length > 0) {
        result = await whatsappService.sendButtonMessage(sessionId, phone, message, buttons);
      } else if (mediaUrl && messageType !== 'text') {
        result = await whatsappService.sendMediaMessage(sessionId, phone, mediaUrl, messageType, message);
      } else {
        result = await whatsappService.sendTextMessage(sessionId, phone, message);
      }
    } catch (sendErr) {
      await refundCredits(req.user._id, charge.deducted || 0, `Refund: failed single message to ${phone}`);
      throw sendErr;
    }
    const waId = typeof result === 'object' && result ? (result.id || '') : '';
    const recipJid = typeof result === 'object' && result ? (result.remoteJid || '') : '';
    console.log(`[MessageController] sendMessage SUCCESS: waId=${waId}, recipJid=${recipJid}`);
    const msg = await Message.create({
      userId: req.user._id,
      tenantId: req.tenant?._id || req.user.tenantId,
      sessionId,
      waMessageId: waId,
      to: phone,
      recipientJid: recipJid,
      messageType: messageType || 'text',
      content: message,
      mediaUrl: mediaUrl || '',
      status: waId ? 'sent' : 'failed',
      sentAt: new Date()
    });
    const io = req.app.get('io');
    if (io) {
      io.to('admin_room').emit('chat:new', { message: msg.content, from: 'admin', to: phone });
      const userChat = await Chat.findOne({ tenantId: req.tenant?._id || req.user.tenantId, waPhone: phone }).sort({ createdAt: -1 });
      if (userChat?.senderId) {
        io.to(`user_${userChat.senderId}`).emit('chat:new', { message: msg.content, from: 'admin', to: phone });
      }
    }
    res.json({ success: true, message: msg });
  } catch (err) {
    console.error(`[MessageController] sendMessage FAILED:`, err.message);
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

// Bulk pause support: while a session's lockKey is in this set, the bulk
// loops wait instead of sending the next message (see pauseBulk/resumeBulk).
const bulkPaused = new Set();

// Personalize a bulk message for one recipient: {name} / {{name}} and
// {phone} tokens. The name comes from the payload contact when present,
// otherwise from the saved Contact record (looked up by phone).
const personalizeBulkMessage = (message, contact, phone, nameByPhone) => {
  let text = String(message || '');
  if (!text.includes('{')) return text;
  const lastTen = String(phone || '').replace(/[^0-9]/g, '').slice(-10);
  const name = contact?.name || nameByPhone?.get(lastTen) || '';
  text = text
    .replace(/\{\{\s*name\s*\}\}|\{\s*name\s*\}/gi, name)
    .replace(/\{\{\s*phone\s*\}\}|\{\s*phone\s*\}/gi, phone || '');
  return text;
};

const waitWhilePaused = async (lockKey) => {
  while (bulkPaused.has(lockKey)) {
    await new Promise(r => setTimeout(r, 500));
  }
};

exports.pauseBulk = async (req, res) => {
  try {
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).json({ success: false, message: 'sessionId required' });
    const lockKey = `bulk_${sessionId}`;
    if (!sessionLocks.has(lockKey)) {
      return res.status(404).json({ success: false, message: 'No bulk send is running for this session' });
    }
    bulkPaused.add(lockKey);
    const io = req.app.get('io');
    if (io) io.to('admin_room').emit('bulk:paused', { sessionId, paused: true });
    res.json({ success: true, paused: true, message: 'Bulk send paused' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.resumeBulk = async (req, res) => {
  try {
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).json({ success: false, message: 'sessionId required' });
    const lockKey = `bulk_${sessionId}`;
    if (!sessionLocks.has(lockKey)) {
      return res.status(404).json({ success: false, message: 'No bulk send is running for this session' });
    }
    bulkPaused.delete(lockKey);
    const io = req.app.get('io');
    if (io) io.to('admin_room').emit('bulk:resumed', { sessionId, paused: false });
    res.json({ success: true, paused: false, message: 'Bulk send resumed' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

// Exported for testing
exports._personalizeBulkMessage = personalizeBulkMessage;

exports.sendBulk = async (req, res) => {
  try {
    const { sessionId, messageType, message, mediaUrl, delay, buttons } = req.body;
    let contacts = req.body.contacts;
    if (!sessionId || !Array.isArray(contacts) || contacts.length === 0 || !message) {
      return res.status(400).json({ success: false, message: 'sessionId, contacts array, and message are required' });
    }

    const lockKey = `bulk_${sessionId}`;
    if (sessionLocks.has(lockKey)) {
      return res.status(429).json({ success: false, message: 'A bulk send is already running for this session. Please wait.' });
    }
    sessionLocks.set(lockKey, true);

    try {
      const safeDelay = Math.max(4000, parseInt(delay) || 4000);
      const BATCH_SIZE = 5;
      const CHECK_INTERVAL = 5;
      const results = [];
      const io = req.app.get('io');

      const ready = whatsappService.isSessionConnected(sessionId);
      if (!ready) {
        return res.status(400).json({ success: false, message: 'WhatsApp session is not connected. Please scan QR code first.' });
      }

      // Consent enforcement: opted-out (blacklisted) contacts are never charged or sent to.
      const optedOutPhones = await getOptedOutPhoneSet(req.user._id);
      const optedOutResults = [];
      if (optedOutPhones.size) {
        const eligible = [];
        for (const c of contacts) {
          if (optedOutPhones.has(last10Digits(c.phone))) {
            optedOutResults.push({ phone: c.phone || 'unknown', status: 'opted_out', error: 'Opted out — message not sent' });
          } else {
            eligible.push(c);
          }
        }
        contacts = eligible;
        if (!contacts.length) {
          return res.status(400).json({
            success: false,
            code: 'ALL_OPTED_OUT',
            message: 'All selected contacts have opted out. No messages were sent and no credits were charged.',
            results: optedOutResults
          });
        }
      }

      // Frequency cap: capped contacts are filtered out before any charge.
      const cappedResults = [];
      if (contacts.length) {
        const capEligible = [];
        for (const c of contacts) {
          const verdict = await checkFrequencyCap(req.user._id, c.phone);
          if (!verdict.allowed) {
            cappedResults.push({ phone: c.phone || 'unknown', status: 'capped', error: verdict.reason });
          } else {
            capEligible.push(c);
          }
        }
        contacts = capEligible;
        if (!contacts.length) {
          return res.status(400).json({
            success: false,
            code: 'ALL_CAPPED',
            message: 'All selected contacts hit the frequency cap. No messages were sent and no credits were charged.',
            results: [...optedOutResults, ...cappedResults]
          });
        }
      }

      // Charge upfront for the whole batch; refund failed/skipped at the end.
      const perMsgCost = calculateCreditsNeeded(1, buttons && buttons.length > 0 ? 'button' : (mediaUrl && messageType !== 'text' ? 'media' : 'text'));
      const totalCost = perMsgCost * contacts.length;
      const charge = await deductCredits(req.user._id, totalCost, `Bulk send to ${contacts.length} contact(s)`);
      if (!charge.ok) {
        return res.status(402).json({ success: false, message: charge.reason || 'Insufficient credits', code: 'INSUFFICIENT_CREDITS', balance: charge.balance, needed: totalCost });
      }

      console.log(`[MessageController] sendBulk START: ${contacts.length} contacts, delay=${safeDelay}ms`);

      // Resolve saved contact names for {name} personalization.
      const nameByPhone = new Map();
      try {
        const ContactModel = require('../models/Contact');
        const wanted = [...new Set(contacts.map(c => String(c.phone || '').replace(/[^0-9]/g, '').slice(-10)).filter(s => s.length === 10))];
        if (wanted.length) {
          const saved = await ContactModel.find({ userId: req.user._id, phone: { $in: wanted } }).select('phone name').lean();
          for (const s of saved) if (s.phone && s.name) nameByPhone.set(s.phone, s.name);
        }
      } catch { /* personalization falls back to payload names / empty */ }

      const sendOne = async (contact, index) => {
        const phone = formatPhoneNumber(contact.phone);
        const lastTen = phone.replace(/[^0-9]/g, '').slice(-10);
        const personalized = personalizeBulkMessage(message, contact, phone, nameByPhone);
        try {
          let result;
          if (buttons && buttons.length > 0) {
            result = await whatsappService.sendButtonMessage(sessionId, phone, personalized, buttons);
          } else if (mediaUrl && messageType !== 'text') {
            result = await whatsappService.sendMediaMessage(sessionId, phone, mediaUrl, messageType, personalized);
          } else {
            result = await whatsappService.sendTextMessage(sessionId, phone, personalized);
          }
          const waId = result?.id || '';
          const recipJid = result?.remoteJid || '';
          const msg = await Message.create({
            userId: req.user._id,
            tenantId: req.tenant?._id || req.user.tenantId,
            sessionId,
            to: phone,
            waMessageId: waId,
            recipientJid: recipJid,
            messageType: messageType || 'text',
            content: personalized,
            mediaUrl: mediaUrl || '',
            status: waId ? 'sent' : 'failed',
            sentAt: new Date()
          });
          console.log(`[MessageController] sendBulk [${index + 1}] ...${lastTen} => ${waId ? 'SENT' : 'FAILED'}`);
          return { phone, status: waId ? 'sent' : 'failed', messageId: msg._id };
        } catch (err) {
          console.error(`[MessageController] sendBulk [${index + 1}] ...${lastTen} FAILED: ${err.message}`);
          return { phone, status: 'failed', error: err.message || 'Unknown' };
        }
      };

      // Process sequentially to respect anti-ban delays and prevent race conditions
      for (let i = 0; i < contacts.length; i++) {
        await waitWhilePaused(lockKey);
        // Early abort if session disconnected
        if (i > 0 && i % CHECK_INTERVAL === 0) {
          const stillConnected = whatsappService.isSessionConnected(sessionId);
          if (!stillConnected) {
            console.log(`[MessageController] sendBulk: Session lost at contact ${i + 1}, aborting early`);
            results.push(...contacts.slice(i).map((c, idx) => ({
              phone: c.phone || 'unknown',
              status: 'skipped',
              error: 'Session disconnected during send'
            })));
            break;
          }
        }

        const result = await sendOne(contacts[i], i);
        results.push(result);

        if (io && (i + 1) % BATCH_SIZE === 0) {
          io.to('admin_room').emit('bulk:progress', {
            sent: results.filter(r => r.status === 'sent').length,
            failed: results.filter(r => r.status === 'failed').length,
            total: contacts.length
          });
        }

        if (i < contacts.length - 1) {
          await new Promise(r => setTimeout(r, safeDelay));
        }
        if ((i + 1) % 10 === 0 && i < contacts.length - 1) {
          console.log(`[MessageController] sendBulk: 10-message checkpoint, pausing 30s...`);
          await new Promise(r => setTimeout(r, 30000));
        }
      }

      const sent = results.filter(r => r.status === 'sent').length;
      const failed = results.filter(r => r.status === 'failed').length;
      const skipped = results.filter(r => r.status === 'skipped').length;
      // Refund credits for messages that did not go through.
      await refundCredits(req.user._id, (failed + skipped) * perMsgCost, `Refund: ${failed + skipped} failed/skipped bulk message(s)`);
      if (req.user.role !== 'admin') {
        results.forEach(r => { r.phone = '[Private]'; });
        optedOutResults.forEach(r => { r.phone = '[Private]'; });
        cappedResults.forEach(r => { r.phone = '[Private]'; });
      }
      console.log(`[MessageController] sendBulk DONE: sent=${sent}, failed=${failed}, optedOut=${optedOutResults.length}, total=${contacts.length}`);
      if (io) {
        io.to('admin_room').emit('bulk:completed', { sent, failed, total: contacts.length });
      }
      res.json({ success: true, results: [...results, ...optedOutResults, ...cappedResults], sent, failed, optedOut: optedOutResults.length, capped: cappedResults.length });
    } finally {
      sessionLocks.delete(lockKey);
    }
  } catch (err) {
    console.error(`[MessageController] sendBulk ERROR:`, err.message);
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

const sessionLocks = new Map();

exports.sendBulkWithImage = async (req, res) => {
  try {
    const sessionId = req.body.sessionId;
    let contacts = req.body.contacts;
    const message = req.body.message;
    const delay = parseInt(req.body.delay) || 4000;
    const safeDelay = Math.max(4000, delay);
    const mediaUrl = req.file ? `/uploads/${req.file.filename}` : '';
    const io = req.app.get('io');
    const BATCH_SIZE = 5;

    if (typeof contacts === 'string') {
      try { contacts = JSON.parse(contacts); } catch { return res.status(400).json({ success: false, message: 'Invalid contacts JSON' }); }
    }
    if (!Array.isArray(contacts) || contacts.length === 0) {
      return res.status(400).json({ success: false, message: 'Contacts required' });
    }
    if (!sessionId || !message) {
      return res.status(400).json({ success: false, message: 'sessionId and message required' });
    }

    if (req.file) {
      const allowedMimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/3gpp', 'audio/ogg', 'audio/mpeg', 'application/pdf', 'text/plain', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'];
      const maxSize = 100 * 1024 * 1024;
      if (!allowedMimes.includes(req.file.mimetype)) {
        return res.status(400).json({ success: false, message: `File type ${req.file.mimetype} is not supported. Allowed: images, videos, audio, PDF, text, PPT` });
      }
      if (req.file.size > maxSize) {
        return res.status(400).json({ success: false, message: 'File too large. Maximum size is 100MB.' });
      }
    }

    const lockKey = `bulk_${sessionId}`;
    if (sessionLocks.has(lockKey)) {
      return res.status(429).json({ success: false, message: 'Another bulk send is already in progress for this session. Please wait.' });
    }
    sessionLocks.set(lockKey, true);
    try {
      const ready = whatsappService.isSessionConnected(sessionId);
      if (!ready) {
        return res.status(400).json({ success: false, message: 'WhatsApp session is not connected. Please scan QR code first.' });
      }

      // Consent enforcement: opted-out (blacklisted) contacts are never charged or sent to.
      const optedOutPhones = await getOptedOutPhoneSet(req.user._id);
      const optedOutResults = [];
      if (optedOutPhones.size) {
        const eligible = [];
        for (const c of contacts) {
          if (optedOutPhones.has(last10Digits(c.phone))) {
            optedOutResults.push({ phone: c.phone || 'unknown', status: 'opted_out', error: 'Opted out — message not sent' });
          } else {
            eligible.push(c);
          }
        }
        contacts = eligible;
        if (!contacts.length) {
          return res.status(400).json({
            success: false,
            code: 'ALL_OPTED_OUT',
            message: 'All selected contacts have opted out. No messages were sent and no credits were charged.',
            results: optedOutResults
          });
        }
      }

      // Frequency cap: capped contacts are filtered out before any charge.
      const cappedResults = [];
      if (contacts.length) {
        const capEligible = [];
        for (const c of contacts) {
          const verdict = await checkFrequencyCap(req.user._id, c.phone);
          if (!verdict.allowed) {
            cappedResults.push({ phone: c.phone || 'unknown', status: 'capped', error: verdict.reason });
          } else {
            capEligible.push(c);
          }
        }
        contacts = capEligible;
        if (!contacts.length) {
          return res.status(400).json({
            success: false,
            code: 'ALL_CAPPED',
            message: 'All selected contacts hit the frequency cap. No messages were sent and no credits were charged.',
            results: [...optedOutResults, ...cappedResults]
          });
        }
      }

      const perMsgCost = mediaUrl ? 2 : 1;
      const charge = await deductCredits(req.user._id, perMsgCost * contacts.length, `Bulk image send to ${contacts.length} contact(s)`);
      if (!charge.ok) {
        return res.status(402).json({ success: false, message: charge.reason || 'Insufficient credits', code: 'INSUFFICIENT_CREDITS', balance: charge.balance, needed: perMsgCost * contacts.length });
      }

      // Resolve saved contact names for {name} personalization.
      const nameByPhone = new Map();
      try {
        const ContactModel = require('../models/Contact');
        const wanted = [...new Set(contacts.map(c => String(c.phone || '').replace(/[^0-9]/g, '').slice(-10)).filter(s => s.length === 10))];
        if (wanted.length) {
          const saved = await ContactModel.find({ userId: req.user._id, phone: { $in: wanted } }).select('phone name').lean();
          for (const s of saved) if (s.phone && s.name) nameByPhone.set(s.phone, s.name);
        }
      } catch { /* personalization falls back to payload names / empty */ }

      const sendOne = async (contact) => {
        const phone = formatPhoneNumber(contact.phone);
        const personalized = personalizeBulkMessage(message, contact, phone, nameByPhone);
        let result;
        if (mediaUrl) {
          result = await whatsappService.sendMediaMessage(sessionId, phone, mediaUrl, 'image', personalized);
        } else {
          result = await whatsappService.sendTextMessage(sessionId, phone, personalized);
        }
        const waId = result?.id || '';
        const recipJid = result?.remoteJid || '';
        const msg = await Message.create({
          userId: req.user._id,
          tenantId: req.tenant?._id || req.user.tenantId,
          sessionId,
          to: phone,
          waMessageId: waId,
          recipientJid: recipJid,
          messageType: mediaUrl ? 'image' : 'text',
          content: personalized,
          mediaUrl: mediaUrl || '',
          status: waId ? 'sent' : 'failed',
          sentAt: new Date()
        });
        return { phone, status: waId ? 'sent' : 'failed', messageId: msg._id };
      };

      const results = [];
      for (let i = 0; i < contacts.length; i++) {
        await waitWhilePaused(lockKey);
        if (i > 0 && i % 5 === 0) {
          const stillConnected = whatsappService.isSessionConnected(sessionId);
          if (!stillConnected) {
            results.push(...contacts.slice(i).map(c => ({ phone: c.phone || 'unknown', status: 'skipped', error: 'Session disconnected during send' })));
            break;
          }
        }

        const contact = contacts[i];
        try {
          const result = await sendOne(contact);
          results.push(result);
        } catch (err) {
          results.push({ phone: contact.phone, status: 'failed', error: err.message || 'Unknown' });
        }

        if (io && (i + 1) % BATCH_SIZE === 0) {
          io.to('admin_room').emit('bulk:progress', {
            sent: results.filter(r => r.status === 'sent').length,
            failed: results.filter(r => r.status === 'failed').length,
            total: contacts.length
          });
        }
        if (i < contacts.length - 1) {
          await new Promise(r => setTimeout(r, safeDelay));
        }
        if ((i + 1) % 10 === 0 && i < contacts.length - 1) {
          await new Promise(r => setTimeout(r, 30000));
        }
      }

      if (req.user.role !== 'admin') {
        results.forEach(r => { r.phone = '[Private]'; });
        optedOutResults.forEach(r => { r.phone = '[Private]'; });
        cappedResults.forEach(r => { r.phone = '[Private]'; });
      }
      const sent = results.filter(r => r.status === 'sent').length;
      const failed = results.filter(r => r.status === 'failed').length;
      if (io) {
        io.to('admin_room').emit('bulk:completed', { sent, failed, total: contacts.length });
      }
      res.json({ success: true, results: [...results, ...optedOutResults, ...cappedResults], sent, failed, optedOut: optedOutResults.length, capped: cappedResults.length });
    } finally {
      sessionLocks.delete(lockKey);
    }
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getMessages = async (req, res) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { userId: req.user._id };
    // Optional filters (shared with exportMessages): status, type, campaignId, contactId, from, to, search
    const status = String(req.query.status || '').trim().toLowerCase();
    if (['queued', 'sent', 'delivered', 'failed', 'read', 'received'].includes(status)) filter.status = status;
    const type = String(req.query.type || '').trim().toLowerCase();
    if (['text', 'image', 'video', 'document', 'audio', 'button'].includes(type)) filter.messageType = type;
    if (req.query.campaignId && mongoose.Types.ObjectId.isValid(String(req.query.campaignId))) filter.campaignId = req.query.campaignId;
    if (req.query.contactId && mongoose.Types.ObjectId.isValid(String(req.query.contactId))) filter.contactId = req.query.contactId;
    const fromDate = req.query.from ? new Date(req.query.from) : null;
    const toDate = req.query.to ? new Date(req.query.to) : null;
    if ((fromDate && !isNaN(fromDate)) || (toDate && !isNaN(toDate))) {
      filter.createdAt = {};
      if (fromDate && !isNaN(fromDate)) filter.createdAt.$gte = fromDate;
      if (toDate && !isNaN(toDate)) filter.createdAt.$lte = toDate;
    }
    const searchTerm = String(req.query.search || '').trim();
    if (searchTerm) {
      const rx = new RegExp(searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ to: rx }, { content: rx }];
    }
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const messages = await Message.find(filter)
      .populate('campaignId', 'name')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);
    
    if (req.user.role === 'admin') {
      const adminId = req.user._id.toString();
      const sanitizedMessages = messages.map(msg => {
        const msgObj = msg.toObject ? msg.toObject() : { ...msg };
        
        if (msgObj.userId?.toString() !== adminId) {
          msgObj.content = '[Private Message]';
          msgObj.mediaUrl = '';
          msgObj.waMessageId = '';
          msgObj.recipientJid = '';
          msgObj.to = '[Private]';
        }
        
        return msgObj;
      });
      
      const total = await Message.countDocuments(filter);
      res.json({
        success: true,
        messages: sanitizedMessages,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) }
      });
    } else {
      const total = await Message.countDocuments(filter);
      console.log(`getMessages: found ${messages.length} messages, total=${total}`);
      res.json({
        success: true,
        messages,
        pagination: { page, limit, total, pages: Math.ceil(total / limit) }
      });
    }
  } catch (err) {
    console.error('Error in getMessages:', err);
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

// GET /messages/export — real DB export (CSV/XLSX) with status/type/campaign/contact/date/search filters.
const escapeCsvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@|]/.test(s)) s = "'" + s; // spreadsheet formula-injection guard
  return `"${s.replace(/"/g, '""')}"`;
};

exports.exportMessages = async (req, res) => {
  try {
    const format = ['xlsx', 'json'].includes(String(req.query.format || 'csv').toLowerCase())
      ? String(req.query.format).toLowerCase()
      : 'csv';
    const isAdminUser = ['admin', 'super_admin'].includes(req.user.role);
    const filter = isAdminUser ? {} : { userId: req.user._id };

    const status = String(req.query.status || '').trim().toLowerCase();
    if (['queued', 'sent', 'delivered', 'failed', 'read', 'received'].includes(status)) filter.status = status;
    const type = String(req.query.type || '').trim().toLowerCase();
    if (['text', 'image', 'video', 'document', 'audio', 'button'].includes(type)) filter.messageType = type;
    if (req.query.campaignId && mongoose.Types.ObjectId.isValid(String(req.query.campaignId))) filter.campaignId = req.query.campaignId;
    if (req.query.contactId && mongoose.Types.ObjectId.isValid(String(req.query.contactId))) filter.contactId = req.query.contactId;
    const fromDate = req.query.from ? new Date(req.query.from) : null;
    const toDate = req.query.to ? new Date(req.query.to) : null;
    if ((fromDate && !isNaN(fromDate)) || (toDate && !isNaN(toDate))) {
      filter.createdAt = {};
      if (fromDate && !isNaN(fromDate)) filter.createdAt.$gte = fromDate;
      if (toDate && !isNaN(toDate)) filter.createdAt.$lte = toDate;
    }
    const searchTerm = String(req.query.search || '').trim();
    if (searchTerm) {
      const rx = new RegExp(searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ to: rx }, { content: rx }];
    }

    const MAX_EXPORT = 50000;
    const messages = await Message.find(filter)
      .populate('campaignId', 'name')
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT)
      .lean();

    if (!messages.length) {
      return res.status(404).json({ success: false, message: 'No messages found for the selected filters' });
    }

    const adminId = req.user._id.toString();
    const fmtDate = (d) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 19) : '');

    // Contact names for the "Contact Name" column: resolved from the Contact
    // collection by phone, scoped like the message list (admins get all
    // contacts in scope, users only their own).
    const phones = [...new Set(messages.map((m) => m.to).filter(Boolean))];
    const nameByPhone = new Map();
    if (phones.length) {
      try {
        const Contact = require('../models/Contact');
        const scope = isAdminUser ? { phone: { $in: phones } } : { userId: req.user._id, phone: { $in: phones } };
        const contacts = await Contact.find(scope).select('phone name').lean();
        for (const c of contacts) if (c.name) nameByPhone.set(c.phone, c.name);
      } catch { /* contact name is best-effort */ }
    }

    const rows = messages.map((m) => {
      const isOtherUser = isAdminUser && String(m.userId) !== adminId;
      const ts = m.createdAt ? new Date(m.createdAt) : null;
      return {
        'Message ID': String(m._id || ''),
        'Contact Name': isOtherUser ? '[Private]' : (nameByPhone.get(m.to) || ''),
        'Phone Number': isOtherUser ? '[Private]' : (m.to || ''),
        'Message Content': isOtherUser ? '[Private Message]' : (m.content || ''),
        Channel: m.messageType || 'text',
        'Campaign Name': m.campaignId?.name || '',
        'Sending Date': ts ? ts.toISOString().slice(0, 10) : '',
        'Sending Time': ts ? ts.toISOString().slice(11, 19) : '',
        'Delivery Status': m.status || '',
        'Provider Message ID': isOtherUser ? '' : (m.waMessageId || ''),
        'Error Details': m.statusReason || '',
        'Media URL': isOtherUser ? '' : (m.mediaUrl || ''),
        'Sent At': fmtDate(m.sentAt),
        'Delivered At': fmtDate(m.deliveredAt),
        'Read At': fmtDate(m.readAt)
      };
    });

    const filenameBase = `Messages_Export_${new Date().toISOString().slice(0, 10)}`;
    res.setHeader('X-Export-Count', String(rows.length));

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename=${filenameBase}.json`);
      return res.send(JSON.stringify({ success: true, count: rows.length, messages: rows }, null, 2));
    }

    if (format === 'xlsx') {
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Messages');
      const headers = Object.keys(rows[0]);
      ws.columns = headers.map((key) => ({ header: key, key, width: Math.min(Math.max(key.length + 4, 14), 60) }));
      // Excel cell hard limit is 32767 chars; truncate only beyond that.
      ws.addRows(rows.map((r) => {
        const out = { ...r };
        if (typeof out['Message Content'] === 'string' && out['Message Content'].length > 32000) out['Message Content'] = out['Message Content'].slice(0, 32000);
        return out;
      }));
      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename=${filenameBase}.xlsx`);
      return res.send(buf);
    }

    const header = Object.keys(rows[0]).map(escapeCsvCell).join(',');
    const body = rows.map((r) => Object.values(r).map(escapeCsvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=${filenameBase}.csv`);
    return res.send('﻿' + header + '\r\n' + body);
  } catch (err) {
    console.error('[ExportMessages] error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
    }
  }
};

exports.sendCloudTemplateBatch = async (req, res) => {
  try {
    const {
      contacts,
      templateName,
      languageCode,
      components,
      batchSize,
      batchDelayMs,
      dailyLimit,
      confirmOptIn
    } = req.body;

    if (confirmOptIn !== true) {
      return res.status(400).json({
        success: false,
        message: 'confirmOptIn=true is required. Send only to users who gave WhatsApp opt-in permission.'
      });
    }

    if (!Array.isArray(contacts) || contacts.length === 0) {
      return res.status(400).json({ success: false, message: 'contacts array is required' });
    }

    if (!templateName || typeof templateName !== 'string') {
      return res.status(400).json({ success: false, message: 'templateName is required' });
    }

    // Cloud API sends cost credits too — check balance before starting the job.
    const { checkBalance } = require('../utils/credits');
    const balance = await checkBalance(req.user._id, contacts.length);
    if (!balance.ok) {
      return res.status(402).json({ success: false, message: balance.reason || 'Insufficient credits', code: 'INSUFFICIENT_CREDITS', balance: balance.balance, needed: contacts.length });
    }

    // Frequency cap: capped contacts are excluded from the batch (reported,
    // never sent, never charged).
    const cappedResults = [];
    const eligibleContacts = [];
    for (const c of contacts) {
      const verdict = await checkFrequencyCap(req.user._id, c.phone || c);
      if (!verdict.allowed) {
        cappedResults.push({ phone: typeof c === 'string' ? c : c.phone, status: 'capped', error: verdict.reason });
      } else {
        eligibleContacts.push(c);
      }
    }
    if (!eligibleContacts.length) {
      return res.status(400).json({
        success: false,
        code: 'ALL_CAPPED',
        message: 'All selected contacts hit the frequency cap. No messages were sent.',
        results: cappedResults
      });
    }

    const job = whatsappCloudService.startTemplateBatch({
      user: req.user,
      tenantId: req.tenant?._id || req.user.tenantId,
      contacts: eligibleContacts,
      templateName,
      languageCode,
      components,
      batchSize,
      batchDelayMs,
      dailyLimit
    });

    res.status(202).json({
      success: true,
      message: 'WhatsApp Cloud API batch job started',
      job,
      capped: cappedResults.length,
      cappedResults
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getCloudBatchStatus = async (req, res) => {
  try {
    const job = whatsappCloudService.getJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Batch job not found or expired' });
    }
    res.json({ success: true, job });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.cancelCloudBatch = async (req, res) => {
  try {
    const job = whatsappCloudService.cancelJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Batch job not found or expired' });
    }
    res.json({ success: true, job });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateMessageStatus = async (req, res) => {
  try {
    const ALLOWED_STATUSES = ['sent', 'delivered', 'read', 'failed'];
    if (!ALLOWED_STATUSES.includes(req.body.status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    const filter = req.user.role === 'admin' || req.user.role === 'super_admin'
      ? { _id: req.params.id }
      : { _id: req.params.id, userId: req.user._id };
    const msg = await Message.findOneAndUpdate(
      filter,
      { status: req.body.status, deliveredAt: req.body.status === 'delivered' ? new Date() : undefined },
      { new: true }
    );
    if (!msg) return res.status(404).json({ success: false, message: 'Message not found' });
    res.json({ success: true, message: msg });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getDailyStats = async (req, res) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { userId: req.user._id };
    const stats = await Message.aggregate([
      { $match: filter },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
      { $limit: 30 }
    ]);
    res.json({ success: true, stats: stats.map(s => ({ date: s._id, count: s.count })) });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getUserStats = async (req, res) => {
  try {
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    if (!isAdmin && req.params.userId && req.params.userId !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied. You can only view your own stats.' });
    }
    const targetUserId = isAdmin ? (req.params.userId || req.user._id) : req.user._id;
    const stats = await Message.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(targetUserId), tenantId: req.tenant._id } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    res.json({ success: true, stats: stats.map(s => ({ status: s._id, count: s.count })) });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.getMessage = async (req, res) => {
  try {
    const msg = await Message.findById(req.params.id).populate('campaignId', 'name');
    if (!msg) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }
    res.json({ success: true, message: msg });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};
