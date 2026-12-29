import { describe, expect, it } from 'vitest';
import {
  SAMPLE_BULK_TEXT,
  parseBulkVisitsText,
  validateParsedDraft,
} from '../src/lib/parser';

describe('parseBulkVisitsText', () => {
  it('parses the provided sample text without errors', () => {
    const drafts = parseBulkVisitsText(SAMPLE_BULK_TEXT);
    expect(drafts).toHaveLength(3);
    drafts.forEach((d) => {
      expect(d.errors).toHaveLength(0);
      expect(d.included).toBe(true);
    });
    expect(drafts[0].clientLabel).toBe('利用者A');
    expect(drafts[0].windowStart).toBe('09:00');
    expect(drafts[0].windowEnd).toBe('10:00');
    expect(drafts[0].durationMin).toBe(60);
    expect(drafts[0].memo).toContain('南口マンション');
  });

  it('normalizes full-width digits, full-width slashes, wave dashes, pipes, and preserves slashes inside memo', () => {
    const input = [
      '利用者A ／ ９：００〜１０：３０ ／ ４５分 ／ 2F/鍵ボックス',
      '利用者B | 11:00～12:00 | 1時間 | 玄関左',
      '利用者C\t13:00-14:00\t30\tメモ内容',
      '# コメント行は無視',
      '',
    ].join('\n');

    const drafts = parseBulkVisitsText(input);
    expect(drafts).toHaveLength(3);
    expect(drafts[0].errors).toHaveLength(0);
    expect(drafts[0].windowStart).toBe('09:00');
    expect(drafts[0].windowEnd).toBe('10:30');
    expect(drafts[0].durationMin).toBe(45);
    expect(drafts[0].memo).toBe('2F / 鍵ボックス');

    expect(drafts[1].errors).toHaveLength(0);
    expect(drafts[1].durationMin).toBe(60);

    expect(drafts[2].errors).toHaveLength(0);
    expect(drafts[2].durationMin).toBe(30);
    expect(drafts[2].memo).toBe('メモ内容');
  });

  it('derives duration with a warning when omitted', () => {
    const drafts = parseBulkVisitsText('利用者D / 14:00-15:15');
    expect(drafts).toHaveLength(1);
    expect(drafts[0].errors).toHaveLength(0);
    expect(drafts[0].durationMin).toBe(75);
    expect(drafts[0].warnings.length).toBeGreaterThan(0);
  });

  it('treats 3rd column non-duration text as memo and derives duration with warning', () => {
    const drafts = parseBulkVisitsText('利用者E / 15:00-16:00 / チャイム2回');
    expect(drafts).toHaveLength(1);
    expect(drafts[0].errors).toHaveLength(0);
    expect(drafts[0].durationMin).toBe(60);
    expect(drafts[0].memo).toBe('チャイム2回');
    expect(drafts[0].warnings.length).toBeGreaterThan(0);
  });

  it('never throws on malformed lines and returns clear Japanese errors', () => {
    const input = [
      '形式おかしい行',
      '利用者X / 25:00-26:00 / 60分 / 時刻範囲外',
      '利用者Y / 12:00-11:00 / 30分 / 時刻逆転',
      '利用者Z / 10:00-10:30 / 60分 / 所要時間オーバー',
      '利用者W / 10:00-11:00 / abc / 所要時間不正',
      ' / 10:00-11:00 / 30分 / 記号空欄',
    ].join('\n');

    const drafts = parseBulkVisitsText(input);
    expect(drafts).toHaveLength(6);
    drafts.forEach((d) => {
      expect(d.errors.length).toBeGreaterThan(0);
      expect(d.included).toBe(false);
    });
    expect(drafts[2].errors.join(' ')).toContain('終了時刻');
    expect(drafts[3].errors.join(' ')).toContain('超えています');
    expect(drafts[4].errors.join(' ')).toContain('読み取れませんでした');
    expect(drafts[5].errors.join(' ')).toContain('空です');
  });

  it('allows fixing an errored row through validateParsedDraft', () => {
    const [bad] = parseBulkVisitsText('利用者Q / 10:00-10:30 / 60分 / 修正前');
    expect(bad.errors.length).toBeGreaterThan(0);
    const fixed = validateParsedDraft({ ...bad, windowEnd: '11:00' });
    expect(fixed.errors).toHaveLength(0);
  });
});
