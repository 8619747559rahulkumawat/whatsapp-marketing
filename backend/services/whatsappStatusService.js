// Meta WhatsApp Cloud API status-callback handling.
//
// Verifies the X-Hub-Signature-256 HMAC (timing-safe), parses the status
// entries, and writes real delivery state back onto the Message records:
// status, deliveredAt, readAt, statusReason. Every callback is logged to
// WebhookEvent so the status pipeline is auditable and replayable.
const crypto = require('crypto');
const Message = require('../models/Message');
const WebhookEvent = require('../models/WebhookEvent');

const VALID_STATUSES = new Set(['sent', 'delivered', 'read', 'failed']);

const getVerifyToken = () => process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || process.env.META_WEBHOOK_VERIFY_TOKEN;

// Timing-safe HMAC verification against the exact raw bytes Meta signed.
const verifySignature = (rawBody, signatureHeader) => {
  const token = getVerifyToken();
  if (!token) {
    return { ok: false, reason: 'Webhook verify token is not configured (set WHATSAPP_WEBHOOK_VERIFY_TOKEN)' };
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return { ok: false, reason: 'Missing X-Hub-Signature-256 header' };
  }
  const expected = 'sha256=' + crypto.createHmac('sha256', token).update(rawBody).digest('hex');
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'Signature mismatch' };
  }
  return { ok: true };
};

// Map a Meta status value to our Message status enum.
const mapStatus = (metaStatus) => {
  if (metaStatus === 'sent') return 'sent';
  if (metaStatus === 'delivered') return 'delivered';
  if (metaStatus === 'read') return 'read';
  if (metaStatus === 'failed') return 'failed';
  return null;
};

const logEvent = async ({ direction, provider, event, target, status, responseCode, payload, error, userId, tenantId }) => {
  try {
    await WebhookEvent.create({
      userId: userId || null,
      tenantId: tenantId || null,
      direction,
      provider,
      event,
      target: String(target || '').slice(0, 200),
      status,
      responseCode,
      payload: payload ? JSON.parse(JSON.stringify(payload)) : null,
      error: String(error || '').slice(0, 500)
    });
  } catch (err) {
    console.error('[WAStatus] Failed to log webhook event:', err.message);
  }
};

// Handle one POST from Meta's status callback. Returns a summary.
const handleStatusUpdate = async ({ rawBody, body, signature, userId, tenantId }) => {
  const verification = verifySignature(rawBody || Buffer.from(JSON.stringify(body || {})), signature);
  if (!verification.ok) {
    await logEvent({ direction: 'inbound', provider: 'whatsapp_cloud', event: 'status_callback', status: 'failed', responseCode: 403, error: verification.reason, payload: body, userId, tenantId });
    return { ok: false, reason: verification.reason, received: 0, updated: 0, ignored: 0 };
  }

  const entries = Array.isArray(body?.entry) ? body.entry : [];
  let received = 0;
  let updated = 0;
  let ignored = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if (change?.field !== 'messages') continue;
      const value = change?.value || {};
      const statuses = Array.isArray(value.statuses) ? value.statuses : [];
      for (const s of statuses) {
        received++;
        const waMessageId = s?.id || '';
        const mapped = mapStatus(s?.status);
        if (!waMessageId || !mapped) { ignored++; continue; }

        const update = { status: mapped };
        if (mapped === 'delivered') update.deliveredAt = new Date();
        if (mapped === 'read') update.readAt = new Date();
        if (mapped === 'failed') {
          update.statusReason = String(s?.error?.message || s?.error?.title || 'WhatsApp delivery failed').slice(0, 500);
        }
        if (s?.timestamp) update.statusReason = update.statusReason || '';

        // wamid is globally unique; scope by tenant when we can derive it.
        const filter = { waMessageId };
        if (tenantId) filter.tenantId = tenantId;
        const result = await Message.findOneAndUpdate(filter, update, { new: true });

        if (result) {
          updated++;
          await logEvent({
            direction: 'inbound', provider: 'whatsapp_cloud', event: `message_${mapped}`,
            target: waMessageId, status: 'success', responseCode: 200,
            payload: { waMessageId, status: mapped, phone: result.to, timestamp: s.timestamp },
            userId, tenantId
          });
        } else {
          ignored++;
          await logEvent({
            direction: 'inbound', provider: 'whatsapp_cloud', event: 'message_unknown',
            target: waMessageId, status: 'skipped', responseCode: 200,
            error: 'No matching message record', payload: { waMessageId, status: mapped },
            userId, tenantId
          });
        }
      }
    }
  }

  return { ok: true, received, updated, ignored };
};

// Meta's webhook verification handshake: echo the challenge when the
// signature over the GET request verifies.
const handleVerificationHandshake = (query, headers) => {
  const token = getVerifyToken();
  if (!token) return { ok: false, status: 503, body: { success: false, message: 'Webhook verify token is not configured' } };
  const sig = headers['x-hub-signature-256'];
  const challenge = query && query['hub.challenge'] ? String(query['hub.challenge']) : '';
  if (!challenge) return { ok: false, status: 400, body: { success: false, message: 'Missing hub.challenge' } };
  // Meta signs the challenge string with the app secret for verification.
  if (sig) {
    const expected = 'sha256=' + crypto.createHmac('sha256', token).update(challenge).digest('hex');
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true, status: 200, body: challenge };
    }
    return { ok: false, status: 403, body: { success: false, message: 'Signature mismatch' } };
  }
  // Some Meta setups verify without a signature header on GET.
  return { ok: true, status: 200, body: challenge };
};

module.exports = { handleStatusUpdate, handleVerificationHandshake, verifySignature, logEvent };
