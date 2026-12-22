// Is the shop reachable? (docs/PWA.md) The browser's online / offline events say whether the device has a network;
// the API calls themselves (api/client.ts) say whether ShopSphere answers. navigator.onLine alone isn't trusted:
// it can be true on a Wi-Fi with no Internet, or while the server is down.
//
//   online        the API answered recently (or nothing says otherwise)
//   offline       the device has no network
//   unreachable   the device is online, but the API didn't answer: checked again in the background
import { API_BASE_URL } from '../config/api.ts';
import { createStore } from './store.ts';

export type NetworkStatus = 'online' | 'offline' | 'unreachable';

export interface NetworkState {
  status: NetworkStatus;
  /** Just came back: shown briefly. */
  recovered: boolean;
}

export const networkStore = createStore<NetworkState>({
  status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online',
  recovered: false,
});

const RECHECK = [3_000, 6_000, 12_000, 30_000, 60_000];
let attempt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let recoveredTimer: ReturnType<typeof setTimeout> | undefined;

const back = () => {
  if (networkStore.get().status === 'online') return;
  attempt = 0;
  clearTimeout(timer);
  networkStore.set({ status: 'online', recovered: true });
  clearTimeout(recoveredTimer);
  recoveredTimer = setTimeout(() => networkStore.set({ recovered: false }), 4_000);
};

/** One light call to the API's health check, past every cache. */
export const checkConnection = async () => {
  clearTimeout(timer);
  try {
    const res = await fetch(`${API_BASE_URL}/health`, { cache: 'no-store', credentials: 'omit' });
    // 503 = the API is up but its database isn't: still reachable, the call itself will say what is wrong.
    if (res.status < 500 || res.status === 503) {
      back();
      return true;
    }
  } catch {
    // Not reachable.
  }
  const status: NetworkStatus = navigator.onLine === false ? 'offline' : 'unreachable';
  networkStore.set({ status, recovered: false });
  timer = setTimeout(checkConnection, RECHECK[Math.min(attempt++, RECHECK.length - 1)]);
  return false;
};

/** Called by api/client.ts after every call. */
export const reportReachable = () => back();
export const reportUnreachable = () => {
  const { status } = networkStore.get();
  if (status === 'online') {
    networkStore.set({ status: navigator.onLine === false ? 'offline' : 'unreachable', recovered: false });
    timer = setTimeout(checkConnection, RECHECK[0]);
  }
};

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => {
    clearTimeout(timer);
    networkStore.set({ status: 'offline', recovered: false });
  });
  // The device has a network again: that doesn't mean the shop answers, so ask.
  window.addEventListener('online', () => {
    checkConnection();
  });
}
