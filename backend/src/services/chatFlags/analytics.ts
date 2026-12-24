import type { ChatFlagCategory, ChatFlagSeverity } from '@shopsphere/shared';
import { CHAT_FLAG_CATEGORIES, CHAT_FLAG_SEVERITIES } from '../../models/FlaggedChat.ts';
import FlaggedChat from '../../models/FlaggedChat.ts';
import { DAY_MS, dayOf, today } from '../../utils/days.ts';
import { scopeOf, type Viewer } from './access.ts';

// The numbers above the list and the charts (docs/FLAGGED_CHATS.md): only counts, and only of flags this admin may see.

type Count<T> = { _id: T; n: number };
interface Now {
  statuses: Count<string>[];
  critical: { n: number }[];
  overdue: { n: number }[];
  conversations: { n: number }[];
}
interface Period {
  category: Count<ChatFlagCategory>[];
  severity: Count<ChatFlagSeverity>[];
  daily: Count<string>[];
  closed: { total: number; resolved: number; dismissed: number; reviewMs: number | null }[];
}

export const flagAnalytics = async (viewer: Viewer, days: number) => {
  const scope = scopeOf(viewer);
  const from = new Date(today() - (days - 1) * DAY_MS);
  const [[now], [period]] = await Promise.all([
    FlaggedChat.aggregate<Now>([
      { $match: scope },
      {
        $facet: {
          statuses: [{ $group: { _id: '$status', n: { $sum: 1 } } }],
          critical: [{ $match: { open: true, severity: 'critical' } }, { $count: 'n' }],
          overdue: [{ $match: { open: true, dueAt: { $lt: new Date() } } }, { $count: 'n' }],
          conversations: [{ $group: { _id: '$conversation' } }, { $count: 'n' }],
        },
      },
    ]),
    FlaggedChat.aggregate<Period>([
      { $match: { ...scope, createdAt: { $gte: from } } },
      {
        $facet: {
          category: [{ $group: { _id: '$category', n: { $sum: 1 } } }],
          severity: [{ $group: { _id: '$severity', n: { $sum: 1 } } }],
          daily: [{ $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: '+06:00' } }, n: { $sum: 1 } } }],
          closed: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                resolved: { $sum: { $cond: [{ $eq: ['$status', 'resolved'] }, 1, 0] } },
                dismissed: { $sum: { $cond: [{ $eq: ['$status', 'dismissed'] }, 1, 0] } },
                // From the moment it was flagged until it was closed. $avg leaves out the open ones (null).
                reviewMs: { $avg: { $cond: ['$open', null, { $subtract: ['$closedAt', '$createdAt'] }] } },
              },
            },
          ],
        },
      },
    ]),
  ]);

  const status = (s: string) => now.statuses.find((x) => x._id === s)?.n ?? 0;
  const perDay = new Map(period.daily.map((d) => [d._id, d.n]));
  const c = period.closed[0] ?? { total: 0, resolved: 0, dismissed: 0, reviewMs: null };
  const closed = c.resolved + c.dismissed;
  const part = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 1000 : null);
  return {
    days,
    cards: {
      conversations: now.conversations[0]?.n ?? 0,
      new: status('new'),
      underReview: status('under_review'),
      critical: now.critical[0]?.n ?? 0,
      escalated: status('escalated'),
      resolved: status('resolved'),
      overdue: now.overdue[0]?.n ?? 0,
    },
    byCategory: CHAT_FLAG_CATEGORIES.map((category) => ({ category, count: period.category.find((x) => x._id === category)?.n ?? 0 })),
    bySeverity: CHAT_FLAG_SEVERITIES.map((severity) => ({ severity, count: period.severity.find((x) => x._id === severity)?.n ?? 0 })),
    daily: Array.from({ length: days }, (_, i) => {
      const day = dayOf(from.getTime() + i * DAY_MS);
      return { day, count: perDay.get(day) ?? 0 };
    }),
    resolutionRate: part(closed, c.total),
    falsePositiveRate: part(c.dismissed, closed),
    averageReviewHours: c.reviewMs === null ? null : Math.round((c.reviewMs / 3_600_000) * 10) / 10,
  };
};
