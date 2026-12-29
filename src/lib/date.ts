const WEEKDAY_LABELS = ['月', '火', '水', '木', '金', '土', '日'] as const;

export interface WeekDayInfo {
  dateKey: string;
  year: number;
  month: number;
  dayOfMonth: number;
  weekdayIndex: number; // 0 = Mon .. 6 = Sun
  weekdayLabel: string;
  isWeekend: 'sat' | 'sun' | null;
}

/**
 * Formats a local Date object into "YYYY-MM-DD" without UTC timezone shifting.
 */
export function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns today's local date key ("YYYY-MM-DD").
 */
export function getTodayDateKey(now: Date = new Date()): string {
  return formatDateKey(now);
}

/**
 * Strictly parses a "YYYY-MM-DD" string into a local Date, returning null for invalid calendar dates.
 */
export function parseDateKey(key: string): Date | null {
  if (typeof key !== 'string') return null;
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;

  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}

/**
 * Shifts a valid "YYYY-MM-DD" date key by deltaDays in local calendar time.
 */
export function addDays(key: string, deltaDays: number): string {
  const dt = parseDateKey(key) ?? new Date();
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateKey(dt);
}

/**
 * Returns the Monday "YYYY-MM-DD" of the week containing key.
 */
export function getWeekStartMonday(key: string): string {
  const dt = parseDateKey(key) ?? new Date();
  const jsDay = dt.getDay(); // 0=Sun, 1=Mon..6=Sat
  const offset = jsDay === 0 ? -6 : 1 - jsDay;
  dt.setDate(dt.getDate() + offset);
  return formatDateKey(dt);
}

/**
 * Returns the 7 days (Mon..Sun) starting from weekStartMonday.
 */
export function getWeekDays(weekStartMonday: string): WeekDayInfo[] {
  const startKey = getWeekStartMonday(weekStartMonday);
  return Array.from({ length: 7 }, (_, i) => {
    const dateKey = addDays(startKey, i);
    const dt = parseDateKey(dateKey)!;
    const isWeekend = i === 5 ? 'sat' : i === 6 ? 'sun' : null;
    return {
      dateKey,
      year: dt.getFullYear(),
      month: dt.getMonth() + 1,
      dayOfMonth: dt.getDate(),
      weekdayIndex: i,
      weekdayLabel: WEEKDAY_LABELS[i],
      isWeekend,
    };
  });
}

/**
 * Formats a date key like "12月29日(火)".
 */
export function formatJapaneseDate(key: string): string {
  const dt = parseDateKey(key);
  if (!dt) return key;
  const jsDay = dt.getDay();
  const monIdx = jsDay === 0 ? 6 : jsDay - 1;
  return `${dt.getMonth() + 1}月${dt.getDate()}日(${WEEKDAY_LABELS[monIdx]})`;
}

/**
 * Formats a date key like "2026/12/29(火)" for compact lists.
 */
export function formatFullDateLabel(key: string): string {
  const dt = parseDateKey(key);
  if (!dt) return key;
  const jsDay = dt.getDay();
  const monIdx = jsDay === 0 ? 6 : jsDay - 1;
  return `${dt.getFullYear()}/${dt.getMonth() + 1}/${dt.getDate()}(${WEEKDAY_LABELS[monIdx]})`;
}

/**
 * Formats a Monday-Sunday week header label cleanly across month/year boundaries.
 */
export function formatWeekRangeLabel(weekStartMonday: string): string {
  const days = getWeekDays(weekStartMonday);
  const first = days[0];
  const last = days[6];
  if (first.year !== last.year) {
    return `${first.year}年${first.month}月${first.dayOfMonth}日〜${last.year}年${last.month}月${last.dayOfMonth}日`;
  }
  if (first.month !== last.month) {
    return `${first.year}年${first.month}月${first.dayOfMonth}日〜${last.month}月${last.dayOfMonth}日`;
  }
  return `${first.year}年${first.month}月${first.dayOfMonth}日〜${last.dayOfMonth}日`;
}
