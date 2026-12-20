import { ArrowRight, PartyPopper, RotateCcw } from 'lucide-react';
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { GUIDES, type GuideContent } from '../../data/guides.ts';
import type { GuideProgress } from '../../types/guide.ts';

interface GuideCompleteProps {
  guide: GuideContent;
  progress: GuideProgress;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onStep: (index: number) => void;
  onRestart: () => void;
}

// After the last step. Somebody who jumped ahead sees what they left out.
export default function GuideComplete({ guide, progress, headingRef, onStep, onRestart }: GuideCompleteProps) {
  const { user } = useAuth();
  const left = guide.steps.map((step, index) => ({ step, index })).filter(({ step }) => !progress.completedSteps.includes(step.id));
  const other = GUIDES[guide.type === 'customer' ? 'seller' : 'customer'];
  const sellerNext = !user
    ? { to: '/register?type=seller', label: 'Become a Seller' }
    : user.role === 'seller'
      ? { to: '/seller', label: 'Open Seller Center' }
      : null;
  const next = guide.type === 'customer' ? { to: '/shop', label: 'Start Shopping' } : sellerNext;

  return (
    <div className="hiw-done">
      <span className="hiw-done__icon" aria-hidden="true">
        <PartyPopper size={38} />
      </span>
      <h2 ref={headingRef} tabIndex={-1}>
        {left.length ? 'You’ve reached the end' : guide.done.title}
      </h2>
      {left.length ? (
        <>
          <p>
            You’ve done {progress.completedSteps.length} of {guide.steps.length} steps. Still open:
          </p>
          <ul className="hiw-done__left">
            {left.map(({ step, index }) => (
              <li key={step.id}>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => onStep(index)}>
                  {index + 1}. {step.title}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{guide.done.text}</p>
      )}
      <div className="hiw-done__actions">
        {next && (
          <Link to={next.to} className="btn btn--primary">
            {next.label} <ArrowRight size={17} aria-hidden="true" />
          </Link>
        )}
        <Link to={other.path} className="btn btn--ghost">
          See the {other.name}
        </Link>
        <button type="button" className="btn btn--ghost" onClick={onRestart}>
          <RotateCcw size={16} aria-hidden="true" /> Restart guide
        </button>
      </div>
      {!left.length && <p className="hiw-done__hint">You can open any step again from the list.</p>}
    </div>
  );
}
