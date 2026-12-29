import type { ParsedVisitDraft } from '../types/domain';
import { normalizeDigits, parseTimeToMin } from './time';

export const SAMPLE_BULK_TEXT = [
  '利用者A / 09:00-10:00 / 60分 / 南口マンション2F（鍵ボックスあり）',
  '利用者B / 10:30-12:00 / 45分 / 玄関左のインターホン',
  '利用者C / 13:30-14:30 / 60分 / 到着前にチャイム1回',
].join('\n');

function parseDurationToken(raw: string): number | null {
  const norm = normalizeDigits(raw).trim().replace(/\s+/g, '');
  if (!norm) return null;

  const hmMatch = norm.match(/^(\d+)時間(?:(\d+)分?)?$/);
  if (hmMatch) {
    const h = Number(hmMatch[1]);
    const m = hmMatch[2] ? Number(hmMatch[2]) : 0;
    const total = h * 60 + m;
    return Number.isInteger(total) && total >= 1 ? total : null;
  }

  const minMatch = norm.match(/^(\d+)(?:分|min|m)?$/i);
  if (minMatch) {
    const val = Number(minMatch[1]);
    return Number.isInteger(val) && val >= 1 ? val : null;
  }

  return null;
}

function parseTimeRange(raw: string): { start: string; end: string } | null {
  const norm = normalizeDigits(raw).trim();
  const unified = norm.replace(/[~〜～ー–—−]/g, '-').replace(/\s+to\s+/gi, '-');
  const match = unified.match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
  if (!match) return null;
  const startMin = parseTimeToMin(match[1]);
  const endMin = parseTimeToMin(match[2]);
  if (startMin === null || endMin === null) return null;

  const fmt = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { start: fmt(startMin), end: fmt(endMin) };
}

/**
 * Validates an editable draft row in the confirmation preview.
 */
export function validateParsedDraft(draft: ParsedVisitDraft): ParsedVisitDraft {
  const errors: string[] = [];
  const warnings: string[] = [...draft.warnings.filter((w) => !w.startsWith('所要時間'))];

  const clientLabel = draft.clientLabel.trim();
  if (!clientLabel) {
    errors.push('利用者ID・記号が空です。');
  }

  const startMin = parseTimeToMin(draft.windowStart);
  const endMin = parseTimeToMin(draft.windowEnd);
  if (startMin === null || endMin === null) {
    errors.push('希望時間帯は「09:00」「10:30」の形式で入力してください。');
  } else if (startMin >= endMin) {
    errors.push('終了時刻は開始時刻より後にしてください。');
  }

  const duration = Number(draft.durationMin);
  if (!Number.isFinite(duration) || !Number.isInteger(duration) || duration < 1) {
    errors.push('所要時間は1以上の整数（分）で入力してください。');
  } else if (duration > 720) {
    errors.push('所要時間が長すぎます（720分以内にしてください）。');
  } else if (startMin !== null && endMin !== null && startMin < endMin) {
    const windowLen = endMin - startMin;
    if (duration > windowLen) {
      errors.push(`所要時間（${duration}分）が希望時間帯の幅（${windowLen}分）を超えています。`);
    }
  }

  return {
    ...draft,
    clientLabel: draft.clientLabel,
    errors,
    warnings,
  };
}

/**
 * Parses pasted text lines into editable visit drafts without throwing on bad lines.
 * Format: 利用者ID・記号 / 09:00-10:00 / 60分 / 手元メモ（省略可）
 */
export function parseBulkVisitsText(rawText: string): ParsedVisitDraft[] {
  if (!rawText || !rawText.trim()) return [];

  const lines = rawText.split(/\r?\n/);
  const drafts: ParsedVisitDraft[] = [];

  lines.forEach((origLine, idx) => {
    const trimmed = origLine.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) return;

    const lineNumber = idx + 1;
    const errors: string[] = [];
    const warnings: string[] = [];

    // Split on full-width slash, half-width slash, pipe, or tab
    const parts = trimmed.split(/[\/／|\t]/).map((p) => p.trim());

    const clientLabel = parts[0] || '';
    const timePart = parts[1] || '';
    const range = parseTimeRange(timePart);

    let windowStart = '';
    let windowEnd = '';
    if (range) {
      windowStart = range.start;
      windowEnd = range.end;
    } else {
      errors.push(
        parts.length < 2
          ? '区切り文字「/」で「記号 / 時間帯 / 所要時間 / メモ」の形式にしてください。'
          : `時間帯「${timePart}」を読み取れませんでした（例：09:00-10:00）。`
      );
    }

    let durationMin = 60;
    let memo = '';

    if (parts.length >= 4) {
      const durPart = parts[2];
      if (durPart === '') {
        if (range) {
          const s = parseTimeToMin(range.start)!;
          const e = parseTimeToMin(range.end)!;
          if (e > s) {
            durationMin = e - s;
            warnings.push(`所要時間が空欄のため、時間幅（${durationMin}分）を自動設定しました。`);
          }
        }
      } else {
        const parsedDur = parseDurationToken(durPart);
        if (parsedDur === null) {
          errors.push(`所要時間「${durPart}」を読み取れませんでした（例：60分）。`);
        } else {
          durationMin = parsedDur;
        }
      }
      // Preserve slashes inside memo
      memo = parts.slice(3).join(' / ').trim();
    } else if (parts.length === 3) {
      const third = parts[2];
      const parsedDur = parseDurationToken(third);
      if (parsedDur !== null) {
        durationMin = parsedDur;
      } else {
        // Treat third column as memo when it does not look like a duration
        memo = third;
        if (range) {
          const s = parseTimeToMin(range.start)!;
          const e = parseTimeToMin(range.end)!;
          if (e > s) {
            durationMin = e - s;
            warnings.push(
              `所要時間が見当たらなかったため、時間幅（${durationMin}分）を自動設定しました。3項目目はメモとして扱います。`
            );
          } else {
            errors.push(`所要時間「${third}」を読み取れませんでした（例：60分）。`);
          }
        } else {
          errors.push('所要時間が読み取れませんでした（例：60分）。');
        }
      }
    } else if (parts.length === 2) {
      if (range) {
        const s = parseTimeToMin(range.start)!;
        const e = parseTimeToMin(range.end)!;
        if (e > s) {
          durationMin = e - s;
          warnings.push(`所要時間が省略されたため、時間幅（${durationMin}分）を自動設定しました。`);
        }
      }
    }

    const baseDraft: ParsedVisitDraft = {
      id: `draft_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      lineNumber,
      rawLine: origLine,
      included: true,
      clientLabel,
      windowStart,
      windowEnd,
      durationMin,
      memo,
      errors,
      warnings,
    };

    // Re-run validation only to check cross-field rules without losing parse errors
    const validated = validateParsedDraft({
      ...baseDraft,
      errors: [],
      warnings,
    });
    const combinedErrors = Array.from(new Set([...errors, ...validated.errors]));
    // Prefer specific parse message if time range failed to parse
    const finalErrors =
      !range && combinedErrors.length > 1
        ? combinedErrors.filter((e) => !e.includes('09:00」「10:30'))
        : combinedErrors;

    drafts.push({
      ...baseDraft,
      included: finalErrors.length === 0,
      errors: finalErrors,
      warnings: Array.from(new Set(warnings)),
    });
  });

  return drafts;
}
