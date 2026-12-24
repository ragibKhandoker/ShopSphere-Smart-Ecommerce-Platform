import { BadgeCheck, BellRing, Boxes, ClipboardCheck, PackagePlus, ShoppingCart, Store } from 'lucide-react';

/** Two glass cards floating over the seller sign-up photo: what running a shop here looks like. */
export function SellerFloatCards() {
  return (
    <div className="float-cards" aria-hidden="true">
      <div className="float-card float-card--a">
        <span className="float-card__icon float-card__icon--green">
          <ShoppingCart size={18} />
        </span>
        <div>
          <strong>New order received</strong>
          <small>2 × Wireless earbuds · just now</small>
        </div>
      </div>
      <div className="float-card float-card--b">
        <span className="float-card__icon float-card__icon--orange">
          <BellRing size={18} />
        </span>
        <div>
          <strong>Low stock alert</strong>
          <small>Only 3 left · restock soon</small>
        </div>
      </div>
    </div>
  );
}

const STEPS = [
  { icon: Store, title: 'Create your seller account', text: 'Your name, email and a password' },
  { icon: ClipboardCheck, title: 'Set up your shop', text: 'Add its name; an admin approves it' },
  { icon: PackagePlus, title: 'List products and sell', text: 'Go live to shoppers nationwide' },
];

/** How opening a shop works, as three numbered steps on the photo panel. */
export function SellerSteps() {
  return (
    <ol className="seller-steps">
      {STEPS.map(({ icon: Icon, title, text }, i) => (
        <li key={title}>
          <span className="seller-steps__num" aria-hidden="true">
            {i + 1}
          </span>
          <Icon size={18} aria-hidden="true" className="seller-steps__icon" />
          <div>
            <strong>{title}</strong>
            <small>{text}</small>
          </div>
        </li>
      ))}
    </ol>
  );
}

const PERKS = [
  { icon: Boxes, label: 'Stock & order tracking' },
  { icon: BellRing, label: 'Low-stock alerts' },
  { icon: BadgeCheck, label: 'Verified seller badge' },
];

export function SellerPerks() {
  return (
    <ul className="auth__chips">
      {PERKS.map(({ icon: Icon, label }) => (
        <li key={label}>
          <Icon size={14} aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  );
}
