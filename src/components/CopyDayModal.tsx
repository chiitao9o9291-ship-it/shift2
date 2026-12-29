import { useEffect, useMemo, useState } from 'react';
import type { DailyPlan } from '../types/domain';
import { addDays, formatFullDateLabel, formatJapaneseDate } from '../lib/date';
import { IconAlert, IconCheck, IconClose, IconPaste } from './Icons';

interface CopyDayModalProps {
  open: boolean;
  selectedDate: string;
  days: Record<string, DailyPlan>;
  onConfirmCopy: (sourceDate: string, includeShifts: boolean) => void;
  onClose: () => void;
}

export function CopyDayModal({
  open,
  selectedDate,
  days,
  onConfirmCopy,
  onClose,
}: CopyDayModalProps) {
  const prevWeekSameDay = useMemo(() => addDays(selectedDate, -7), [selectedDate]);
  const prevWeekPlan = days[prevWeekSameDay];
  const prevWeekVisitCount = prevWeekPlan?.visits.length ?? 0;

  const availableDates = useMemo(() => {
    return Object.values(days)
      .filter((d) => d.date !== selectedDate && d.visits.length > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [days, selectedDate]);

  const targetPlan = days[selectedDate];
  const targetHasData =
    Boolean(targetPlan && (targetPlan.visits.length > 0 || targetPlan.routeResult));

  const [selectedSource, setSelectedSource] = useState<string>('');
  const [includeShifts, setIncludeShifts] = useState(true);
  const [confirmingOverwrite, setConfirmingOverwrite] = useState(false);

  useEffect(() => {
    if (open) {
      if (prevWeekVisitCount > 0) {
        setSelectedSource(prevWeekSameDay);
      } else if (availableDates.length > 0) {
        setSelectedSource(availableDates[0].date);
      } else {
        setSelectedSource('');
      }
      setIncludeShifts(true);
      setConfirmingOverwrite(false);
    }
  }, [open, prevWeekSameDay, prevWeekVisitCount, availableDates]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sourcePlan = selectedSource ? days[selectedSource] : undefined;

  const handleRequestCopy = () => {
    if (!selectedSource || !sourcePlan) return;
    if (targetHasData && !confirmingOverwrite) {
      setConfirmingOverwrite(true);
      return;
    }
    onConfirmCopy(selectedSource, includeShifts);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="copy-day-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <h2 id="copy-day-modal-title" className="modal-title">
            <IconPaste size={18} />
            <span>別の日の予定をコピー</span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal-body">
          <p style={{ margin: 0, fontSize: '0.9rem' }}>
            コピー先：<strong>{formatJapaneseDate(selectedDate)}</strong>
          </p>

          {availableDates.length === 0 ? (
            <div className="notice-banner notice-banner-info" style={{ margin: 0 }}>
              <span>コピー元にできる他の日の訪問予定がまだありません。</span>
            </div>
          ) : (
            <>
              <div className="sample-box">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: '0.84rem' }}>
                    <strong>前週の同じ曜日：</strong>
                    {formatFullDateLabel(prevWeekSameDay)}
                  </span>
                  {prevWeekVisitCount > 0 ? (
                    <button
                      id="btn-select-prev-week-day"
                      type="button"
                      className={`btn btn-sm${
                        selectedSource === prevWeekSameDay ? ' btn-primary' : ' btn-soft'
                      }`}
                      onClick={() => {
                        setSelectedSource(prevWeekSameDay);
                        setConfirmingOverwrite(false);
                      }}
                    >
                      前週同曜日を選ぶ（{prevWeekVisitCount}件）
                    </button>
                  ) : (
                    <span className="form-hint">予定なし</span>
                  )}
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="copy-source-select" className="form-label">
                  コピー元の日付
                </label>
                <select
                  id="copy-source-select"
                  className="select tabular"
                  value={selectedSource}
                  onChange={(e) => {
                    setSelectedSource(e.target.value);
                    setConfirmingOverwrite(false);
                  }}
                >
                  {availableDates.map((d) => (
                    <option key={d.date} value={d.date}>
                      {formatFullDateLabel(d.date)} — 訪問 {d.visits.length}件
                    </option>
                  ))}
                </select>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  minHeight: '38px',
                  cursor: 'pointer',
                }}
              >
                <input
                  id="copy-include-shifts"
                  type="checkbox"
                  checked={includeShifts}
                  onChange={(e) => setIncludeShifts(e.target.checked)}
                  style={{ width: '18px', height: '18px', accentColor: 'var(--primary)' }}
                />
                <span>その日のヘルパー稼働シフト（出勤・時間）も一緒にコピーする</span>
              </label>

              <p className="form-hint" style={{ margin: 0 }}>
                ※利用者の地図ピン・メモ・相性設定は共通マスタを参照して引き継がれます。ルート計算結果はクリアされるため、コピー後に再計算してください。
              </p>

              {confirmingOverwrite && targetHasData && (
                <div
                  className="notice-banner notice-banner-warn"
                  style={{ margin: 0, flexDirection: 'column', gap: '4px' }}
                  role="alert"
                >
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <IconAlert size={15} />
                    <span>上書き確認</span>
                  </strong>
                  <span style={{ fontSize: '0.84rem' }}>
                    {formatJapaneseDate(selectedDate)} にはすでに訪問予定（
                    {targetPlan?.visits.length ?? 0}件）
                    {targetPlan?.routeResult ? '・ルート案' : ''}が登録されています。
                    コピー元（{formatFullDateLabel(selectedSource)} / {sourcePlan?.visits.length ?? 0}
                    件）の内容で上書きしますか？
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            キャンセル
          </button>
          {availableDates.length > 0 && (
            <button
              id="btn-confirm-copy-day"
              type="button"
              className={`btn${confirmingOverwrite ? ' btn-danger' : ' btn-primary'}`}
              disabled={!selectedSource}
              onClick={handleRequestCopy}
            >
              <IconCheck size={16} />
              <span>
                {confirmingOverwrite ? '上書きしてコピーする' : 'この日にコピーする'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
