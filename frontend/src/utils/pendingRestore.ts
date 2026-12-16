import type { PendingDeletionInfo } from '@shopsphere/shared';
import { ApiError } from '../api/client.ts';

// A sign-in to a closed account, refused with a short-lived token that can cancel the deletion
// (docs/ACCOUNT_DATA.md). Kept in sessionStorage (this tab only) so the restore page survives a refresh.
// The token can only cancel the deletion, nothing else, and works for 15 minutes.
const KEY = 'ss_pending_restore';

export interface PendingRestore extends PendingDeletionInfo {
  /** When the token stops working, epoch ms on this clock. */
  tokenExpiresAt: number;
}

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const pendingRestore = {
  get(): PendingRestore | null {
    const p = safe(() => JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as PendingRestore | null, null);
    return p && typeof p.restoreToken === 'string' && typeof p.scheduledDeletionAt === 'string' ? p : null;
  },
  save(info: PendingDeletionInfo): PendingRestore {
    const value = { ...info, tokenExpiresAt: Date.now() + info.restoreTokenMinutes * 60_000 };
    safe(() => sessionStorage.setItem(KEY, JSON.stringify(value)), undefined);
    return value;
  },
  clear() {
    safe(() => sessionStorage.removeItem(KEY), undefined);
  },
};

/** The refusal of a sign-in to a closed account: saved for the restore page, which comes next. */
export const closedAccountRefusal = (err: unknown): boolean => {
  if (!(err instanceof ApiError) || err.code !== 'ACCOUNT_PENDING_DELETION' || !err.data.pendingDeletion) return false;
  pendingRestore.save(err.data.pendingDeletion);
  return true;
};

// Right after closing: the date for the "account closed" page, which is outside the signed-in area.
const CLOSED_KEY = 'ss_account_closed';

export const closedAccount = {
  get(): string | null {
    const v = safe(() => sessionStorage.getItem(CLOSED_KEY), null);
    return v && !Number.isNaN(Date.parse(v)) ? v : null;
  },
  save(scheduledDeletionAt: string) {
    safe(() => sessionStorage.setItem(CLOSED_KEY, scheduledDeletionAt), undefined);
  },
  clear() {
    safe(() => sessionStorage.removeItem(CLOSED_KEY), undefined);
  },
};
