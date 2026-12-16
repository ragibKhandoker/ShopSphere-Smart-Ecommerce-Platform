// The server's clock, as seen from this browser (docs/CAMPAIGNS.md). Countdowns go by it, so a phone whose
// clock is wrong still shows when a sale really starts and ends. Every campaign reply carries serverTime;
// the difference to this device's clock is kept here.

let offset = 0;
let synced = false;
const listeners = new Set<() => void>();

/** Called with the serverTime of a reply. Half the round trip is unknown, so this is right to within it. */
export const syncServerClock = (serverTime?: string | null) => {
  const at = serverTime ? Date.parse(serverTime) : NaN;
  if (Number.isNaN(at)) return;
  offset = at - Date.now();
  synced = true;
  listeners.forEach((l) => l());
};

export const serverClock = {
  /** Now, by the server's clock (ms). */
  now: () => Date.now() + offset,
  offset: () => offset,
  isSynced: () => synced,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
