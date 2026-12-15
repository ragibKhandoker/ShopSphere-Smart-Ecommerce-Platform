import { Check, Loader2, MessageCircle, Settings, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import useStoreFollow from '../../hooks/useStoreFollow.ts';
import type { PublicStore } from '../../types/store.ts';
import { storeUrl } from '../../utils/stores.ts';
import ChatWithSellerButton from '../chat/ChatWithSellerButton.tsx';

/** Follow, chat and contact; on the seller's own store, the way to its settings. */
export default function StoreActions({ store, onFollowers }: { store: PublicStore; onFollowers: (count: number) => void }) {
  const { following, busy, isOwn, toggle } = useStoreFollow(store, onFollowers);
  const FollowIcon = busy ? Loader2 : following ? Check : UserPlus;
  return (
    <>
      {isOwn ? (
        <Link to="/seller/shop" className="btn btn--primary">
          <Settings size={17} aria-hidden="true" /> Manage store
        </Link>
      ) : (
        <button type="button" className={`btn ${following ? 'btn--ghost' : 'btn--primary'}`} onClick={toggle} disabled={busy} aria-pressed={following}>
          <FollowIcon size={17} className={busy ? 'spin' : ''} aria-hidden="true" /> {following ? 'Following' : 'Follow'}
        </button>
      )}
      {!isOwn && <ChatWithSellerButton store={store.slug} />}
      {(store.contactEmail || store.contactPhone) && (
        <Link to={`${storeUrl(store.slug, 'about')}#contact`} className="btn btn--ghost">
          <MessageCircle size={17} aria-hidden="true" /> Contact seller
        </Link>
      )}
    </>
  );
}
