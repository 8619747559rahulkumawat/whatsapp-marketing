// Meta WhatsApp Cloud API status callbacks. Mounted at /api/webhooks/whatsapp.
// GET handles the verification handshake; POST receives delivery/read/failed
// status updates. Signature verification is mandatory and timing-safe.
const express = require('express');
const router = express.Router();
const { handleStatusUpdate, handleVerificationHandshake } = require('../services/whatsappStatusService');

router.get('/', (req, res) => {
  const result = handleVerificationHandshake(req.query, req.headers);
  res.status(result.status).type('text/plain').send(result.ok ? result.body : JSON.stringify(result.body));
});

router.post('/', async (req, res) => {
  try {
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const summary = await handleStatusUpdate({
      rawBody,
      body: req.body,
      signature: req.headers['x-hub-signature-256'],
      userId: null,
      tenantId: null
    });
    res.status(summary.ok ? 200 : 403).json(summary);
  } catch (err) {
    console.error('[WAStatus] Callback error:', err.message);
    res.status(500).json({ success: false, message: 'Status callback processing failed' });
  }
});

module.exports = router;
