import type { LegalSection } from '../../utils/legal.ts';
import RichText from '../assistant/RichText.tsx';

/** The sections of a legal page. RichText makes React elements of the text, never HTML. */
export default function LegalContent({ sections, className = '' }: { sections: LegalSection[]; className?: string }) {
  return (
    <div className={`legal-content ${className}`}>
      {sections.map((s, i) => (
        <section key={s.id || i} id={s.id || undefined} aria-labelledby={s.id ? `${s.id}-title` : undefined}>
          {s.heading && <h2 id={`${s.id}-title`}>{s.heading}</h2>}
          {s.parts.map((p, j) => (
            <div key={j} className="legal-content__part">
              {p.heading && <h3>{p.heading}</h3>}
              {p.text.trim() && <RichText text={p.text} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
