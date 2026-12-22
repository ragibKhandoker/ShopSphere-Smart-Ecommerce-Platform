// React hooks for the PWA state (docs/PWA.md).
import { useSyncExternalStore } from 'react';
import { installStore } from './install.ts';
import { networkStore } from './network.ts';
import { updateStore } from './serviceWorker.ts';
import type { Store } from './store.ts';

const useStore = <T>(store: Store<T>) => useSyncExternalStore(store.subscribe, store.get, store.get);

export const useInstall = () => useStore(installStore);
export const useAppUpdate = () => useStore(updateStore);
export const useNetwork = () => useStore(networkStore);
