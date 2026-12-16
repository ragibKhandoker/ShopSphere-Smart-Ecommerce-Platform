import { useSyncExternalStore } from 'react';

// One timer for every countdown on the page: it ticks once a second while at least one is shown, and stops
// when the last one goes away. A page with forty flash-sale cards still has a single interval.

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

const tick = () => {
  now = Date.now();
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    // Lined up with the start of each second, so all countdowns change together.
    timer = setInterval(tick, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
};

/** This device's clock (ms), updated every second while the component is shown. */
export default function useSecondTick() {
  return useSyncExternalStore(subscribe, () => now, () => now);
}
