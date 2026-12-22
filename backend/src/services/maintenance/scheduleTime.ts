// When a backup schedule runs next, in its own time zone (docs/DATABASE_MAINTENANCE.md, "Schedules"). Plain Intl, no
// date library: daylight-saving changes are handled by asking Intl for the zone's offset at that moment.

import type { BackupFrequency } from '@shopsphere/shared';

export interface ScheduleTiming {
  frequency: BackupFrequency;
  time: string;
  timezone: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
}

export const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const timeZones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'Asia/Dhaka'];
  }
};

/** The wall-clock parts of a moment in a zone. */
const wall = (ms: number, tz: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(ms))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
  return parts;
};

/** Minutes the zone is ahead of UTC at that moment. */
const offsetMinutes = (ms: number, tz: string) => {
  const p = wall(ms, tz);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60_000);
};

/** The UTC moment of a wall-clock time in a zone. */
export const zonedTime = (year: number, month: number, day: number, hour: number, minute: number, tz: string) => {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = offsetMinutes(guess, tz);
  let at = guess - first * 60_000;
  const second = offsetMinutes(at, tz);
  if (second !== first) at = guess - second * 60_000;
  return new Date(at);
};

/** The first run strictly after `after`, or null for a timing that never matches. */
export const nextRunAfter = (s: ScheduleTiming, after = new Date()): Date | null => {
  if (!isTimeZone(s.timezone)) return null;
  const [hour, minute] = s.time.split(':').map(Number);
  const today = wall(after.getTime(), s.timezone);
  for (let i = 0; i <= 62; i += 1) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth() + 1;
    const d = day.getUTCDate();
    if (s.frequency === 'weekly' && day.getUTCDay() !== (s.dayOfWeek ?? 0)) continue;
    if (s.frequency === 'monthly' && d !== (s.dayOfMonth ?? 1)) continue;
    const at = zonedTime(y, m, d, hour, minute, s.timezone);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
};
