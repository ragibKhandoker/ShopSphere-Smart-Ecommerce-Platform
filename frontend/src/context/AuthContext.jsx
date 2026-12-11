import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { tokenStorage } from '../utils/tokenStorage.js';

// Authenticated user state. On load, a stored token is checked with GET /api/auth/me.
/** @type {import('react').Context<import('../types/account.ts').AuthContextValue | null>} */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // True until we know whether a stored token is still valid.
  const [initializing, setInitializing] = useState(() => Boolean(tokenStorage.get()));

  useEffect(() => {
    if (!tokenStorage.get()) return;
    let cancelled = false;
    api.auth
      .me()
      .then((res) => !cancelled && setUser(res.user))
      .catch(() => {
        // Expired / invalid token or deleted account: forget it.
        tokenStorage.clear();
      })
      .finally(() => !cancelled && setInitializing(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const startSession = useCallback((res, remember) => {
    tokenStorage.set(res.token, remember);
    setUser(res.user);
    return res.user;
  }, []);

  const login = useCallback(
    async ({ email, password, remember = true }) => startSession(await api.auth.login({ email, password }), remember),
    [startSession],
  );

  // Sign-up is two steps: register() emails a code (no account yet), verifyEmail() checks it,
  // creates the account and signs in.
  // Buyer: name, email, password, confirmPassword, phone. Seller also: shopName, businessType.
  const register = useCallback(async (data) => {
    const res = await api.auth.register(data);
    return { message: res.message, verification: res.verification };
  }, []);

  const verifyEmail = useCallback(
    async ({ email, ticket, otp }) => startSession(await api.auth.verifyOtp({ email, ticket, otp }), true),
    [startSession],
  );

  const resendCode = useCallback(async ({ email, ticket }) => {
    const res = await api.auth.resendOtp({ email, ticket });
    return { message: res.message, verification: res.verification };
  }, []);

  // `credential` is the ID token from the Google button. Returns whether the account is new.
  const loginWithGoogle = useCallback(
    async (credential) => {
      const res = await api.auth.google(credential);
      return { user: startSession(res, true), isNewUser: Boolean(res.isNewUser) };
    },
    [startSession],
  );

  const logout = useCallback(async () => {
    // Stateless JWT: the server can't revoke it, so the real logout is deleting the token here.
    api.auth.logout().catch(() => {});
    tokenStorage.clear();
    setUser(null);
  }, []);

  // After the profile is edited on the account page: show the saved details everywhere at once.
  const updateUser = useCallback((next) => setUser(next), []);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      initializing,
      login,
      register,
      verifyEmail,
      resendCode,
      loginWithGoogle,
      logout,
      updateUser,
    }),
    [user, initializing, login, register, verifyEmail, resendCode, loginWithGoogle, logout, updateUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
};
