import { Loader2, MessageSquarePlus, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { reviewApi } from '../../api/reviewApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { OrderItem } from '../../types/order.ts';
import type { MyReview } from '../../types/store.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

const MAX_LENGTH = 1000;
const WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

interface ItemReviewProps {
  item: OrderItem;
  review?: MyReview;
  /** null: deleted. */
  onChange: (productId: string, review: MyReview | null) => void;
}

/** Rating a delivered product from a seller's store: the button under the item, and its dialog. */
export default function ItemReview({ item, review, onChange }: ItemReviewProps) {
  const { notify } = useShop();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState('');

  const start = () => {
    setRating(review?.rating ?? 0);
    setComment(review?.comment ?? '');
    setError('');
    setOpen(true);
  };
  const run = async (what: 'save' | 'delete') => {
    setBusy(what);
    setError('');
    try {
      if (what === 'save') {
        const res = await reviewApi.save({ productId: item.product, rating, comment });
        onChange(item.product, res.review);
        notify(res.message);
      } else {
        const res = await reviewApi.remove(item.product);
        onChange(item.product, null);
        notify(res.message);
      }
      setOpen(false);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button type="button" className="item-review__open" onClick={start}>
        {review ? <Star size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" /> : <MessageSquarePlus size={14} aria-hidden="true" />}
        {review ? `You rated it ${review.rating}/5 · Edit review` : 'Write a review'}
      </button>
      <ConfirmDialog
        open={open}
        tone="primary"
        title={review ? 'Edit your review' : 'How was it?'}
        message={item.title}
        confirmLabel={review ? 'Save review' : 'Post review'}
        busy={busy !== null}
        confirmDisabled={!rating}
        onConfirm={() => run('save')}
        onCancel={() => setOpen(false)}
      >
        <fieldset className="item-review__stars">
          <legend className="sr-only">Your rating</legend>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={n <= rating ? 'is-on' : ''} title={WORDS[n]}>
              <input type="radio" name={`rating-${item.product}`} value={n} checked={rating === n} onChange={() => setRating(n)} aria-label={`${n} stars, ${WORDS[n]}`} />
              <Star size={30} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            </label>
          ))}
          <span>{WORDS[rating]}</span>
        </fieldset>
        <label className="pf-field">
          <span className="pf-field__label">
            Your review <span className="field__optional">(optional)</span>
          </span>
          <textarea rows={4} maxLength={MAX_LENGTH} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What did you like or dislike?" />
          <span className="pf-field__hint">
            Public, with your first name and photo. {comment.length}/{MAX_LENGTH}
          </span>
        </label>
        {review && (
          <button type="button" className="item-review__delete" onClick={() => run('delete')} disabled={busy !== null}>
            {busy === 'delete' ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />} Delete my review
          </button>
        )}
        {error && (
          <p className="form-alert" role="alert">
            {error}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
