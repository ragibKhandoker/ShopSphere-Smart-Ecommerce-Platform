// Display helpers for the emailed-code pages (sign-up verification, password reset).

/** 95_000 ms -> "1:35". */
export const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "jane.doe@gmail.com" -> "ja•••••@gmail.com" for headings (show the full address in a tooltip). */
export const maskEmail = (email: string) => {
  const [user, domain] = email.split('@');
  if (!domain) return email;
  const keep = user.length <= 2 ? 1 : 2;
  return `${user.slice(0, keep)}${'•'.repeat(Math.min(6, Math.max(2, user.length - keep)))}@${domain}`;
};
