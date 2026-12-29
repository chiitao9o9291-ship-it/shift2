/**
 * Converts full-width ASCII symbols/digits and full-width spaces to half-width.
 */
export function normalizeDigits(text: string): string {
  return text
    .replace(/\u3000/g, ' ')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/**
 * Parses a time string like "09:00" or "9:30" into minutes from midnight.
 * Returns null if the string is invalid.
 */
export function parseTimeToMin(hhmm: string): number | null {
  if (typeof hhmm !== 'string') return null;
  const normalized = normalizeDigits(hhmm).trim();
  const match = normalized.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Formats minutes from midnight into "HH:MM".
 */
export function formatMinToTime(min: number): string {
  if (!Number.isFinite(min)) return '--:--';
  const safe = Math.max(0, Math.round(min));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Formats a duration in minutes into readable Japanese (e.g. "45分", "1時間15分").
 */
export function formatDuration(min: number): string {
  if (!Number.isFinite(min)) return '0分';
  const safe = Math.max(0, Math.round(min));
  if (safe < 60) return `${safe}分`;
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (minutes === 0) return `${hours}時間`;
  return `${hours}時間${minutes}分`;
}
