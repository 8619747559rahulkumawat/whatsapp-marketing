import { useState, useEffect } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../contexts/AuthContext';
import API from '../utils/api';

// Signup in 3 simple steps:
//  1) Full name + real email address
//  2) 6-digit verification code sent to that email (fake emails never
//     receive it, so their account is never created)
//  3) Customer creates their own password -> account + login
// If the server has no SMTP configured yet, step 2 is skipped gracefully
// (backend returns code OTP_NOT_CONFIGURED) so signups keep working.
export default function Register() {
  const { register, token } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '' });
  const [step, setStep] = useState('details'); // details | otp | password
  const [otpRequired, setOtpRequired] = useState(true);
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [success, setSuccess] = useState(null);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setInterval(() => setCooldown((prev) => Math.max(prev - 1, 0)), 1000);
    return () => clearInterval(t);
  }, [cooldown > 0]);

  if (token) return <Navigate to="/dashboard" />;

  const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());

  const requestOtpCode = async () => {
    setError('');
    setNotice('');
    if (!isValidEmail(form.email)) {
      setError('Please enter a valid email address');
      return false;
    }
    setSendingOtp(true);
    try {
      const { data } = await API.post('/auth/send-otp', { email: form.email.trim() });
      if (data.success) {
        setOtpRequired(true);
        setCooldown(data.resendAfterSeconds || 60);
        setNotice(`Verification code sent to ${form.email.trim()}`);
        return true;
      }
      setError(data.message || 'Could not send verification code. Please try again.');
      return false;
    } catch (err) {
      const data = err.response?.data;
      if (data?.code === 'OTP_NOT_CONFIGURED') {
        setOtpRequired(false);
        setNotice('Email verification is not set up yet — you can create your password now.');
        return 'fallback';
      }
      setError(data?.message || 'Could not send verification code. Please try again.');
      return false;
    } finally {
      setSendingOtp(false);
    }
  };

  const handleDetailsSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Please enter your full name'); return; }
    if (!isValidEmail(form.email)) { setError('Please enter a valid email address'); return; }
    const result = await requestOtpCode();
    if (result === true) setStep('otp');
    else if (result === 'fallback') setStep('password');
  };

  const handleOtpSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(otpCode.trim())) {
      setError('Please enter the 6-digit code sent to your email');
      return;
    }
    setLoading(true);
    try {
      const { data } = await API.post('/auth/verify-otp', { email: form.email.trim(), otp: otpCode.trim() });
      if (data.success) {
        setNotice('Email verified. Now create your password.');
        setStep('password');
      } else {
        setError(data.message || 'Invalid verification code');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Invalid verification code. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (otpRequired && !/^\d{6}$/.test(otpCode.trim())) {
      setError('Please verify your email with the code first');
      setStep('otp');
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (!/[A-Z]/.test(form.password)) {
      setError('Password must contain an uppercase letter');
      return;
    }
    if (!/[a-z]/.test(form.password)) {
      setError('Password must contain a lowercase letter');
      return;
    }
    if (!/[0-9]/.test(form.password)) {
      setError('Password must contain a number');
      return;
    }
    setLoading(true);
    try {
      const res = await register(
        form.name.trim(),
        form.email.trim(),
        '',
        '',
        form.password,
        otpRequired ? otpCode.trim() : undefined
      );
      if (res.success) {
        setSuccess({ email: form.email });
      } else {
        setError(res.message || 'Registration failed');
      }
    } catch (err) {
      const message = err.response?.data?.message || 'Registration failed';
      setError(message);
      if (otpRequired && /code|expired|verification/i.test(message)) setStep('otp');
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="auth-bg">
        <div className="auth-orb auth-orb-1" />
        <div className="auth-orb auth-orb-2" />
        <div className="auth-orb auth-orb-3" />
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md relative z-10"
        >
          <div className="auth-card text-center">
            <div className="w-16 h-16 rounded-full bg-green-100 mx-auto mb-4 flex items-center justify-center">
              <svg className="w-8 h-8 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 className="text-xl font-bold mb-2">Registration Successful!</h2>
            <p className="text-muted mb-4">Account created for <strong>{success.email}</strong></p>
            <Link to="/login" className="btn-primary inline-block px-6 py-3 rounded-xl text-white font-semibold">
              Go to Login
            </Link>
          </div>
        </motion.div>
      </div>
    );
  }

  const stepNumber = step === 'details' ? 1 : step === 'otp' ? 2 : (otpRequired ? 3 : 2);
  const totalSteps = otpRequired ? 3 : 2;

  return (
    <div className="auth-bg">
      <div className="auth-orb auth-orb-1" />
      <div className="auth-orb auth-orb-2" />
      <div className="auth-orb auth-orb-3" />
      <div className="auth-ring auth-ring-1" />
      <div className="auth-ring auth-ring-2" />
      <div className="auth-ring auth-ring-3" />
      <div className="auth-ring auth-ring-4" />
      <div className="auth-diamond auth-diamond-1" />
      <div className="auth-diamond auth-diamond-2" />
      <div className="auth-diamond auth-diamond-3" />
      <div className="auth-rect auth-rect-1" />
      <div className="auth-rect auth-rect-2" />
      <div className="auth-rect auth-rect-3" />

      <motion.div
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md relative z-10"
      >
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl mb-4 overflow-hidden mx-auto ring-2 ring-purple-500/30">
            <picture><source srcSet="/logo.webp" type="image/webp" /><img src="/logo.jpeg" alt="RSendix.pro" className="w-full h-full object-cover" /></picture>
          </div>
          <h1 className="auth-logo-text text-2xl sm:text-3xl font-bold">RSendix.pro</h1>
          <p className="auth-logo-sub mt-1 text-xs sm:text-sm font-medium tracking-wider">SMART BULK MESSAGING PLATFORM</p>
          <p className="auth-logo-desc mt-2">Create your account</p>
        </div>

        <div className="auth-card">
          <p className="text-sm text-muted mb-4">
            Step {stepNumber} of {totalSteps}: {step === 'details' ? 'Your details' : step === 'otp' ? 'Verify your email' : 'Create your password'}
          </p>

          {error && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm mb-5">
              {error}
            </motion.div>
          )}
          {notice && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-4 rounded-xl bg-green-50 border border-green-200 text-green-700 text-sm mb-5">
              {notice}
            </motion.div>
          )}

          {step === 'details' && (
            <form onSubmit={handleDetailsSubmit} className="space-y-5">
              <div>
                <label className="block text-sm font-medium mb-2">Full Name</label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Enter your full name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Email Address</label>
                <input
                  type="email"
                  className="input-field"
                  placeholder="Enter your real email address"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required
                />
                <p className="text-xs text-muted mt-2">A 6-digit verification code will be sent to this email.</p>
              </div>

              <button
                type="submit"
                disabled={sendingOtp}
                className="btn-primary w-full py-3.5 rounded-xl text-white font-semibold disabled:opacity-50"
              >
                {sendingOtp ? 'Sending Code...' : 'Send Verification Code'}
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={handleOtpSubmit} className="space-y-5">
              <p className="text-sm text-muted">
                Enter the 6-digit code sent to <strong>{form.email}</strong>
              </p>
              <div>
                <label className="block text-sm font-medium mb-2">Verification Code</label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="input-field text-center text-xl tracking-[0.5em]"
                  placeholder="------"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                  required
                />
                <p className="text-xs text-muted mt-2">Code is valid for 10 minutes.</p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full py-3.5 rounded-xl text-white font-semibold disabled:opacity-50"
              >
                {loading ? 'Verifying...' : 'Verify Code'}
              </button>

              <div className="flex items-center justify-between text-sm">
                <button
                  type="button"
                  onClick={requestOtpCode}
                  disabled={sendingOtp || cooldown > 0}
                  className="text-link font-medium disabled:opacity-50"
                >
                  {sendingOtp ? 'Sending...' : cooldown > 0 ? `Resend code (${cooldown}s)` : 'Resend code'}
                </button>
                <button
                  type="button"
                  onClick={() => { setStep('details'); setError(''); setNotice(''); }}
                  className="text-link font-medium"
                >
                  Change email
                </button>
              </div>
            </form>
          )}

          {step === 'password' && (
            <form onSubmit={handlePasswordSubmit} className="space-y-5">
              {otpRequired && (
                <p className="text-sm text-green-700">✓ Email verified: <strong>{form.email}</strong></p>
              )}
              <div>
                <label className="block text-sm font-medium mb-2">Create Password</label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Min 8 chars, A-Z, a-z, 0-9"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  required
                  minLength={8}
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Confirm Password</label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Re-enter password"
                  value={form.confirmPassword}
                  onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                  required
                  minLength={8}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full py-3.5 rounded-xl text-white font-semibold disabled:opacity-50"
              >
                {loading ? 'Creating Account...' : 'Create Account'}
              </button>

              {otpRequired && (
                <button
                  type="button"
                  onClick={() => { setStep('otp'); setError(''); }}
                  className="text-link text-sm font-medium"
                >
                  ← Back to verification code
                </button>
              )}
            </form>
          )}
        </div>

        <p className="text-center text-sm auth-logo-desc mt-4">
          Already have an account?{' '}
          <Link to="/login" className="text-link font-medium">Sign In</Link>
        </p>
      </motion.div>
    </div>
  );
}
