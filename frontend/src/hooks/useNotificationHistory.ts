import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { notificationApi } from '../api/notificationApi.ts';
import type { Notification, NotificationStats } from '../types/notification.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { filtersToQuery, readFilters, type NotificationFilters } from '../utils/notifications.ts';

export interface NotificationPage {
  notifications: Notification[];
  total: number;
  page: number;
  pages: number;
}

/**
 * One page of the signed-in user's notifications, with the filters kept in the URL (so "back" from an order
 * returns to them) and the numbers for the tabs. Loaded again whenever `version` goes up: a change made here
 * or in another tab, or a new notification that arrived live.
 */
export default function useNotificationHistory(version: number) {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const { status, category, search, sort, from, to, page, limit } = filters;

  const [data, setData] = useState<NotificationPage | null>(null);
  const [stats, setStats] = useState<NotificationStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async () => {
    // Filters changed quickly: only the last answer counts.
    const mine = ++request.current;
    setError('');
    try {
      const [list, numbers] = await Promise.all([
        notificationApi.list({ status, category, search, sort, page, limit, ...(from && { from }), ...(to && { to }) }),
        notificationApi.stats(),
      ]);
      if (mine !== request.current) return;
      setData(list);
      setStats(numbers.stats);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, category, search, sort, from, to, page, limit]);

  // Other filters: the old list is dimmed until the new one is there. A change of one notification, or a new
  // one (`version`), is loaded without that.
  useEffect(() => setLoading(true), [load]);
  useEffect(() => {
    load();
  }, [load, version]);

  /** The link for these filters with some changed. Any change but the page starts again at page 1. */
  const hrefFor = useCallback(
    (changes: Partial<NotificationFilters>) => {
      const query = filtersToQuery({ ...filters, page: 1, ...changes });
      return query ? `?${query}` : '';
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, category, search, sort, from, to, page, limit],
  );
  const go = useCallback(
    (changes: Partial<NotificationFilters>, replace = false) => setParams(hrefFor(changes).slice(1), { preventScrollReset: true, replace }),
    [hrefFor, setParams],
  );

  // The last one of the last page was deleted, or the page in the link is past the end.
  const beyond = data && !loading && data.page === page && page > data.pages ? data.pages : 0;
  useEffect(() => {
    if (beyond) go({ page: beyond }, true);
  }, [beyond, go]);

  return { filters, data, setData, stats, loading, error, reload: load, go, hrefFor };
}
