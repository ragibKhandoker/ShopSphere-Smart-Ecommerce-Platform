// "just now", "5 minutes ago", "3 days ago" and "12 Dec 2026" for dates in the account area.

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 60],
  ['day', 24],
  ['week', 7],
  ['month', 4.35],
  ['year', 12],
];

export const timeAgo = (iso: string, now = Date.now()) => {
  let value = (new Date(iso).getTime() - now) / 60_000; // minutes, negative = past
  if (Math.abs(value) < 1) return 'just now';
  for (let i = 0; i < STEPS.length; i++) {
    const [unit] = STEPS[i];
    const next = STEPS[i + 1];
    if (!next || Math.abs(value) < next[1]) return rtf.format(Math.round(value), unit);
    value /= next[1];
  }
  return rtf.format(Math.round(value), 'year');
};

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
