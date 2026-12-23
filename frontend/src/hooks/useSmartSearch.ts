import { useEffect, useState } from 'react';
import { semanticSearchApi } from '../api/semanticSearchApi.ts';

// Whether the shop offers Smart search (the server has it set up), and whether this visitor wants it. The choice is
// kept in this browser; until it is made, Smart search is on wherever it is available.

const KEY = 'ss_smart_search';
const FRESH_MS = 5 * 60_000;

let status: { available: boolean; at: number } | null = null;
let asking: Promise<boolean> | null = null;
const listeners = new Set<(on: boolean) => void>();

const askServer = () => {
  if (status && Date.now() - status.at < FRESH_MS) return Promise.resolve(status.available);
  asking ??= semanticSearchApi
    .status()
    .then(({ available }) => available)
    // Not reachable: the regular search still works.
    .catch(() => false)
    .then((available) => {
      status = { available, at: Date.now() };
      return available;
    })
    .finally(() => {
      asking = null;
    });
  return asking;
};

const readChoice = (): boolean | null => {
  try {
    const value = localStorage.getItem(KEY);
    return value === null ? null : value === '1';
  } catch {
    return null;
  }
};

export default function useSmartSearch() {
  const [available, setAvailable] = useState(status?.available ?? false);
  const [choice, setChoice] = useState<boolean | null>(readChoice);

  useEffect(() => {
    let live = true;
    void askServer().then((on) => live && setAvailable(on));
    const listener = (on: boolean) => setChoice(on);
    listeners.add(listener);
    return () => {
      live = false;
      listeners.delete(listener);
    };
  }, []);

  const setOn = (on: boolean) => {
    try {
      localStorage.setItem(KEY, on ? '1' : '0');
    } catch {
      // Private mode: the choice lasts until the page is left.
    }
    for (const listener of listeners) listener(on);
  };

  return {
    /** The server can search by meaning. */
    available,
    /** Smart search is used for this visitor's searches. */
    on: available && (choice ?? true),
    setOn,
  };
}
