// Simple brand glyphs (lucide-react no longer ships brand icons).
const ICONS = {
  Facebook: (
    <path d="M14 8h3V4h-3c-2.8 0-4.5 1.8-4.5 4.6V11H7v4h2.5v7h4v-7h3l.5-4h-3.5V8.8c0-.5.3-.8.5-.8Z" fill="currentColor" />
  ),
  Instagram: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" />
    </>
  ),
  YouTube: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="4" fill="currentColor" />
      <path d="m10 9 5 3-5 3V9Z" fill="var(--social-bg, #111827)" />
    </>
  ),
  X: <path d="M4 4h4.5l4 5.6L17 4h3l-6.1 7.3L20.5 20H16l-4.3-6-5 6H4l6.4-7.7L4 4Z" fill="currentColor" />,
};

export default function SocialIcons() {
  return (
    <div className="social">
      {Object.entries(ICONS).map(([name, glyph]) => (
        <a key={name} href="#" className="social__link" aria-label={name}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            {glyph}
          </svg>
        </a>
      ))}
    </div>
  );
}
