// Verifies a Firebase Auth ID token (from email-link sign-in) by asking
// Google's tokeninfo endpoint. This avoids needing firebase-admin or a
// service-account key on the server: tokeninfo fully validates the token
// signature/expiry, and we additionally check the audience (project id)
// when FIREBASE_PROJECT_ID is configured, plus that the email is verified.
const TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo';

const httpError = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });

const isVerified = (value) => value === true || value === 'true';

const verifyFirebaseIdToken = async (idToken) => {
  if (!idToken || typeof idToken !== 'string') {
    throw httpError(400, 'Sign-in token is required', 'FIREBASE_TOKEN_REQUIRED');
  }
  let res;
  try {
    res = await fetch(`${TOKENINFO_URL}?id_token=${encodeURIComponent(idToken)}`);
  } catch (err) {
    console.error('Firebase tokeninfo request failed:', err.message);
    throw httpError(503, 'Could not verify your sign-in. Please try again.', 'FIREBASE_VERIFY_UNAVAILABLE');
  }
  if (!res.ok) {
    throw httpError(401, 'This sign-in link is invalid or has expired. Please register again.', 'FIREBASE_TOKEN_INVALID');
  }
  const data = await res.json().catch(() => null);
  if (!data || !data.email || !isVerified(data.email_verified)) {
    throw httpError(401, 'Email could not be verified from the sign-in link.', 'FIREBASE_EMAIL_UNVERIFIED');
  }
  const expectedProject = process.env.FIREBASE_PROJECT_ID;
  if (expectedProject && data.aud !== expectedProject) {
    throw httpError(401, 'Sign-in link belongs to a different project.', 'FIREBASE_PROJECT_MISMATCH');
  }
  return { email: String(data.email).toLowerCase(), uid: data.sub || null };
};

module.exports = { verifyFirebaseIdToken };
