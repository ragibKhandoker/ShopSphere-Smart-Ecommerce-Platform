import { Link } from 'react-router-dom';
import { parseBlocks, type Inline } from '../../utils/messageFormat.ts';

/** One line: React elements only, never HTML, so whatever the message says is shown as text. */
function Line({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === 'bold') return <strong key={i}>{p.text}</strong>;
        if (p.kind === 'italic') return <em key={i}>{p.text}</em>;
        if (p.kind === 'link')
          return p.href.startsWith('/') ? (
            <Link key={i} to={p.href}>
              {p.text}
            </Link>
          ) : (
            <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow">
              {p.text}
            </a>
          );
        return <span key={i}>{p.text}</span>;
      })}
    </>
  );
}

/** An admin message's text with its little formatting (**bold**, *italic*, "- " lists, [links](/page)). */
export default function MessageContent({ content, className = '' }: { content: string; className?: string }) {
  const blocks = parseBlocks(content);
  return (
    <div className={`msg-content ${className}`}>
      {blocks.map((b, i) =>
        b.kind === 'p' ? (
          <p key={i}>
            {b.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                <Line parts={line} />
              </span>
            ))}
          </p>
        ) : (
          <ul key={i}>
            {b.items.map((item, j) => (
              <li key={j}>
                <Line parts={item} />
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
