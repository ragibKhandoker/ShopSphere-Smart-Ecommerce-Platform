// Days as people in Bangladesh count them (UTC+6, no daylight saving).

export const DAY_MS = 86_400_000;
const DHAKA_MS = 6 * 3_600_000;

/** Midnight in Bangladesh at the start of a day, "2026-12-31". */
const startOf = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - DHAKA_MS);

/** When today began. */
export const today = (now = Date.now()) => Math.floor((now + DHAKA_MS) / DAY_MS) * DAY_MS - DHAKA_MS;

/** A condition for a date: from the first day to the last one, both included. null without either. */
export const betweenDays = (from?: string, to?: string) =>
  from || to ? { ...(from && { $gte: startOf(from) }), ...(to && { $lt: new Date(startOf(to).getTime() + DAY_MS) }) } : null;

/** The day in Bangladesh at a moment, "2026-12-31". */
export const dayOf = (time: number) => new Date(time + DHAKA_MS).toISOString().slice(0, 10);
