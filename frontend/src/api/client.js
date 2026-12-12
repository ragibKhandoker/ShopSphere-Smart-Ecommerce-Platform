// Data-access layer: every call to the backend goes through here.
//
// Signed-in calls carry the in-memory access token. When it has expired (401 TOKEN_EXPIRED)
// the request renews it with the refresh-token cookie and is retried once; if the session is
// over, the app is told (see session.ts) and the original error is thrown.
import { accessToken, sessionHint } from '../utils/accessToken.ts';
import { API_BASE_URL, CSRF_HEADER, endSession, refreshAccessToken, sessionEndReason } from './session.ts';

export class ApiError extends Error {
  constructor(message, status, errors = {}, data = {}) {
    super(message);
    this.status = status;
    this.errors = errors; // field -> message, from the backend validators
    this.code = data.code; // machine-readable reason, e.g. OTP_INVALID, EMAIL_NOT_VERIFIED
    this.data = data; // the whole error body (e.g. retryAfter, attemptsLeft, verification)
  }
}

// Sign-in endpoints answer 401 for wrong credentials: never refresh-and-retry those.
const NO_RETRY = new Set(['/auth/login', '/auth/register', '/auth/verify-otp', '/auth/resend-otp', '/auth/google', '/auth/refresh', '/auth/logout']);
// 401 codes a new access token can fix, and codes meaning the session is gone for good.
export const RENEWABLE = new Set(['TOKEN_EXPIRED', 'TOKEN_INVALID', 'NO_TOKEN']);
export const SESSION_GONE = new Set(['SESSION_REVOKED', 'ACCOUNT_DISABLED', 'USER_NOT_FOUND']);

const send = (path, options) => {
  const token = accessToken.get();
  return fetch(`${API_BASE_URL}${path}`, {
    ...options,
    // Sends the refresh cookie where needed (also when the API is on another origin).
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...CSRF_HEADER,
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  });
};

const unreachable = () => new ApiError('Can’t reach the server. Check your connection and try again.', 0);

export async function request(path, options = {}) {
  let res = await send(path, options);

  if (res.status === 401 && !NO_RETRY.has(path) && (accessToken.get() || sessionHint.has())) {
    const { code } = await res.clone().json().catch(() => ({}));
    if (RENEWABLE.has(code)) {
      let token;
      try {
        token = await refreshAccessToken();
      } catch {
        throw unreachable();
      }
      // Retried once at most: a second 401 is returned to the caller as it is.
      if (token) res = await send(path, options);
    } else if (SESSION_GONE.has(code)) {
      endSession(sessionEndReason(code));
    }
  }

  // Anything but JSON (e.g. a host's HTML page when the API isn't reachable at this URL)
  // is a failed call, never data: callers would otherwise get {} where they expect a list.
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new ApiError(
      res.ok ? 'The server sent an unexpected response. Please try again later.' : `Request failed (${res.status})`,
      res.status,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || `Request failed (${res.status})`, res.status, data.errors, data);
  return data;
}

const toQuery = (params = {}) => {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null && v !== false),
  ).toString();
  return query ? `?${query}` : '';
};

const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

export const api = {
  getProducts: (params) => request(`/products${toQuery(params)}`),
  getProduct: (id) => request(`/products/${id}`),
  getBrands: () => request('/products/brands'),
  getCategories: () => request('/categories'),
  getBanners: (placement) => request(`/banners${toQuery({ placement })}`),
  getTestimonials: () => request('/testimonials'),
  subscribe: (email) => post('/newsletter', { email }),

  auth: {
    register: (data) => post('/auth/register', data),
    verifyOtp: (data) => post('/auth/verify-otp', data),
    resendOtp: (data) => post('/auth/resend-otp', data),
    login: (data) => post('/auth/login', data),
    google: (credential) => post('/auth/google', { credential }),
    me: () => request('/auth/me'),
    logout: () => post('/auth/logout'),
    logoutAll: () => post('/auth/logout-all'),
  },
};
