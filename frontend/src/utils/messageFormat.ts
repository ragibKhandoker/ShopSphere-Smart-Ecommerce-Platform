// The little formatting of admin messages (docs/ADMIN_MESSAGES.md): **bold**, *italic*, lines starting with "- "
// for a list, and [text](link). Everything else is text: the content is escaped first and never put in as HTML, so a
// <script> or an onclick in a message is shown as typed. The server has the same rules
// (backend/src/utils/messageFormat.ts); keep them in step. Rendered by components/messages/MessageContent.tsx.

export type Inline = { kind: 'text'; text: string } | { kind: 'bold'; text: string } | { kind: 'italic'; text: string } | { kind: 'link'; text: string; href: string };
export type Block = { kind: 'p'; lines: Inline[][] } | { kind: 'ul'; items: Inline[][] };

/** https:// addresses and pages of this site only: no javascript:, data:, mailto: or protocol-relative //. */
export const SITE_PAGE = /^\/(?![/\\])[\w\-./?=&%#~+]*$/;
const WEB = /^https:\/\/[\w-]+(\.[\w-]+)+(:\d+)?([/?#][^\s<>"'`]*)?$/i;
export const safeHref = (href: string) => SITE_PAGE.test(href) || WEB.test(href);

const TOKEN = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]{1,200})\]\(([^)\s]{1,300})\)/g;

export const parseInline = (line: string): Inline[] => {
  const out: Inline[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > last) out.push({ kind: 'text', text: line.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'italic', text: m[2] });
    else if (safeHref(m[4])) out.push({ kind: 'link', text: m[3], href: m[4] });
    // A link to somewhere not allowed: its words only.
    else out.push({ kind: 'text', text: m[3] });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ kind: 'text', text: line.slice(last) });
  return out;
};

const ITEM = /^\s*[-*•]\s+/;

export const parseBlocks = (content: string): Block[] => {
  const blocks: Block[] = [];
  for (const chunk of content.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter((l) => l.trim());
    let para: Inline[][] = [];
    let list: Inline[][] = [];
    const flush = () => {
      if (para.length) blocks.push({ kind: 'p', lines: para });
      if (list.length) blocks.push({ kind: 'ul', items: list });
      para = [];
      list = [];
    };
    for (const line of lines) {
      if (ITEM.test(line)) {
        if (para.length) {
          blocks.push({ kind: 'p', lines: para });
          para = [];
        }
        list.push(parseInline(line.replace(ITEM, '')));
      } else {
        if (list.length) {
          blocks.push({ kind: 'ul', items: list });
          list = [];
        }
        para.push(parseInline(line.trim()));
      }
    }
    flush();
  }
  return blocks;
};

const inlineText = (parts: Inline[]) => parts.map((p) => (p.kind === 'link' ? `${p.text} (${p.href})` : p.text)).join('');

/** Without formatting, for the plain-text email and notifications. Site links become full addresses with `site`. */
export const toPlainText = (content: string, site = '') =>
  parseBlocks(content)
    .map((b) =>
      b.kind === 'p'
        ? b.lines.map((l) => inlineText(l.map((p) => (p.kind === 'link' && p.href.startsWith('/') ? { ...p, href: site + p.href } : p)))).join('\n')
        : b.items.map((i) => `• ${inlineText(i)}`).join('\n'),
    )
    .join('\n\n');

/** One line for a notification or a preview: formatting gone, links as their words, cut at `max`. */
export const snippet = (content: string, max = 280) => {
  const flat = parseBlocks(content)
    .flatMap((b) => (b.kind === 'p' ? b.lines : b.items))
    .map((l) => l.map((p) => p.text).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

// HTML is removed by the server before a message is saved (validators/commonValidator.ts withoutTags): the previews
// do the same, so they show what will be sent.
const SCRIPT_LIKE_RE = /<(script|style|iframe|object|embed|svg|math|template|noscript)\b[\s\S]*?(<\/\1\s*>|$)/gi;
const COMMENT_RE = /<!--[\s\S]*?(-->|$)/g;
const TAG_RE = /<\/?[a-z][^<>]*>|<![^<>]*>/gi;

export const withoutTags = (value: string) => {
  let text = value;
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(SCRIPT_LIKE_RE, '').replace(COMMENT_RE, '').replace(TAG_RE, '');
  }
  return text;
};
