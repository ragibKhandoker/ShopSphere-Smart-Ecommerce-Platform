import type { SellerModerationListResponse } from '@shopsphere/shared';
import { AlertTriangle, ChevronRight, Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerModerationApi } from '../../api/moderationApi.ts';
import { ModerationStatusBadge } from '../moderation/moderationUi.tsx';

// Seller > My products: listings that are held by moderation and need the seller (or are waiting for an admin).
// Shows nothing when every listing is live.

export default function ModerationAttention() {
  const [data, setData] = useState<SellerModerationListResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    sellerModerationApi
      .listings({ status: 'attention', limit: 5 }, controller.signal)
      .then(setData)
      .catch(() => {}); // Optional: the products table below still works without it.
    return () => controller.abort();
  }, []);

  if (!data) return null;
  const waiting = data.counts.pending_review + data.counts.checking;
  if (data.counts.attention === 0 && waiting === 0) return null;

  return (
    <section className="mod-attention" aria-labelledby="mod-attention-title">
      <header>
        {data.counts.attention > 0 ? <AlertTriangle size={18} aria-hidden="true" /> : <Clock size={18} aria-hidden="true" />}
        <div>
          <h3 id="mod-attention-title">
            {data.counts.attention > 0
              ? `${data.counts.attention} listing${data.counts.attention === 1 ? ' needs' : 's need'} your attention`
              : `${waiting} listing${waiting === 1 ? ' is' : 's are'} waiting for review`}
          </h3>
          <p>
            {data.counts.attention > 0
              ? 'These aren’t visible to shoppers. Open one to see what to change, then save it to have it checked again.'
              : 'An administrator will decide soon; you’ll get a notification.'}
            {data.counts.attention > 0 && waiting > 0 && ` ${waiting} more ${waiting === 1 ? 'is' : 'are'} waiting for an administrator.`}
          </p>
        </div>
      </header>
      {data.listings.length > 0 && (
        <ul>
          {data.listings.map((l) => (
            <li key={l.productId}>
              <Link to={`/seller/products/${l.productId}/edit`}>
                {l.image ? <img src={l.image} alt="" width={36} height={36} loading="lazy" /> : <span className="mod-listing__noimg" aria-hidden="true" />}
                <span className="mod-attention__title">{l.title}</span>
                <ModerationStatusBadge status={l.moderation.status} />
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.total > data.listings.length && <p className="mod-sub">And {data.total - data.listings.length} more: look for the review badge in the Status column.</p>}
    </section>
  );
}
