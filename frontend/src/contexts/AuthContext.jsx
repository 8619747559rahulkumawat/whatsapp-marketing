import { createContext, useContext, useState, useEffect, useRef } from 'react';
import API from '../utils/api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  // Only the non-sensitive profile is cached for instant UI render.
  // The JWT lives in an httpOnly cookie (set by the backend) and is
  // never exposed to JavaScript / localStorage.
  const cachedUser = (() => {
    try { return JSON.parse(localStorage.getItem('user')); } catch { return null; }
  })();

  const [user, setUser] = useState(cachedUser);
  // In-memory session flag (not a secret): true once /auth/me succeeds.
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const validated = useRef(false);

  const loadUser = async () => {
    try {
      const { data } = await API.get('/auth/me');
      if (data.success) {
        setUser(data.user);
        setToken('session');
        localStorage.setItem('user', JSON.stringify(data.user));
      }
    } catch {
      if (validated.current) return;
      localStorage.removeItem('user');
      setToken(null);
      setUser(null);
    } finally {
      validated.current = true;
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUser();
  }, []);

  const login = async (email, password) => {
    const { data } = await API.post('/auth/login', { email, password });
    if (data.success) {
      localStorage.setItem('user', JSON.stringify(data.user));
      setToken('session');
      setUser(data.user);
    }
    return data;
  };

  const register = async (name, email, phone, businessName, password, otp) => {
    const { data } = await API.post('/auth/register', { name, email, phone, businessName, password, ...(otp ? { otp } : {}) });
    if (data.success) {
      localStorage.setItem('user', JSON.stringify(data.user));
      setToken('session');
      setUser(data.user);
    }
    return data;
  };

  // Normal signup form: creates the account but does NOT log the user in —
  // the register page sends them to /login right after.
  const registerOnly = async (name, email, password) => {
    const { data } = await API.post('/auth/register', { name, email, password });
    return data;
  };

  const registerWithFirebase = async (idToken, name, password) => {
    const { data } = await API.post('/auth/firebase-register', { idToken, name, ...(password ? { password } : {}) });
    // Only the no-password call for an existing account is a login. The
    // isNewUser check and the create-password call must not start a session.
    if (data.success && !data.isNewUser && !password) {
      localStorage.setItem('user', JSON.stringify(data.user));
      setToken('session');
      setUser(data.user);
    }
    return data;
  };

  const logout = async () => {
    try { await API.post('/auth/logout'); } catch { /* cookie cleared server-side */ }
    localStorage.removeItem('user');
    setToken(null);
    setUser(null);
  };

  const updateUser = (updates) => {
    setUser(prev => {
      const updated = { ...prev, ...updates };
      localStorage.setItem('user', JSON.stringify(updated));
      return updated;
    });
  };

  const ALWAYS_ALLOWED = ['dashboard', 'billing', 'wallet', 'reports', 'pricing', 'ai-assist', 'messages'];

  const hasAccess = (feature) => {
    if (!user) return false;
    if (user.role === 'admin' || user.role === 'super_admin') return true;
    if ((user.credits || 0) > 0) return true;
    return ALWAYS_ALLOWED.includes(feature);
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, registerOnly, registerWithFirebase, logout, updateUser, loadUser, hasAccess }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
