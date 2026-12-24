const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Stable encryption key loader.
 *
 * Problem fixed: previously a random key was generated on every restart,
 * making all previously encrypted data (e.g. SendGrid API keys in Settings)
 * permanently unreadable.
 *
 * Resolution order:
 *  1. EMAIL_ENCRYPTION_KEY env var (recommended for production)
 *  2. Key file on disk (ENCRYPTION_KEY_FILE or backend/.encryption-key)
 *     - auto-generated once, persisted with 0600 perms, reused on restart
 *  3. In production, if neither works -> fatal exit with clear message
 */
function loadEncryptionKey() {
  const fromEnv = process.env.EMAIL_ENCRYPTION_KEY;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();

  const keyFile = process.env.ENCRYPTION_KEY_FILE
    ? path.resolve(process.env.ENCRYPTION_KEY_FILE)
    : path.join(__dirname, '..', '.encryption-key');

  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing) {
        console.warn('[Encryption] EMAIL_ENCRYPTION_KEY not set; using persisted key file. Set the env var in production.');
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    console.warn(
      '[Encryption] EMAIL_ENCRYPTION_KEY not set; generated a persistent key file at ' +
      keyFile + '. Set EMAIL_ENCRYPTION_KEY in production for stability across deploys.'
    );
    return generated;
  } catch (err) {
    if (process.env.NODE_ENV === 'production') {
      console.error('[Encryption] FATAL: EMAIL_ENCRYPTION_KEY is not set and key file is not writable:', err.message);
      process.exit(1);
    }
    console.warn('[Encryption] WARNING: EMAIL_ENCRYPTION_KEY not set and key file unavailable; using ephemeral key:', err.message);
    return crypto.randomBytes(32).toString('hex');
  }
}

const ENCRYPTION_KEY = loadEncryptionKey();

/**
 * Derive a 32-byte AES key. Keeps the historical derivation
 * (first 32 chars as ASCII bytes) so previously encrypted
 * data remains readable after this fix.
 */
function deriveKey() {
  return Buffer.from(ENCRYPTION_KEY.padEnd(32).slice(0, 32));
}

function encrypt(text) {
  if (!text) return text;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', deriveKey(), iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return iv.toString('hex') + ':' + encrypted;
}

function decrypt(text) {
  if (!text || !text.includes(':')) return text;
  try {
    const parts = text.split(':');
    const iv = Buffer.from(parts.shift(), 'hex');
    const encryptedText = parts.join(':');
    const decipher = crypto.createDecipheriv('aes-256-cbc', deriveKey(), iv);
    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return text;
  }
}

module.exports = { ENCRYPTION_KEY, encrypt, decrypt };
