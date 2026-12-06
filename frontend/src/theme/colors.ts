export const colors = {
  primary: '#5B3DF5',
  primaryDark: '#4527D9',
  primarySoft: '#EEEAFE',
  accent: '#FF6B35',
  accentSoft: '#FFF0EA',
  success: '#16A34A',
  star: '#F59E0B',
  danger: '#EF4444',
  background: '#F5F6FA',
  surface: '#FFFFFF',
  text: '#111827',
  textMuted: '#6B7280',
  textLight: '#9CA3AF',
  border: '#E5E7EB',
  white: '#FFFFFF',
};

export const formatPrice = (amount: number) =>
  `৳${amount.toLocaleString('en-IN')}`;
