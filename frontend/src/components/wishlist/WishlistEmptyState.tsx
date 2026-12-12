import { Heart } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../account/AccountPanel.tsx';

export default function WishlistEmptyState() {
  return (
    <EmptyState
      icon={<Heart size={26} />}
      title="Your Wishlist is Empty"
      action={
        <Link to="/shop" className="btn btn--primary">
          Continue Shopping
        </Link>
      }
    >
      Save your favorite products here and come back whenever you’re ready.
    </EmptyState>
  );
}
