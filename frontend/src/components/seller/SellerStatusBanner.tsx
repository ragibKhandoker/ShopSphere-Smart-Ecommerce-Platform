import { BadgeCheck, CircleAlert, Clock3, Store } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { SellerInfo } from '../../types/account.ts';
import { formatDate } from '../../utils/orderStatus.ts';

/** Small pill with the shop's review status: icon + words, never colour alone. */
export function SellerStatusPill({ status }: { status: SellerInfo['status'] }) {
  const map = {
    pending: { icon: Clock3, label: 'Under review' },
    approved: { icon: BadgeCheck, label: 'Verified seller' },
    rejected: { icon: CircleAlert, label: 'Not approved' },
  } as const;
  const { icon: Icon, label } = map[status];
  return (
    <span className={`seller-pill seller-pill--${status}`}>
      <Icon size={14} aria-hidden="true" /> {label}
    </span>
  );
}

// Banner at the top of Seller Center pages while the shop isn't approved yet. `seller` null: it isn't set up yet.
export default function SellerStatusBanner({ seller, children }: { seller: SellerInfo | null; children?: ReactNode }) {
  if (!seller) {
    return (
      <div className="seller-banner seller-banner--pending" role="status">
        <span className="seller-banner__icon" aria-hidden="true">
          <Store size={20} />
        </span>
        <div>
          <strong>Set up your shop to start selling</strong>
          <p>Add your shop’s name and details and save them. An admin then reviews your shop, and you can add products once it’s approved.</p>
        </div>
        {children}
      </div>
    );
  }

  if (seller.status === 'approved') return null;

  if (seller.status === 'pending') {
    return (
      <div className="seller-banner seller-banner--pending" role="status">
        <span className="seller-banner__icon" aria-hidden="true">
          <Clock3 size={20} />
        </span>
        <div>
          <strong>Your shop is under review</strong>
          <p>
            We received your application on {formatDate(seller.appliedAt)}. You can finish your shop details now; adding
            products opens as soon as an admin approves {seller.shopName}.
          </p>
        </div>
        <Link to="/seller/shop" className="btn btn--ghost btn--sm">
          Shop settings
        </Link>
      </div>
    );
  }

  return (
    <div className="seller-banner seller-banner--rejected" role="alert">
      <span className="seller-banner__icon" aria-hidden="true">
        <CircleAlert size={20} />
      </span>
      <div>
        <strong>Your seller application wasn’t approved</strong>
        <p>
          {seller.statusReason ? <>Reason: “{seller.statusReason}”. </> : null}
          Update your shop details to send it for review again.
        </p>
      </div>
      <Link to="/seller/shop" className="btn btn--primary btn--sm">
        Update shop details
      </Link>
    </div>
  );
}
