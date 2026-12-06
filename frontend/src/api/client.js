// Data-access layer: every call to the backend goes through here.
import { tokenStorage } from '../utils/tokenStorage.js';

const BASE_URL = `${import.meta.env.VITE_API_URL || ''}/api`;

export class ApiError extends Error {
  constructor(message, status, errors = {}) {
    super(message);
    this.status = status;
    this.errors = errors; // field -> message, from the backend validators
  }
}

async function request(path, options = {}) {
  const token = tokenStorage.get();
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || `Request failed (${res.status})`, res.status, data.errors);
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
    login: (data) => post('/auth/login', data),
    me: () => request('/auth/me'),
    logout: () => post('/auth/logout'),
  },
};
