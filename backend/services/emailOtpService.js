const crypto = require('crypto');
const EmailOtp = require('../models/EmailOtp');
const emailService = require('./emailService');

const OTP_TTL_MS = 10 * 60 * 1000; // codes live for 10 minutes
const RESEND_COOLDOWN_MS = 60 * 1000; // one new code per minute per email
const MAX_CODES_PER_HOUR = 5;
const MAX_VERIFY_ATTEMPTS = 5;

// Temporary/disposable inbox domains. Even with OTP, these inboxes are
// public throwaway boxes — a "real email only" signup must reject them.
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamailblock.com', 'guerrillamail.info',
  'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmailo.com', 'tempail.com',
  '10minutemail.com', '10minutemail.net', '10minutemail.org', 'yopmail.com',
  'throwaway.email', 'trashmail.com', 'trashmail.net', 'fakeinbox.com', 'maildrop.cc',
  'mintemail.com', 'disposableemail.com', 'getnada.com', 'mohmal.com', 'emailondeck.com',
  'burnermail.io', 'spamgourmet.com', 'mytemp.email', 'tempinbox.com', 'mailnesia.com',
  'discard.email', 'inboxalias.com', 'luxusmail.com', 'notsharingmy.info'
]);

const httpError = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });

const normalizeEmail = (email) => String(email || '').trim().toLowerCase();

const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(email));

const isDisposableEmail = (email) => {
  const domain = normalizeEmail(email).split('@')[1] || '';
  if (!domain) return false;
  for (const d of DISPOSABLE_DOMAINS) {
    if (domain === d || domain.endsWith(`.${d}`)) return true;
  }
  return false;
};

// Same condition emailService uses before it can actually send mail.
const isSmtpConfigured = () => !!(
  process.env.BREVO_API_KEY ||
  (process.env.MAILJET_API_KEY && process.env.MAILJET_API_SECRET) ||
  (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
);

const generateOtpCode = () => String(crypto.randomInt(100000, 1000000));

const hashOtp = (email, purpose, code) =>
  crypto.createHash('sha256').update(`${normalizeEmail(email)}:${purpose}:${code}:${process.env.JWT_SECRET || ''}`).digest('hex');

const findLatestOtp = async (email, purpose) =>
  EmailOtp.findOne({ email: normalizeEmail(email), purpose }).sort({ createdAt: -1 });

const requestOtp = async (emailInput, purpose = 'register') => {
  const email = normalizeEmail(emailInput);

  const latest = await findLatestOtp(email, purpose);
  if (latest && Date.now() - new Date(latest.createdAt).getTime() < RESEND_COOLDOWN_MS) {
    throw httpError(429, 'Please wait 60 seconds before requesting another code.', 'OTP_COOLDOWN');
  }

  const recentCount = await EmailOtp.countDocuments({
    email, purpose, createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) }
  });
  if (recentCount >= MAX_CODES_PER_HOUR) {
    throw httpError(429, 'Too many codes requested for this email. Please try again in an hour.', 'OTP_LIMIT');
  }

  const code = generateOtpCode();
  await EmailOtp.deleteMany({ email, purpose });
  const doc = await EmailOtp.create({
    email,
    purpose,
    codeHash: hashOtp(email, purpose, code),
    expiresAt: new Date(Date.now() + OTP_TTL_MS)
  });

  const result = await emailService.sendEmail({
    to: email,
    subject: 'Your RSendix.pro verification code',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #fff; padding: 40px; border-radius: 16px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #a855f7; font-size: 24px;">RSendix.pro</h1>
        </div>
        <p style="color: #d1d5db; font-size: 16px;">Hello,</p>
        <p style="color: #d1d5db; font-size: 14px;">Your verification code to create your account is:</p>
        <div style="background: rgba(168, 85, 247, 0.1); border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 12px; padding: 24px; margin: 24px 0; text-align: center;">
          <span style="font-size: 36px; font-weight: bold; letter-spacing: 8px; color: #fff;">${code}</span>
        </div>
        <p style="color: #9ca3af; font-size: 13px;">This code is valid for 10 minutes. Please do not share it with anyone.</p>
        <p style="color: #6b7280; font-size: 12px; margin-top: 32px; text-align: center;">You received this email because someone tried to register on RSendix.pro with this email address.</p>
      </div>
    `
  });

  if (!result || !result.success) {
    await EmailOtp.deleteOne({ _id: doc._id }).catch(() => {});
    throw httpError(503, 'Could not send the verification email right now. Please try again later.', 'OTP_SEND_FAILED');
  }

  return { expiresInMinutes: 10, resendAfterSeconds: 60 };
};

// consume=false is used by the verify-step endpoint (check the code before
// showing the password fields); register always consumes on success.
const verifyOtp = async (emailInput, codeInput, purpose = 'register', { consume = true } = {}) => {
  const email = normalizeEmail(emailInput);
  const code = String(codeInput || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: 'Please enter the 6-digit code sent to your email.' };
  }

  const doc = await findLatestOtp(email, purpose);
  if (!doc) {
    return { ok: false, error: 'No verification code found for this email. Please request a new code.' };
  }
  if (new Date(doc.expiresAt).getTime() < Date.now()) {
    await EmailOtp.deleteOne({ _id: doc._id }).catch(() => {});
    return { ok: false, error: 'This code has expired. Please request a new code.' };
  }
  if ((doc.attempts || 0) >= MAX_VERIFY_ATTEMPTS) {
    await EmailOtp.deleteOne({ _id: doc._id }).catch(() => {});
    return { ok: false, error: 'Too many wrong attempts. Please request a new code.' };
  }

  const expected = Buffer.from(hashOtp(email, purpose, code));
  const actual = Buffer.from(String(doc.codeHash || ''));
  const matches = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

  if (!matches) {
    doc.attempts = (doc.attempts || 0) + 1;
    if (typeof doc.save === 'function') await doc.save();
    const left = MAX_VERIFY_ATTEMPTS - doc.attempts;
    return {
      ok: false,
      error: left > 0 ? `Incorrect code. ${left} attempt(s) left.` : 'Incorrect code. Please request a new code.'
    };
  }

  if (consume) {
    await EmailOtp.deleteOne({ _id: doc._id }).catch(() => {});
  }
  return { ok: true };
};

exports.isSmtpConfigured = isSmtpConfigured;
exports.normalizeEmail = normalizeEmail;
exports.isValidEmail = isValidEmail;
exports.isDisposableEmail = isDisposableEmail;
exports.generateOtpCode = generateOtpCode;
exports.hashOtp = hashOtp;
exports.requestOtp = requestOtp;
exports.verifyOtp = verifyOtp;
exports.OTP_TTL_MS = OTP_TTL_MS;
exports.RESEND_COOLDOWN_MS = RESEND_COOLDOWN_MS;
exports.MAX_VERIFY_ATTEMPTS = MAX_VERIFY_ATTEMPTS;
