import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { NotificationCountEvent, NotificationNewEvent } from '@shopsphere/shared';
import { notificationApi } from '../api/notificationApi.ts';
import { connectLive } from '../api/socket.ts';
import type { Notification } from '../types/notification.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { isOwnNotice } from '../utils/ownActions.ts';
import { listenToPushWorker, syncPush } from '../utils/pushNotifications.ts';
import { useAuth } from './AuthContext.jsx';
import { useShop } from './ShopContext.tsx';

// The signed-in user's notifications: how many are unread (the bell, the menu), and everything that
// changes them, so the bell, its list and the page always agree. The lists themselves are loaded where
// they are shown, again whenever `version` goes up.
//
// New ones arrive live over Socket.IO (api/socket.ts): the bell, its list and the page update at once, with
// a short message. Each one is announced once per tab, however often the server or a reconnect reports it.
// On every (re)connect the count is asked again, so what came while the tab was offline is there too.
// Only while the live connection is down (e.g. a proxy without WebSockets) is the server asked every half
// minute instead.
//
// Push notifications (docs/PUSH_NOTIFICATIONS.md) come through the same door: when one arrives while this tab is
// visible, the service worker shows nothing and tells the tab, which asks for the count like above (so a
// notification that also came live is still announced once). A click on a system notification opens its page here.
interface NotificationContextValue {
  unread: number;
  version: number;
  /** Goes up when a new notification arrives live: the badge plays its animation again. */
  arrivals: number;
  /** The live connection is open. */
  live: boolean;
  /** Where this account's notifications page is. */
  home: string;
  /** Each tells the user when it didn't work, and resolves to whether it did. */
  setRead: (id: string, read: boolean) => Promise<boolean>;
  markAllRead: () => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
  clear: () => Promise<boolean>;
  /** For another page's own call that reads some of them: takes over the count and tells the lists. */
  apply: (work: () => Promise<{ unread: number }>, failed: string) => Promise<boolean>;
  /** Marks it as read and goes to the page it is about. */
  open: (notification: Notification) => void;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

/** Only while the live connection is down. */
const POLL_MS = 30_000;
/** How many announced ids a tab remembers, to announce each only once. */
const SEEN_MAX = 200;
/** Opening pages one after the other asks once. */
const PAUSE_MS = 4_000;

export const notificationsHome = (role?: string) => (role === 'seller' ? '/seller/notifications' : '/account/notifications');

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const where = useRef(pathname);
  where.current = pathname;
  const userId = user?.id ?? '';
  const home = notificationsHome(user?.role);

  const [unread, setUnread] = useState(0);
  const [version, setVersion] = useState(0);
  const [arrivals, setArrivals] = useState(0);
  const [live, setLive] = useState(false);
  const liveRef = useRef(false);
  /** Ids already announced in this tab. */
  const seen = useRef(new Set<string>());

  // The current values for answers that come later.
  const owner = useRef(userId);
  owner.current = userId;
  const count = useRef(0);
  /** When the newest one we know of was made, '' without any; null until the first answer. Only newer ones are announced. */
  const newest = useRef<string | null>(null);
  const changes = useRef(0);
  const askedAt = useRef(0);

  const keep = useCallback((next: number) => {
    count.current = next;
    setUnread(next);
  }, []);

  const check = useCallback(async () => {
    const who = owner.current;
    if (!who) return;
    const before = changes.current;
    askedAt.current = Date.now();
    try {
      const { unread: next, latest } = await notificationApi.unread();
      // Signed out, or something was read or deleted meanwhile: this answer is out of date.
      if (owner.current !== who || changes.current !== before) return;
      const known = newest.current;
      const added = next - count.current;
      const isNew = known !== null && latest !== null && !latest.isRead && latest.createdAt > known;
      if (known !== null && (isNew || added !== 0)) setVersion((v) => v + 1);
      if (known === null || isNew) newest.current = latest?.createdAt ?? '';
      keep(next);
      if (isNew && !seen.current.has(latest.id)) {
        seen.current.add(latest.id);
        setArrivals((a) => a + 1);
        if (added <= 1 && isOwnNotice(latest)) return;
        notify(added > 1 ? `You have ${added} new notifications.` : latest.message, { title: added > 1 ? 'New notifications' : latest.title, variant: 'info' });
      }
    } catch {
      // Asked again soon. The last count stays.
    }
  }, [keep, notify]);

