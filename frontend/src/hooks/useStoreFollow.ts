import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { storeApi } from '../api/storeApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import type { PublicStore } from '../types/store.ts';
import { readApiError } from '../utils/accountValidation.ts';

/** Following a store. `onCount`: the number of followers, whenever the server tells it. */
export default function useStoreFollow(store: PublicStore, onCount: (followers: number) => void) {
  const { user } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const isOwn = user?.seller?.slug === store.slug;
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);

  const userId = user?.id;
  useEffect(() => {
    setFollowing(false);
    if (!userId || isOwn) return;
    let cancelled = false;
    storeApi
      .following(store.slug)
      .then((res) => !cancelled && setFollowing(res.following))
      .catch(() => {}); // the button then says "Follow", and following twice does no harm
    return () => {
      cancelled = true;
    };
  }, [store.slug, userId, isOwn]);

  const toggle = async () => {
    if (!userId) {
      notify('Sign in to follow stores', { variant: 'info' });
      navigate('/login', { state: { from: location } });
      return;
    }
    setBusy(true);
    try {
      const res = await (following ? storeApi.unfollow(store.slug) : storeApi.follow(store.slug));
      setFollowing(res.following);
      onCount(res.followers);
      notify(res.following ? `You’re following ${store.shopName}` : `You unfollowed ${store.shopName}`);
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return { following, busy, isOwn, toggle };
}
