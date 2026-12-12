import { useWishlist } from '../../context/WishlistContext.tsx';

/** How many products are saved, as a badge. Nothing when there are none. */
export default function WishlistCount({ className = 'badge' }: { className?: string }) {
  const { count } = useWishlist();
  return count > 0 ? <span className={className}>{count > 99 ? '99+' : count}</span> : null;
}
