// Data-access layer: every call to the backend goes through here.
const BASE_URL = `${import.meta.env.VITE_API_URL || ''}/api`;

async function request(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
  return data;
}

const toQuery = (params = {}) => {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null && v !== false),
  ).toString();
  return query ? `?${query}` : '';
};

export const api = {
  getProducts: (params) => request(`/products${toQuery(params)}`),
  getProduct: (id) => request(`/products/${id}`),
  getBrands: () => request('/products/brands'),
  getCategories: () => request('/categories'),
  getBanners: (placement) => request(`/banners${toQuery({ placement })}`),
  getTestimonials: () => request('/testimonials'),
  subscribe: (email) => request('/newsletter', { method: 'POST', body: JSON.stringify({ email }) }),
};
