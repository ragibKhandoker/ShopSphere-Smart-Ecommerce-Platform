import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.ts';
import { onSessionEnded, refreshAccessToken } from '../api/session.ts';
import { twoFactorApi } from '../api/twoFactorApi.ts';
import { pushBeforeSignOut } from '../utils/pushNotifications.ts';
import { referralAttribution } from '../utils/referralAttribution.ts';
import { accessToken, sessionHint } from '../utils/accessToken.ts';
import { setMonitoredUser } from '../monitoring/sentry.ts';

// Signed-in user state.
// The access token is kept in memory (utils/accessToken.ts) and the refresh token in an httpOnly
// cookie, so after a reload the session is restored with POST /api/v1/auth/refresh + GET /auth/me.
/** @type {import('react').Context<import('../types/account.ts').AuthContextValue | null>} */
const AuthContext = createContext(null);

// Keeps the tabs of this browser in step: signing in or out in one updates the others.
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ss-auth') : null;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // True until we know whether this browser still has a valid session.
  const [initializing, setInitializing] = useState(() => sessionHint.has());
  // Why the user was signed out without asking ('expired' | 'revoked'), shown on the login page.
  const [sessionNotice, setSessionNotice] = useState(null);
  // True from the moment the user signs out until the next sign-in. Requests still running then are refused by the
  // server, which is not a session that "expired": the user gets the signed-out message only.
  const signedOutByUser = useRef(false);
  // Set right after a customer signs up: the welcome dialog (WelcomeModal) shows it once.
  const [welcomeCoupon, setWelcomeCoupon] = useState(null);
  // The same, for those who joined through a friend's link.
  const [referralCoupon, setReferralCoupon] = useState(null);

  // Cookie -> access token -> current user. A server that can't be reached leaves the user
  // signed out for now but keeps the cookie, so the next visit can try again.
  const restore = useCallback(async () => {
    try {
      if (await refreshAccessToken()) setUser((await api.auth.me()).user);
    } catch {
      accessToken.clear();
    }
  }, []);

  useEffect(() => {
    if (!sessionHint.has()) return;
    let cancelled = false;
    restore().finally(() => !cancelled && setInitializing(false));
    return () => {
      cancelled = true;
    };
  }, [restore]);

  // Error reports name the signed-in account by id and role only, never email or name (docs/MONITORING.md).
  const userId = user?.id ?? user?._id;
  const userRole = user?.role;
  useEffect(() => {
    setMonitoredUser(userId ? { id: userId, role: userRole } : null);
  }, [userId, userRole]);

  // The session ended on its own (refresh refused, signed out from another device...).
  // Protected pages then redirect to /login, remembering where the user was.
  useEffect(
    () =>
      onSessionEnded((reason) => {
        if (signedOutByUser.current) return;
        setUser(null);
        setSessionNotice(reason);
      }),
    [],
  );

  useEffect(() => {
    if (!channel) return;
    const onMessage = (e) => {
      if (e.data === 'logout') {
        signedOutByUser.current = true;
        accessToken.clear();
        setSessionNotice(null);
        setUser(null);
      } else if (e.data === 'login') {
        signedOutByUser.current = false;
        setSessionNotice(null);
        restore();
      }
    };
    channel.addEventListener('message', onMessage);
    return () => channel.removeEventListener('message', onMessage);
  }, [restore]);

  // Every sign-in reply is { data: { accessToken, user } }; the refresh cookie is already set.
  const startSession = useCallback((res) => {
    signedOutByUser.current = false;
    accessToken.set(res.data.accessToken);
    sessionHint.set();
    setSessionNotice(null);
    setUser(res.data.user);
    // Sellers find theirs under My coupons; after sign-up they are told about the shop review instead.
    setWelcomeCoupon((res.data.user.role === 'customer' && res.data.welcomeCoupon) || null);
    setReferralCoupon((res.data.user.role === 'customer' && res.data.referralCoupon) || null);
    channel?.postMessage('login');
    return res.data.user;
  }, []);

  const endLocalSession = useCallback(() => {
    signedOutByUser.current = true;
    setSessionNotice(null);
    accessToken.clear();
    sessionHint.clear();
    setUser(null);
    setWelcomeCoupon(null);
    setReferralCoupon(null);
    channel?.postMessage('logout');
  }, []);

  // `remember` ("Keep me signed in"): off = the cookie is dropped when the browser closes.
  // `loginAs` ('customer' | 'seller' | 'admin'): the server refuses any other kind of account.
  // Returns { user }, or { challenge } for an account with two-step sign-in: no session exists until
  // verifyTwoFactor() gets the emailed code.
  const login = useCallback(
    async ({ email, password, remember = true, loginAs }) => {
      const res = await api.auth.login({ email, password, remember, loginAs });
      return res.data.twoFactorRequired ? { challenge: res.data.challenge } : { user: startSession(res) };
    },
    [startSession],
  );

  const verifyTwoFactor = useCallback(
    async ({ challengeToken, code }) => startSession(await twoFactorApi.verify({ challengeToken, code })),
    [startSession],
  );

  // Sign-up is two steps: register() emails a code (no account yet), verifyEmail() checks it,
  // creates the account and signs in.
  // A friend's invitation this browser came with goes along; the server checks it.
  // Buyer: name, email, password, confirmPassword, phone. Seller also: shopName, businessType.
  const register = useCallback(async (data) => {
    const res = await api.auth.register({ ...data, referralToken: referralAttribution.get()?.token });
    return { message: res.message, verification: res.verification };
  }, []);

  const verifyEmail = useCallback(
    async ({ email, ticket, otp }) => {
      const res = await api.auth.verifyOtp({ email, ticket, otp });
      referralAttribution.clear();
      return { user: startSession(res), welcomeCoupon: res.data.welcomeCoupon ?? null, referralCoupon: res.data.referralCoupon ?? null };
    },
    [startSession],
  );

  const resendCode = useCallback(async ({ email, ticket }) => {
    const res = await api.auth.resendOtp({ email, ticket });
    return { message: res.message, verification: res.verification };
  }, []);

  // `credential` is the ID token from the Google button. Returns whether the account is new, or a
  // { challenge } like login().
  const loginWithGoogle = useCallback(
    async (credential, { loginAs = 'customer', seller } = {}) => {
      const res = await api.auth.google({ credential, referralToken: referralAttribution.get()?.token, loginAs, ...(seller && { seller }) });
      if (res.data.twoFactorRequired) return { challenge: res.data.challenge };
      const isNewUser = Boolean(res.data.isNewUser);
      if (isNewUser) referralAttribution.clear();
      return { user: startSession(res), isNewUser, welcomeCoupon: res.data.welcomeCoupon ?? null, referralCoupon: res.data.referralCoupon ?? null };
    },
    [startSession],
  );

  // Revokes this device's session on the server (the refresh cookie), then forgets it here.
  // Signed out locally even if the server can't be reached. Push notifications stop first, while the
  // session can still say which device is this one.
  const logout = useCallback(async () => {
    signedOutByUser.current = true;
    await pushBeforeSignOut(user?.id);
    try {
      await api.auth.logout();
    } catch {
      // The cookie expires on its own; nothing else to do.
    }
    endLocalSession();
  }, [endLocalSession, user]);

  // Every device, this one included. Throws if the server refuses, so the page can say so.
  const logoutAll = useCallback(async () => {
    await pushBeforeSignOut(user?.id);
    await api.auth.logoutAll();
    endLocalSession();
  }, [endLocalSession, user]);

  // After the profile is edited on the account page: show the saved details everywhere at once.
  const updateUser = useCallback((next) => setUser(next), []);

  const clearSessionNotice = useCallback(() => setSessionNotice(null), []);

  const dismissWelcomeCoupon = useCallback(() => {
    setWelcomeCoupon(null);
    setReferralCoupon(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      initializing,
      sessionNotice,
      clearSessionNotice,
      login,
      verifyTwoFactor,
      register,
      verifyEmail,
      resendCode,
      loginWithGoogle,
      welcomeCoupon,
      referralCoupon,
      dismissWelcomeCoupon,
      logout,
      logoutAll,
      updateUser,
    }),
    [user, initializing, sessionNotice, clearSessionNotice, login, verifyTwoFactor, register, verifyEmail, resendCode, loginWithGoogle, welcomeCoupon, referralCoupon, dismissWelcomeCoupon, logout, logoutAll, updateUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
};
