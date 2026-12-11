// Data-access layer: every call to the backend goes through here.
import { tokenStorage } from '../utils/tokenStorage.js';

const BASE_URL = `${import.meta.env.VITE_API_URL || ''}/api`;

export class ApiError extends Error {
  constructor(message, status, errors = {}, data = {}) {
    super(message);
    this.status = status;
    this.errors = errors; // field -> message, from the backend validators
    this.code = data.code; // machine-readable reason, e.g. OTP_INVALID, EMAIL_NOT_VERIFIED
    this.data = data; // the whole error body (e.g. retryAfter, attemptsLeft, verification)
  }
}

export async function request(path, options = {}) {
  const token = tokenStorage.get();
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  });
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
  },
};
