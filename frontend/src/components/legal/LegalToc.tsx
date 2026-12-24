import { ChevronDown, List } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { LegalSection } from '../../utils/legal.ts';

/** The section being read: the last one whose heading has passed the top of the window. */
const useActiveSection = (ids: string[]) => {
  const [active, setActive] = useState(ids[0] ?? '');
  const key = ids.join(' ');
  useEffect(() => {
    const list = key.split(' ').filter(Boolean);
    let frame = 0;
    const read = () => {
      frame = 0;
      const passed = list.filter((id) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < 200);
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setActive((atEnd ? list.at(-1) : passed.at(-1)) ?? list[0] ?? '');
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [key]);
  return active;
};

/** "On this page": beside the text and always in view on a wide screen, a box to open on a small one. */
export default function LegalToc({ sections }: { sections: LegalSection[] }) {
  const entries = sections.filter((s) => s.id);
  const active = useActiveSection(entries.map((s) => s.id));
  const box = useRef<HTMLDetailsElement>(null);
  if (entries.length < 2) return null;

  const links = (onClick?: () => void) => (
    <ol>
      {entries.map((s) => (
        <li key={s.id}>
          <a href={`#${s.id}`} aria-current={active === s.id ? 'location' : undefined} onClick={onClick}>
            {s.heading}
          </a>
        </li>
      ))}
    </ol>
  );

  return (
    <>
      <nav className="legal-toc legal-toc--side" aria-label="On this page">
        <strong>On this page</strong>
        {links()}
      </nav>
      <details className="legal-toc legal-toc--box" ref={box}>
        <summary>
          <List size={17} aria-hidden="true" /> On this page
          <ChevronDown size={17} className="legal-toc__arrow" aria-hidden="true" />
        </summary>
        <nav aria-label="On this page">{links(() => box.current?.removeAttribute('open'))}</nav>
      </details>
    </>
  );
}
