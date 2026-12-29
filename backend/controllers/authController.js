const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const { generateApiKey } = require('../utils/helpers');
const { sendEmail } = require('../services/emailService');
const emailOtpService = require('../services/emailOtpService');
const firebaseTokenService = require('../services/firebaseTokenService');

const loginAttempts = new Map();

const generateToken = (user) => {
  return jwt.sign(
    { id: user._id, role: user.role, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
};

/** Set the JWT as an httpOnly cookie (XSS cannot steal it). */
const setAuthCookie = (res, token) => {
  const maxAge = 7 * 24 * 60 * 60 * 1000;
  res.cookie('token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge,
    path: '/'
  });
};

const clearAuthCookie = (res) => {
  res.clearCookie('token', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
};

/** Strong password policy shared by register + change-password. */
const validatePasswordStrength = (password) => {
  if (!password || password.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Z]/.test(password)) return 'Password must contain an uppercase letter';
  if (!/[a-z]/.test(password)) return 'Password must contain a lowercase letter';
  if (!/[0-9]/.test(password)) return 'Password must contain a number';
  return null;
};

const generatePassword = (length = 12) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@#$&';
  return Array.from(crypto.randomBytes(length))
    .map(b => chars[b % chars.length])
    .join('');
};

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password required' });
    }

    const ip = req.ip || req.connection.remoteAddress;
    const attemptKey = `${email.toLowerCase()}:${ip}`;
    const now = Date.now();
    const attemptData = loginAttempts.get(attemptKey) || { count: 0, firstAttempt: now, lockedUntil: 0 };
    if (attemptData.lockedUntil > now) {
      const remaining = Math.ceil((attemptData.lockedUntil - now) / 1000);
      return res.status(429).json({ success: false, message: `Too many attempts. Try again in ${remaining}s` });
    }
    if (attemptData.count >= 5 && attemptData.count < 10) {
      attemptData.lockedUntil = now + 30000;
      loginAttempts.set(attemptKey, attemptData);
      return res.status(429).json({ success: false, message: 'Too many attempts. Try again in 30s' });
    }

    const user = await User.findOne({ email: email.toLowerCase() }).populate('tenantId');
    if (!user) {
      loginAttempts.set(attemptKey, { count: attemptData.count + 1, firstAttempt: attemptData.firstAttempt, lockedUntil: 0 });
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
    if (!user.isActive) {
      return res.status(403).json({ success: false, message: 'Account deactivated' });
    }
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      loginAttempts.set(attemptKey, { count: attemptData.count + 1, firstAttempt: attemptData.firstAttempt, lockedUntil: 0 });
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    loginAttempts.delete(attemptKey);
    user.lastLogin = new Date();
    await user.save();
    const token = generateToken(user);
    setAuthCookie(res, token);
    res.json({
      success: true,
      // Token is also set as an httpOnly cookie; the body copy exists only
      // for non-browser API clients. The web frontend uses the cookie.
      token,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        businessName: user.businessName,
        role: user.role,
        credits: user.credits,
        totalCreditsUsed: user.totalCreditsUsed,
        isActive: user.isActive,
        mustChangePassword: !!user.mustChangePassword,
        plan: user.tenantId?.plan || 'free',
        planStatus: user.tenantId?.status || 'active'
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

const otpErrorResponse = (res, err) => {
  const status = err.statusCode || 500;
  return res.status(status).json({
    success: false,
    ...(err.code ? { code: err.code } : {}),
    message: status < 500 ? err.message : (process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message)
  });
};

/**
 * Step 1 of signup: email a 6-digit verification code to a real address.
 * When SMTP is not configured yet the frontend falls back to direct
 * registration (code OTP_NOT_CONFIGURED) so signups are never blocked by
 * a missing mail setup — OTP enforcement turns on automatically once the
 * admin adds SMTP env vars on the server.
 */
exports.sendOtp = async (req, res) => {
  try {
    const email = emailOtpService.normalizeEmail(req.body?.email);
    if (!emailOtpService.isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    if (emailOtpService.isDisposableEmail(email)) {
      return res.status(400).json({ success: false, message: 'Temporary/disposable emails are not allowed. Please use a real email address.' });
    }
    if (!emailOtpService.isSmtpConfigured()) {
      return res.status(503).json({ success: false, code: 'OTP_NOT_CONFIGURED', message: 'Email verification is not set up yet. You can register directly.' });
    }
    const exists = await User.findOne({ email });
    if (exists) {
      return res.status(400).json({ success: false, message: 'Email already registered. Please login.' });
    }
    const result = await emailOtpService.requestOtp(email, 'register');
    return res.json({ success: true, message: 'Verification code sent to your email', ...result });
  } catch (err) {
    return otpErrorResponse(res, err);
  }
};

/** Step 2a: check the code without consuming it (register consumes it). */
exports.verifyOtp = async (req, res) => {
  try {
    const email = emailOtpService.normalizeEmail(req.body?.email);
    if (!emailOtpService.isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    const result = await emailOtpService.verifyOtp(email, req.body?.otp, 'register', { consume: false });
    if (!result.ok) {
      return res.status(400).json({ success: false, message: result.error });
    }
    return res.json({ success: true, message: 'Email verified' });
  } catch (err) {
    return otpErrorResponse(res, err);
  }
};

exports.register = async (req, res) => {
  try {
    const { name, phone, businessName, password, otp, verificationCode } = req.body;
    const email = emailOtpService.normalizeEmail(req.body.email);
    if (!name || !email) {
      return res.status(400).json({ success: false, message: 'Name and email required' });
    }
    if (!emailOtpService.isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    if (emailOtpService.isDisposableEmail(email)) {
      return res.status(400).json({ success: false, message: 'Temporary/disposable emails are not allowed. Please use a real email address.' });
    }
    // Real-email enforcement: when SMTP is configured, a verified code is
    // mandatory (fake addresses never receive it). Without SMTP the signup
    // still works (format + disposable checks above) so registrations are
    // never blocked by a missing mail setup.
    if (emailOtpService.isSmtpConfigured()) {
      const otpCode = String(otp || verificationCode || '').trim();
      if (!otpCode) {
        return res.status(400).json({ success: false, message: 'Email verification code is required. Please enter the code sent to your email.' });
      }
      const otpResult = await emailOtpService.verifyOtp(email, otpCode, 'register', { consume: true });
      if (!otpResult.ok) {
        return res.status(400).json({ success: false, message: otpResult.error });
      }
    }
    if (password) {
      const strengthError = validatePasswordStrength(password);
      if (strengthError) {
        return res.status(400).json({ success: false, message: strengthError });
      }
    }
    const exists = await User.findOne({ email });
    if (exists) {
      return res.status(400).json({ success: false, message: 'Email already registered' });
    }
    const Setting = require('../models/Setting');
    const regSetting = await Setting.findOne({ key: 'registrationOpen' });
    if (regSetting && regSetting.value === false) {
      return res.status(403).json({ success: false, message: 'Registration closed' });
    }
    const defaultCreditsSetting = await Setting.findOne({ key: 'defaultCredits' });
    const defaultCredits = defaultCreditsSetting ? defaultCreditsSetting.value : 100;
    const Tenant = require('../models/Tenant');
    const tenant = await Tenant.create({
      name: businessName || `${name}'s Business`,
      domain: `tenant_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      plan: 'free',
      status: 'active',
      settings: {
        limits: { contacts: 100, messagesPerDay: 100, users: 1 }
      }
    });
    const userPassword = password || generatePassword();
    const autoGenerated = !password;
    const user = await User.create({
      name,
      email,
      phone: phone || '',
      businessName: businessName || '',
      password: userPassword,
      role: 'user',
      credits: defaultCredits,
      tenantId: tenant._id,
      apiKey: generateApiKey()
    });
    const token = generateToken(user);
    try {
      await sendEmail({
        to: user.email,
        subject: 'Welcome to RSendix.pro - Your Account Details',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #1a1a2e; color: #fff; padding: 40px; border-radius: 16px;">
            <div style="text-align: center; margin-bottom: 30px;">
              <h1 style="color: #a855f7; font-size: 24px;">Welcome to RSendix.pro</h1>
            </div>
            <p style="color: #d1d5db; font-size: 16px;">Hello ${user.name},</p>
            <p style="color: #d1d5db; font-size: 14px;">Your account has been created successfully. Below are your login credentials:</p>
            <div style="background: rgba(168, 85, 247, 0.1); border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 12px; padding: 24px; margin: 24px 0;">
              <p style="margin: 8px 0;"><strong style="color: #a855f7;">Email:</strong> <span style="color: #fff;">${user.email}</span></p>
              ${!password ? `<p style="margin: 8px 0;"><strong style="color: #a855f7;">Password:</strong> <span style="color: #fff;">${userPassword}</span></p>` : ''}
            </div>
            ${!password ? `<p style="color: #9ca3af; font-size: 13px;">Please save this password securely. You can change it after logging in.</p>` : ''}
            <div style="text-align: center; margin-top: 32px;">
              <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}/login" style="display: inline-block; background: linear-gradient(135deg, #a855f7, #7c3aed); color: #fff; text-decoration: none; padding: 14px 32px; border-radius: 12px; font-weight: bold;">Login to Your Account</a>
            </div>
            <p style="color: #6b7280; font-size: 12px; margin-top: 32px; text-align: center;">You received this email because you registered on RSendix.pro.</p>
          </div>
        `
      });
    } catch (emailErr) {
      console.error('Failed to send welcome email:', emailErr.message);
    }
    res.status(201).json({
      success: true,
      message: autoGenerated
        ? 'Registration successful. Your login password has been sent to your email — please change it after first login.'
        : 'Registration successful',
      token,
      // SECURITY: never return the password in the API response.
      // Auto-generated passwords are delivered by email only.
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        businessName: user.businessName,
        role: user.role,
        credits: user.credits,
        mustChangePassword: autoGenerated,
        plan: tenant.plan
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

/**
 * Firebase email-link registration: the client completes Firebase's
 * passwordless email-link sign-in, then posts the resulting ID token here.
 * We verify the token with Google (see firebaseTokenService), take the
 * email from the verified token (never from the request body), and create
 * the account with an auto-generated password the user must change later.
 */
exports.registerWithFirebase = async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) {
      return res.status(400).json({ success: false, message: 'Full name is required' });
    }
    const password = req.body?.password ? String(req.body.password) : null;
    if (password) {
      const strengthError = validatePasswordStrength(password);
      if (strengthError) {
        return res.status(400).json({ success: false, message: strengthError });
      }
    }
    const { email } = await firebaseTokenService.verifyFirebaseIdToken(req.body?.idToken);
    if (!emailOtpService.isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    if (emailOtpService.isDisposableEmail(email)) {
      return res.status(400).json({ success: false, message: 'Temporary/disposable emails are not allowed. Please use a real email address.' });
    }
    const exists = await User.findOne({ email }).populate('tenantId');
    if (exists) {
      if (password) {
        // Registration-completion call: only accounts that still have the
        // auto-generated password (mustChangePassword, e.g. created before
        // the password step existed) may claim it this way.
        if (!exists.mustChangePassword) {
          return res.status(400).json({ success: false, message: 'Email already registered. Please login with your password.' });
        }
        exists.password = password;
        exists.mustChangePassword = false;
        await exists.save();
        return res.status(201).json({ success: true, message: 'Password set successfully. Please login.', isNewUser: false });
      }
      // Returning user without a password in the call: the verified email
      // link acts as a login, so they are never locked out.
      const token = generateToken(exists);
      setAuthCookie(res, token);
      return res.json({
        success: true,
        message: 'Login successful',
        isNewUser: false,
        token,
        user: {
          _id: exists._id,
          name: exists.name,
          email: exists.email,
          phone: exists.phone,
          businessName: exists.businessName,
          role: exists.role,
          credits: exists.credits,
          mustChangePassword: !!exists.mustChangePassword,
          plan: exists.tenantId?.plan || 'free'
        }
      });
    }
    if (!password) {
      // Email verified, account not created yet: the client now shows the
      // create-password step and resubmits with the chosen password.
      return res.json({ success: true, message: 'Email verified. Please set a password.', isNewUser: true, email });
    }
    const Setting = require('../models/Setting');
    const regSetting = await Setting.findOne({ key: 'registrationOpen' });
    if (regSetting && regSetting.value === false) {
      return res.status(403).json({ success: false, message: 'Registration closed' });
    }
    const defaultCreditsSetting = await Setting.findOne({ key: 'defaultCredits' });
    const defaultCredits = defaultCreditsSetting ? defaultCreditsSetting.value : 100;
    const Tenant = require('../models/Tenant');
    const tenant = await Tenant.create({
      name: `${name}'s Business`,
      domain: `tenant_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      plan: 'free',
      status: 'active',
      settings: {
        limits: { contacts: 100, messagesPerDay: 100, users: 1 }
      }
    });
    const user = await User.create({
      name,
      email,
      phone: '',
      businessName: '',
      password,
      mustChangePassword: false,
      role: 'user',
      credits: defaultCredits,
      tenantId: tenant._id,
      apiKey: generateApiKey()
    });
    // No session here: the client sends the user to the login page to sign
    // in with the email + password they just chose.
    return res.status(201).json({
      success: true,
      message: 'Registration successful',
      isNewUser: true,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        businessName: user.businessName,
        role: user.role,
        credits: user.credits,
        mustChangePassword: false,
        plan: tenant.plan
      }
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
  }
};

exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('tenantId');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({
      success: true,
      user: {
        ...user.toJSON(),
        plan: user.tenantId?.plan || 'free',
        planStatus: user.tenantId?.status || 'active'
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.updateProfile = async (req, res) => {
  try {
    const { name, phone, businessName } = req.body;
    const updates = {};
    if (name) updates.name = name;
    if (phone !== undefined) updates.phone = phone;
    if (businessName !== undefined) updates.businessName = businessName;
    const user = await User.findByIdAndUpdate(req.user._id, updates, { new: true }).populate('tenantId');
    res.json({
      success: true,
      user: {
        ...user.toJSON(),
        plan: user.tenantId?.plan || 'free',
        planStatus: user.tenantId?.status || 'active'
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword) {
      return res.status(400).json({ success: false, message: 'New password required' });
    }
    if (currentPassword && currentPassword === newPassword) {
      return res.status(400).json({ success: false, message: 'New password must be different from current password' });
    }
    const strengthError = validatePasswordStrength(newPassword);
    if (strengthError) {
      return res.status(400).json({ success: false, message: strengthError });
    }
    const user = await User.findById(req.user._id);
    // Email-link signups have an auto-generated password they never saw
    // (mustChangePassword). Their authenticated session is proof enough to
    // set their own password, so only ask for the current one otherwise.
    if (!user.mustChangePassword) {
      if (!currentPassword) {
        return res.status(400).json({ success: false, message: 'Current password required' });
      }
      const isMatch = await user.comparePassword(currentPassword);
      if (!isMatch) {
        return res.status(400).json({ success: false, message: 'Current password incorrect' });
      }
    }
    user.password = newPassword;
    user.mustChangePassword = false;
    await user.save();
    res.json({ success: true, message: 'Password updated' });
  } catch (err) {
    res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal server error" : err.message });
  }
};

exports.logout = async (req, res) => {
  clearAuthCookie(res);
  res.json({ success: true, message: 'Logged out' });
};
