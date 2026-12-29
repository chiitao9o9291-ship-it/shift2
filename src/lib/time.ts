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

export interface SimpleTimeSlot {
  start: string;
  end: string;
}

export interface TimeSlotValidationResult {
  valid: boolean;
  errors: string[];
  sorted: SimpleTimeSlot[];
}

/**
 * Validates one or more daily shift slots for valid HH:MM format, start < end, and no overlaps.
 */
export function validateTimeSlots(slots: SimpleTimeSlot[]): TimeSlotValidationResult {
  if (!Array.isArray(slots) || slots.length === 0) {
    return {
      valid: false,
      errors: ['稼働時間帯を1枠以上設定してください。'],
      sorted: [],
    };
  }

  const errors: string[] = [];
  const parsed: Array<{ start: string; end: string; startMin: number; endMin: number }> = [];

  slots.forEach((slot, idx) => {
    const startMin = parseTimeToMin(slot.start);
    const endMin = parseTimeToMin(slot.end);
    if (startMin === null || endMin === null) {
      errors.push(`枠${idx + 1}：時刻を「09:00」形式で入力してください。`);
      return;
    }
    if (startMin >= endMin) {
      errors.push(
        `枠${idx + 1}：終了時刻（${slot.end}）は開始時刻（${slot.start}）より後にしてください。`
      );
      return;
    }
    parsed.push({
      start: formatMinToTime(startMin),
      end: formatMinToTime(endMin),
      startMin,
      endMin,
    });
  });

  parsed.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  for (let i = 1; i < parsed.length; i++) {
    const prev = parsed[i - 1];
    const curr = parsed[i];
    if (prev.endMin > curr.startMin) {
      errors.push(
        `時間帯が重複しています（${prev.start}〜${prev.end} と ${curr.start}〜${curr.end}）。`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    sorted: parsed.map((p) => ({ start: p.start, end: p.end })),
  };
}

/**
 * Formats shift slots concisely for compact badges/cards (e.g. "08:30〜12:00 / 13:00〜17:00").
 */
export function formatTimeSlotsSummary(slots: SimpleTimeSlot[]): string {
  if (!slots || slots.length === 0) return '未設定';
  return slots.map((s) => `${s.start}〜${s.end}`).join(' / ');
}
