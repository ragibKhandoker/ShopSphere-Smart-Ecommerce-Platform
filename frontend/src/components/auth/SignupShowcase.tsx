import { BadgeCheck, PackageCheck, Star, TrendingDown, Truck, Wallet } from 'lucide-react';

/** Two glass notification cards floating over the register photo: a taste of the member experience. */
export function SignupFloatCards() {
  return (
    <div className="float-cards" aria-hidden="true">
      <div className="float-card float-card--a">
        <span className="float-card__icon float-card__icon--green">
          <PackageCheck size={18} />
        </span>
        <div>
          <strong>Order delivered</strong>
          <small>Dhanmondi, Dhaka · just now</small>
        </div>
      </div>
      <div className="float-card float-card--b">
        <span className="float-card__icon float-card__icon--orange">
          <TrendingDown size={18} />
        </span>
        <div>
          <strong>Price drop on your wishlist</strong>
          <small>Wireless headphones · −28%</small>
        </div>
      </div>
    </div>
  );
}

const AVATARS = [
  { initials: 'RA', tone: 'a' },
  { initials: 'NS', tone: 'b' },
  { initials: 'TK', tone: 'c' },
  { initials: 'MH', tone: 'd' },
];

/** Avatar stack with a rating line: shoppers who already joined. */
export function SignupProof() {
  return (
    <div className="signup-proof">
      <div className="signup-proof__avatars" aria-hidden="true">
        {AVATARS.map((a) => (
          <span key={a.initials} className={`signup-proof__avatar tone-${a.tone}`}>
            {a.initials}
          </span>
        ))}
      </div>
      <div className="signup-proof__text">
        <strong>Loved by shoppers across Bangladesh</strong>
        <span className="signup-proof__stars" aria-label="Rated 4.8 out of 5">
          {Array.from({ length: 5 }, (_, i) => (
            <Star key={i} size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          ))}
          <em>4.8 / 5 average rating</em>
        </span>
      </div>
    </div>
  );
}

const PERKS = [
  { icon: Truck, label: 'Free delivery over ৳999' },
  { icon: Wallet, label: 'bKash, Nagad & cards' },
  { icon: BadgeCheck, label: '100% genuine brands' },
];

/** Perk chips with icons, at the bottom of the photo panel. */
export function SignupPerks() {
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
