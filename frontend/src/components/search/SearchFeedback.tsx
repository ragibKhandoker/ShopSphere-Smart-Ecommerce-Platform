import type { SearchFeedbackRating, SearchFeedbackReason } from '@shopsphere/shared';
import { CheckCircle2, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { searchApi } from '../../api/searchApi.ts';

// "Was this search helpful?" under Smart search results (docs/SEARCH_ANALYTICS.md). Never a popup and never in the
// way: one tap is enough, a reason and a comment are optional. Remembered for this tab (sessionStorage), so going
// back to the same results doesn't ask again. The answer can be changed.

const STORAGE_KEY = 'ss_search_feedback';
const COMMENT_MAX = 500;

const REASONS: Record<SearchFeedbackRating, { value: SearchFeedbackReason; label: string }[]> = {
  positive: [
    { value: 'relevant', label: 'Relevant results' },
    { value: 'found_it', label: 'Found what I wanted' },
    { value: 'other', label: 'Something else' },
  ],
  negative: [
    { value: 'not_relevant', label: 'Results weren’t relevant' },
    { value: 'not_found', label: 'Couldn’t find what I wanted' },
    { value: 'too_many_unrelated', label: 'Too many unrelated products' },
    { value: 'inaccurate', label: 'Wrong price, brand or category' },
    { value: 'other', label: 'Something else' },
  ],
};

const remembered = (): Record<string, SearchFeedbackRating> => {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, SearchFeedbackRating>;
  } catch {
    return {};
  }
};

const remember = (searchId: string, rating: SearchFeedbackRating) => {
  try {
    const all = remembered();
    all[searchId] = rating;
    // Only the last few searches: it's for going back, not a history.
    const kept = Object.fromEntries(Object.entries(all).slice(-30));
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    /* private mode: it just asks again */
  }
};

type Step = 'ask' | 'details' | 'sending' | 'done';

export default function SearchFeedback({ searchId }: { searchId: string }) {
  const id = useId();
  const [rating, setRating] = useState<SearchFeedbackRating | null>(null);
  const [reason, setReason] = useState<SearchFeedbackReason | ''>('');
  const [comment, setComment] = useState('');
  const [step, setStep] = useState<Step>('ask');
  const [error, setError] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);

  // A new search: ask again, unless this one was answered in this tab.
  useEffect(() => {
    const earlier = remembered()[searchId];
    setRating(earlier ?? null);
    setStep(earlier ? 'done' : 'ask');
    setReason('');
    setComment('');
    setError('');
    setDetailsOpen(false);
  }, [searchId]);

  const send = async (chosen: SearchFeedbackRating, withDetails: boolean) => {
    setStep('sending');
    setError('');
    try {
      await searchApi.feedback({
        searchId,
        rating: chosen,
        ...(withDetails && reason && { reason }),
        ...(withDetails && comment.trim() && { comment: comment.trim() }),
      });
      remember(searchId, chosen);
      setDetailsOpen(!withDetails);
      setStep(withDetails ? 'done' : 'details');
    } catch (err) {
      setError((err as Error).message || 'Couldn’t send your feedback. Please try again.');
      setStep(withDetails ? 'details' : 'ask');
    }
  };

  /** One tap sends the rating at once; the details are an optional second step. */
  const choose = (chosen: SearchFeedbackRating) => {
    setRating(chosen);
    setReason('');
    setDetailsOpen(false);
    void send(chosen, false);
  };

  const submitDetails = (e: FormEvent) => {
    e.preventDefault();
    if (!rating) return;
    if (!reason && !comment.trim()) {
      setStep('done');
      return;
    }
    void send(rating, true);
  };

  if (step === 'done') {
    return (
      <section className="search-feedback is-done" aria-live="polite">
        <CheckCircle2 size={18} aria-hidden="true" />
        <p>Thanks for your feedback! It helps us improve search.</p>
        <button type="button" className="search-feedback__link" onClick={() => {
            setDetailsOpen(false);
            setStep('ask');
          }}
        >
          Change answer
        </button>
      </section>
    );
  }

  return (
    <section className="search-feedback" aria-labelledby={`${id}-q`}>
      <div className="search-feedback__ask">
        <p id={`${id}-q`}>Was this search helpful?</p>
        <div className="search-feedback__buttons" role="group" aria-labelledby={`${id}-q`}>
          <button type="button" className={`search-feedback__btn${rating === 'positive' ? ' is-on' : ''}`} aria-pressed={rating === 'positive'} disabled={step === 'sending'} onClick={() => choose('positive')}>
            <ThumbsUp size={16} aria-hidden="true" /> Yes
          </button>
          <button type="button" className={`search-feedback__btn${rating === 'negative' ? ' is-on is-negative' : ''}`} aria-pressed={rating === 'negative'} disabled={step === 'sending'} onClick={() => choose('negative')}>
            <ThumbsDown size={16} aria-hidden="true" /> No
          </button>
        </div>
      </div>

      {error && (
        <p className="search-feedback__error" role="alert">
          {error}
        </p>
      )}

      {rating && detailsOpen && (
        <form className="search-feedback__details" onSubmit={submitDetails}>
          <p className="search-feedback__thanks" aria-live="polite">
            Thanks! Want to tell us more? <span>(optional)</span>
          </p>
          <fieldset>
            <legend className="sr-only">Reason</legend>
            <div className="search-feedback__reasons">
              {REASONS[rating].map((r) => (
                <label key={r.value} className={`search-feedback__reason${reason === r.value ? ' is-on' : ''}`}>
                  <input type="radio" name={`${id}-reason`} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
                  {r.label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="search-feedback__comment">
            <span className="sr-only">Comment</span>
            <textarea
              rows={2}
              maxLength={COMMENT_MAX}
              placeholder={rating === 'negative' ? 'What were you looking for? (please don’t include personal details)' : 'Anything else? (please don’t include personal details)'}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <small>
              {comment.length}/{COMMENT_MAX}
            </small>
          </label>
          <div className="search-feedback__actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={step === 'sending'}>
              {step === 'sending' ? 'Sending…' : 'Send'}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={step === 'sending'} onClick={() => setStep('done')}>
              No thanks
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
