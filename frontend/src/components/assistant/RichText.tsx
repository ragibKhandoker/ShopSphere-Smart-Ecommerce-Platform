import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

// Plain text with a little formatting, for assistant answers and Help Center articles (docs/AI_TOOL_BASED_ANSWERS.md).
// Understood: blank lines between paragraphs, "- " / "* " / "1. " list items, **bold**, and [text](/path) links.
// Everything becomes React elements; nothing is ever inserted as HTML, so no text can run in the page.
// Links: paths inside the shop open in the app; https links (e.g. a courier's tracking page) open in a new tab;
// anything else is shown as text.

const INLINE = /(\*\*[^*\n]+\*\*|\[[^\]\n]{1,200}\]\([^)\s]{1,500}\))/g;

const linkTo = (label: string, href: string, key: number): ReactNode => {
  if (/^\/(?!\/)/.test(href)) {
    return (
      <Link key={key} to={href}>
        {label}
      </Link>
    );
  }
  if (/^https:\/\//i.test(href)) {
    return (
      <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow">
        {label}
      </a>
    );
  }
  return label;
};

const inline = (text: string): ReactNode[] =>
  text.split(INLINE).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) return linkTo(link[1], link[2], i);
    return <Fragment key={i}>{part}</Fragment>;
  });

type Block = { kind: 'p'; lines: string[] } | { kind: 'ul' | 'ol'; items: string[] };

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d{1,2}[.)]\s+/;

const blocksOf = (text: string): Block[] => {
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const last = blocks.at(-1);
    if (!line.trim()) {
      blocks.push({ kind: 'p', lines: [] });
      continue;
    }
    const kind = BULLET.test(line) ? 'ul' : NUMBER.test(line) ? 'ol' : null;
    if (kind) {
      const item = line.replace(kind === 'ul' ? BULLET : NUMBER, '');
      if (last?.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else if (last?.kind === 'p') last.lines.push(line.replace(/^#{1,6}\s+/, ''));
    else blocks.push({ kind: 'p', lines: [line.replace(/^#{1,6}\s+/, '')] });
  }
  return blocks.filter((b) => (b.kind === 'p' ? b.lines.length > 0 : b.items.length > 0));
};

export default function RichText({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`rich-text ${className}`}>
      {blocksOf(text).map((block, i) => {
        if (block.kind === 'p') {
          return (
            <p key={i}>
              {block.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(line)}
                </Fragment>
              ))}
            </p>
          );
        }
        const List = block.kind;
        return (
          <List key={i}>
            {block.items.map((item, j) => (
              <li key={j}>{inline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
