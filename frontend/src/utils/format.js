export const formatPrice = (amount) => `৳${Number(amount).toLocaleString('en-IN')}`;

export const pad2 = (n) => String(n).padStart(2, '0');

export const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
