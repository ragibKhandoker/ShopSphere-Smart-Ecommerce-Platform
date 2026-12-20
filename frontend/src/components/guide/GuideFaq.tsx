import { ChevronDown } from 'lucide-react';
import type { GuideContent } from '../../data/guides.ts';

// <details> is an accordion that works with the keyboard, screen readers and "find in page" by itself.
export default function GuideFaq({ faq }: { faq: GuideContent['faq'] }) {
  return (
    <section className="hiw-faq" aria-labelledby="hiw-faq-title">
      <h2 id="hiw-faq-title">Frequently asked questions</h2>
      {faq.map(({ question, answer }) => (
        <details key={question}>
          <summary>
            {question}
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <p>{answer}</p>
        </details>
      ))}
    </section>
  );
}
