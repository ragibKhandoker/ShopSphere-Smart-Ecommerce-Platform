import { useEffect, useSyncExternalStore } from 'react';
import { campaignApi } from '../api/campaignApi.ts';
import { serverClock, syncServerClock } from '../utils/serverClock.ts';
import useSecondTick from './useSecondTick.ts';

let syncing: Promise<unknown> | null = null;

/**
 * Now by the server's clock, every second. Pages that got serverTime from a campaign reply have synced the
 * clock already; others (a product page) ask the server once.
 */
export default function useServerNow() {
  const local = useSecondTick();
  const offset = useSyncExternalStore(serverClock.subscribe, serverClock.offset, serverClock.offset);
  useEffect(() => {
    if (serverClock.isSynced() || syncing) return;
    syncing = campaignApi
      .overview()
      .then((res) => syncServerClock(res.serverTime))
      .catch(() => {})
      .finally(() => {
        syncing = null;
      });
  }, []);
  return local + offset;
}
