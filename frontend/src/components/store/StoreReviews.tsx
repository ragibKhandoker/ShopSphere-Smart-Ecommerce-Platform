import { AlertCircle, BadgeCheck, MessageSquareText, Star } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { storeApi } from '../../api/storeApi.ts';
import useApi from '../../hooks/useApi.js';
import type { Stars, StoreReview } from '../../types/store.ts';
import { readPage } from '../../utils/productFilters.ts';
import { fixedImg } from '../../utils/image.js';
import { shortDate } from '../../utils/relativeTime.ts';
import { storeUrl } from '../../utils/stores.ts';
import { EmptyState } from '../account/AccountPanel.tsx';
import Avatar from '../account/Avatar.tsx';
import Pagination from '../common/Pagination.tsx';
import Rating from '../product/Rating.jsx';

const PAGE_SIZE = 10;
const STARS: Stars[] = [5, 4, 3, 2, 1];

/** Average, how the stars are spread, and the reviews. ?stars= and ?page= are in the URL. */
export default function StoreReviews({ slug }: { slug: string }) {
  const [params] = useSearchParams();
  const page = readPage(params);
  const stars = STARS.find((s) => String(s) === params.get('stars'));
  const [attempt, setAttempt] = useState(0);
  const { data, loading, error } = useApi(() => storeApi.reviews(slug, { page, limit: PAGE_SIZE, rating: stars }), [slug, page, stars, attempt]);

  const href = (chosen: Stars | undefined, to = 1) =>
    `${storeUrl(slug, 'reviews')}${chosen ? `&stars=${chosen}` : ''}${to > 1 ? `&page=${to}` : ''}`;

  if (error) {
    return (
      <EmptyState
        icon={<AlertCircle size={26} />}
        title="Couldn’t load the reviews"
        action={
          <button type="button" className="btn btn--ghost" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        }
      >
        {error}
      </EmptyState>
    );
  }
  if (!data) {
    return (
      <div className="store-reviews" aria-busy="true" aria-label="Loading reviews">
        <span className="skeleton store-reviews__loading" />
        <span className="skeleton store-reviews__loading" />
      </div>
    );
  }

  const { summary } = data;
  if (!summary.reviews) {
    return (
      <EmptyState icon={<MessageSquareText size={26} />} title="No reviews yet">
        Customers can review a product once their order of it has been delivered.
      </EmptyState>
    );
  }

  return (
    <div className="store-reviews">
      <section className="store-reviews__summary" aria-label="Rating summary">
        <div className="store-reviews__average">
          <strong>{summary.rating.toFixed(1)}</strong>
          <Rating value={summary.rating} count={undefined} size={18} />
          <span>
            {summary.reviews.toLocaleString('en-IN')} {summary.reviews === 1 ? 'review' : 'reviews'}
          </span>
        </div>
        <ul className="store-reviews__bars">
          {STARS.map((s) => {
            const n = summary.stars[s];
            const share = Math.round((n / summary.reviews) * 100);
            return (
              <li key={s}>
                {/* Choosing the open one again shows every review. */}
                <Link to={href(stars === s ? undefined : s)} aria-current={stars === s ? 'true' : undefined} aria-label={`${s} stars: ${n} (${share}%)`}>
                  <span>
                    {s} <Star size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  </span>
                  <span className="store-reviews__bar">
                    <span style={{ width: `${share}%` }} />
                  </span>
                  <span>{n.toLocaleString('en-IN')}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section className={loading ? 'is-loading' : ''} aria-label="Reviews" aria-busy={loading}>
        {stars && (
          <p className="store-reviews__filter">
            Showing {stars}-star reviews. <Link to={href(undefined)}>Show all</Link>
          </p>
        )}
        {data.reviews.length ? (
          <ul className="store-reviews__list">
            {data.reviews.map((r) => (
              <Review key={r.id} review={r} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={<MessageSquareText size={26} />}
            title={stars && !summary.stars[stars] ? `No ${stars}-star reviews` : 'There are no more reviews on this page'}
            action={
              <Link to={href(undefined)} className="btn btn--ghost">
                Show all reviews
              </Link>
            }
          >
            Take a look at the others.
          </EmptyState>
        )}
        <Pagination page={data.page} pages={data.pages} hrefFor={(to) => href(stars, to)} />
      </section>
    </div>
  );
}

function Review({ review: { rating, comment, createdAt, customer, product } }: { review: StoreReview }) {
  const item = (
    <>
      {product.image && <img {...fixedImg(product.image, 40)} alt="" width={40} height={40} loading="lazy" decoding="async" />}
      <span>{product.title}</span>
    </>
  );
  return (
    <li className="store-review">
      <Avatar user={customer} size={42} />
      <div>
        <p className="store-review__head">
          <strong>{customer.name}</strong>
          <span className="store-review__verified">
            <BadgeCheck size={14} aria-hidden="true" /> Verified purchase
          </span>
          <time dateTime={createdAt}>{shortDate(createdAt)}</time>
        </p>
        <Rating value={rating} count={undefined} />
        {comment && <p className="store-review__text">{comment}</p>}
        {product.id ? (
          <Link to={`/product/${product.id}`} className="store-review__product">
            {item}
          </Link>
        ) : (
          <span className="store-review__product">{item}</span>
        )}
      </div>
    </li>
  );
}
