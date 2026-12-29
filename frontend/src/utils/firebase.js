import { initializeApp } from 'firebase/app';
import {
  getAuth,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink
} from 'firebase/auth';

// Firebase config comes from build-time env vars (VITE_FIREBASE_* in
// Render). These values are project identifiers, not secrets. When they
// are absent the app falls back to the email-OTP registration flow.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

export const isFirebaseConfigured = !!(
  firebaseConfig.apiKey &&
  firebaseConfig.authDomain &&
  firebaseConfig.projectId &&
  firebaseConfig.appId
);

let auth = null;
if (isFirebaseConfigured) {
  try {
    auth = getAuth(initializeApp(firebaseConfig));
  } catch (err) {
    console.warn('Firebase init failed, falling back to OTP flow:', err?.message);
    auth = null;
  }
}

export { auth };

export const sendEmailLink = async (email) => {
  await sendSignInLinkToEmail(auth, email, {
    url: `${window.location.origin}/register`,
    handleCodeInApp: true
  });
};

export const completeEmailLinkSignIn = async () => {
  if (!auth || !isSignInWithEmailLink(auth, window.location.href)) return null;
  const storedEmail = localStorage.getItem('rsendix_pending_email') || '';
  const credential = await signInWithEmailLink(auth, storedEmail, window.location.href);
  const idToken = await credential.user.getIdToken();
  return { email: credential.user.email, idToken };
};
