import type { InquiryCategory, InquiryStatus, LegalPageStatus } from '@shopsphere/shared';

// Legal pages and the contact form (docs/LEGAL_PAGES.md): their addresses, labels, and how a page's text is divided.

/** The six standard pages, in the order they are linked to each other. */
export const LEGAL_LINKS = [
  { slug: 'about', path: '/about', label: 'About Us' },
  { slug: 'contact', path: '/contact', label: 'Contact Us' },
  { slug: 'privacy-policy', path: '/privacy-policy', label: 'Privacy Policy' },
  { slug: 'return-refund-policy', path: '/return-refund-policy', label: 'Return & Refund Policy' },
  { slug: 'terms-and-conditions', path: '/terms-and-conditions', label: 'Terms & Conditions' },
  { slug: 'seller-policy', path: '/seller-policy', label: 'Seller Policy' },
] as const;

export const INQUIRY_CATEGORIES: [InquiryCategory, string][] = [
  ['general', 'General inquiry'],
  ['order_support', 'Order support'],
  ['payment_issue', 'Payment issue'],
  ['return_refund', 'Return and refund'],
  ['seller_support', 'Seller support'],
  ['technical_issue', 'Technical issue'],
  ['other', 'Other'],
];
export const INQUIRY_CATEGORY_LABELS = Object.fromEntries(INQUIRY_CATEGORIES) as Record<InquiryCategory, string>;

export const INQUIRY_STATUSES: [InquiryStatus, string][] = [
  ['new', 'New'],
  ['in_progress', 'In progress'],
  ['waiting_for_response', 'Waiting for response'],
  ['resolved', 'Resolved'],
  ['closed', 'Closed'],
];
export const INQUIRY_STATUS_LABELS = Object.fromEntries(INQUIRY_STATUSES) as Record<InquiryStatus, string>;

export const PAGE_STATUS_LABELS: Record<LegalPageStatus, string> = { draft: 'Draft', published: 'Published', archived: 'Archived' };

// ---------- The text ----------

export interface LegalSection {
  /** For links to it: "#returns-and-refunds". '' for the text before the first heading. */
  id: string;
  heading: string;
  /** Text and "### " headings, in order. */
  parts: { heading: string; text: string }[];
}

const idOf = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'section';

/** "## " starts a section, "### " a part of it. */
export const sectionsOf = (content: string): LegalSection[] => {
  const sections: LegalSection[] = [{ id: '', heading: '', parts: [{ heading: '', text: '' }] }];
  const used = new Map<string, number>();
  for (const line of content.replace(/\r\n?/g, '\n').split('\n')) {
    const section = /^##\s+(.+)$/.exec(line);
    const part = /^###\s+(.+)$/.exec(line);
    if (section) {
      const heading = section[1].replaceAll('**', '').trim();
      const id = idOf(heading);
      const n = (used.get(id) ?? 0) + 1;
      used.set(id, n);
      sections.push({ id: n > 1 ? `${id}-${n}` : id, heading, parts: [{ heading: '', text: '' }] });
    } else if (part) {
      sections.at(-1)!.parts.push({ heading: part[1].replaceAll('**', '').trim(), text: '' });
    } else {
      sections.at(-1)!.parts.at(-1)!.text += `${line}\n`;
    }
  }
  return sections
    .map((s) => ({ ...s, parts: s.parts.filter((p) => p.heading || p.text.trim()) }))
    .filter((s) => s.heading || s.parts.length > 0);
};

/** The text without its markup, on one line: for a short quote of it. */
export const plainQuote = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll('**', '')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:-|\d+\.)\s+/, '').trim())
    .filter(Boolean)
    .join('; ');
