// The little formatting of admin messages (docs/ADMIN_MESSAGES.md): **bold**, *italic*, lines starting with "- "
// for a list, and [text](link). Everything else is text: the content is escaped first and never put in as HTML, so a
// <script> or an onclick in a message is shown as typed. The page has the same rules
// (frontend/src/utils/messageFormat.ts); keep them in step.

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

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * As email HTML with inline styles. Every piece of text is escaped; a link to a page of this site gets the site's
 * address in front (`site`), and is left as words when the address isn't known.
 */
export const toEmailHtml = (content: string, site: string) => {
  const inline = (parts: Inline[]) =>
    parts
      .map((p) => {
        if (p.kind === 'bold') return `<strong>${escape(p.text)}</strong>`;
        if (p.kind === 'italic') return `<em>${escape(p.text)}</em>`;
        if (p.kind === 'link') {
          const url = p.href.startsWith('/') ? (site ? site + p.href : '') : p.href;
          return url ? `<a href="${escape(url)}" style="color:#5B3DF5;">${escape(p.text)}</a>` : escape(p.text);
        }
        return escape(p.text);
      })
      .join('');
  return parseBlocks(content)
    .map((b) =>
      b.kind === 'p'
        ? `<p style="margin:0 0 16px;font-size:15px;line-height:23px;">${b.lines.map(inline).join('<br>')}</p>`
        : `<ul style="margin:0 0 16px;padding-left:22px;font-size:15px;line-height:23px;">${b.items.map((i) => `<li style="margin:0 0 6px;">${inline(i)}</li>`).join('')}</ul>`,
    )
    .join('\n');
};