  /** A new one, pushed by the server. Announced once, also when several tabs or a reconnect report it. */
  const arrived = useCallback(
    ({ notification, unread: next }: NotificationNewEvent) => {
      if (!owner.current) return;
      // Whatever count was on its way is older than this one.
      changes.current += 1;
      keep(next);
      if (seen.current.has(notification.id)) return;
      seen.current.add(notification.id);
      if (seen.current.size > SEEN_MAX) seen.current.delete(seen.current.values().next().value as string);
      if (newest.current === null || notification.createdAt > newest.current) newest.current = notification.createdAt;
      setVersion((v) => v + 1);
      setArrivals((a) => a + 1);
      // On the messages page the conversation list already shows it.
      if (notification.type === 'new_message' && /^\/(account|seller)\/messages/.test(where.current)) return;
      // The page has just said it itself.
      if (isOwnNotice(notification)) return;
      notify(notification.message, { title: notification.title, variant: 'info' });
    },
    [keep, notify],
  );

  /** Read or deleted somewhere, maybe in another tab. */
  const counted = useCallback(
    ({ unread: next }: NotificationCountEvent) => {
      if (!owner.current) return;
      changes.current += 1;
      keep(next);
      setVersion((v) => v + 1);
    },
    [keep],
  );

  // Another account (or none): forget the previous one's at once, and close its connection.
  useEffect(() => {
    keep(0);
    newest.current = null;
    seen.current = new Set();
    if (!userId) return;
    check();
    const close = connectLive({
      onConnect: () => {
        liveRef.current = true;
        setLive(true);
        // What came while there was no connection: the count, and one message for it.
        check();
      },
      onDisconnect: () => {
        liveRef.current = false;
        setLive(false);
      },
      'notification:new': arrived,
      'notification:count': counted,
    });
    const soon = () => {
      if (!liveRef.current && document.visibilityState === 'visible' && Date.now() - askedAt.current > PAUSE_MS) check();
    };
    const timer = setInterval(() => !liveRef.current && document.visibilityState === 'visible' && check(), POLL_MS);
    document.addEventListener('visibilitychange', soon);
    window.addEventListener('focus', soon);
    return () => {
      close();
      liveRef.current = false;
      setLive(false);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', soon);
      window.removeEventListener('focus', soon);
    };
  }, [userId, check, keep, arrived, counted]);

  // Push notifications: the service worker's messages, and this browser's token kept fresh.
  useEffect(() => {
    if (!userId) return;
    void syncPush(userId);
    return listenToPushWorker({ received: () => void check(), open: (path) => navigate(path) });
  }, [userId, check, navigate]);

  // Without a live connection: what the user just did (an order, a new password) often has one.
  useEffect(() => {
    if (liveRef.current || Date.now() - askedAt.current < PAUSE_MS) return;
    const timer = setTimeout(check, 800);
    return () => clearTimeout(timer);
  }, [pathname, check]);

  /** Sends a change and takes over the count that comes back. */
  const change = useCallback(
    async (work: () => Promise<{ unread: number }>, failed: string) => {
      const who = owner.current;
      changes.current += 1;
      try {
        const { unread: next } = await work();
        if (owner.current !== who) return false;
        keep(next);
        return true;
      } catch (err) {
        if (owner.current === who) notify(readApiError(err).message, { title: failed, variant: 'error' });
        return false;
      } finally {
        changes.current += 1;
        // Also after a failure: somewhere the notification may have changed already.
        if (owner.current === who) setVersion((v) => v + 1);
      }
    },
    [keep, notify],
  );

  const setRead = useCallback((id: string, read: boolean) => change(() => notificationApi.setRead(id, read), 'Couldn’t change the notification'), [change]);
  const markAllRead = useCallback(() => change(notificationApi.markAllRead, 'Couldn’t mark them as read'), [change]);
  const remove = useCallback((id: string) => change(() => notificationApi.remove(id), 'Couldn’t delete the notification'), [change]);
  const clear = useCallback(() => change(notificationApi.clear, 'Couldn’t delete your notifications'), [change]);

  const open = useCallback(
    (n: Notification) => {
      if (!n.isRead) void setRead(n.id, true);
      if (n.link) navigate(n.link);
      else if (n.gone) notify(`This ${n.productId ? 'product' : 'order'} no longer exists.`, { title: 'Nothing to open', variant: 'info' });
    },
    [navigate, notify, setRead],
  );

  const value = useMemo<NotificationContextValue>(
    () => ({ unread, version, arrivals, live, home, setRead, markAllRead, remove, clear, apply: change, open }),
    [unread, version, arrivals, live, home, setRead, markAllRead, remove, clear, change, open],
  );
  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export const useNotifications = () => {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used inside <NotificationProvider>');
  return ctx;
};
