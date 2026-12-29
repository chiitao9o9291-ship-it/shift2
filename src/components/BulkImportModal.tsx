import { useEffect, useMemo, useState } from 'react';
import type { ClientMaster, ParsedVisitDraft } from '../types/domain';
import {
  SAMPLE_BULK_TEXT,
  parseBulkVisitsText,
  validateParsedDraft,
} from '../lib/parser';
import { IconAlert, IconCheck, IconClose, IconLock, IconPaste } from './Icons';

export interface ApprovedBulkVisitItem {
  clientLabel: string;
  windowStart: string;
  windowEnd: string;
  durationMin: number;
  memo: string;
}

interface BulkImportModalProps {
  open: boolean;
  targetDateLabel: string;
  existingClients: ClientMaster[];
  onApproveImport: (items: ApprovedBulkVisitItem[]) => void;
  onClose: () => void;
}

export function BulkImportModal({
  open,
  targetDateLabel,
  existingClients,
  onApproveImport,
  onClose,
}: BulkImportModalProps) {
  const [phase, setPhase] = useState<'input' | 'preview'>('input');
  const [rawText, setRawText] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<ParsedVisitDraft[]>([]);

  const existingLabelSet = useMemo(
    () => new Set(existingClients.map((c) => c.clientLabel.trim())),
    [existingClients]
  );

  useEffect(() => {
    if (open) {
      setPhase('input');
      setRawText('');
      setInputError(null);
      setDrafts([]);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleParse = () => {
    if (!rawText.trim()) {
      setInputError('取り込みたい定型テキストを貼り付けてください。');
      return;
    }
    const parsed = parseBulkVisitsText(rawText);
    if (parsed.length === 0) {
      setInputError('解析できる行が見つかりませんでした。サンプル形式をご確認ください。');
      return;
    }
    setInputError(null);
    setDrafts(parsed);
    setPhase('preview');
  };

  const updateDraft = (id: string, patch: Partial<ParsedVisitDraft>) => {
    setDrafts((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const merged = { ...row, ...patch };
        if ('included' in patch && Object.keys(patch).length === 1) {
          return merged;
        }
        const validated = validateParsedDraft(merged);
        if (row.errors.length > 0 && validated.errors.length === 0) {
          return { ...validated, included: true };
        }
        return validated;
      })
    );
  };

  const validIncludedRows = drafts.filter((d) => d.included && d.errors.length === 0);
  const errorCount = drafts.filter((d) => d.errors.length > 0).length;

  const handleApprove = () => {
    if (validIncludedRows.length === 0) return;
    const items: ApprovedBulkVisitItem[] = validIncludedRows.map((d) => ({
      clientLabel: d.clientLabel.trim(),
      windowStart: d.windowStart,
      windowEnd: d.windowEnd,
      durationMin: Math.round(Number(d.durationMin)),
      memo: d.memo.trim(),
    }));
    onApproveImport(items);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-import-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel modal-panel-wide">
        <div className="modal-head">
          <h2 id="bulk-import-title" className="modal-title">
            <IconPaste size={18} />
            <span>
              {phase === 'input'
                ? `定型テキストの一括取り込み（${targetDateLabel}）`
                : `確認プレビュー（${targetDateLabel}）`}
            </span>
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
          {phase === 'input' ? (
            <>
              <div className="notice-banner notice-banner-info" style={{ margin: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <IconLock size={15} />
                  <span>
                    解析はすべてブラウザ内で行われ、外部へ送信されません。氏名ではなく記号・イニシャル（例：利用者A）での入力を推奨します。
                  </span>
                </span>
              </div>

              <div className="sample-box">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '6px',
                  }}
                >
                  <strong>入力形式サンプル（1行1件）</strong>
                  <button
                    id="btn-fill-sample-text"
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => {
                      setRawText(SAMPLE_BULK_TEXT);
                      setInputError(null);
                    }}
                  >
                    サンプルを入力欄に入れる
                  </button>
                </div>
                <pre className="sample-pre">{SAMPLE_BULK_TEXT}</pre>
                <p className="form-hint" style={{ margin: '6px 0 0' }}>
                  形式：<code>記号 / 開始-終了 / 所要時間(分) / 手元メモ（省略可）</code>
                  <br />
                  全角数字・波線（〜）・縦棒（|）・タブ区切りにも対応しています。登録済みの記号と同じ場合は、地図ピンと相性設定を自動で引き継ぎます。
                </p>
              </div>

              <div className="form-field">
                <label htmlFor="bulk-text-input" className="form-label">
                  貼り付けテキスト
                </label>
                <textarea
                  id="bulk-text-input"
                  className="textarea"
                  style={{ minHeight: '150px' }}
                  placeholder="ここに定型メモを貼り付けてください..."
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                />
              </div>

              {inputError && (
                <div className="form-error" role="alert">
                  {inputError}
                </div>
              )}
            </>
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <span className="badge badge-safe">
                    取り込み予定：{validIncludedRows.length}件
                  </span>
                  {errorCount > 0 && (
                    <span className="badge badge-danger">
                      要修正：{errorCount}件
                    </span>
                  )}
                </div>
                <span className="form-hint">
                  ※この画面ではまだ保存されていません。修正して承認を押すと反映されます。
                </span>
              </div>

              <div className="notice-banner notice-banner-warn" style={{ margin: 0 }}>
                <span style={{ fontSize: '0.83rem' }}>
                  個人情報保護のため住所の自動変換は行いません。新規の利用者記号は取り込み後に地図ピンを設定してください（登録済み記号はピン・相性を自動引継ぎします）。
                </span>
              </div>

              <div className="preview-list">
                {drafts.map((row) => {
                  const hasError = row.errors.length > 0;
                  const matchesExisting =
                    row.clientLabel.trim() !== '' &&
                    existingLabelSet.has(row.clientLabel.trim());

                  return (
                    <div
                      key={row.id}
                      className={`preview-row${hasError ? ' preview-row-error' : ''}`}
                    >
                      <div className="preview-row-head">
                        <label className="preview-check">
                          <input
                            type="checkbox"
                            checked={row.included && !hasError}
                            disabled={hasError}
                            onChange={(e) => updateDraft(row.id, { included: e.target.checked })}
                          />
                          <span>{row.lineNumber}行目を取り込む</span>
                        </label>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {matchesExisting && !hasError && (
                            <span className="badge badge-info">登録済ピン・相性を引継</span>
                          )}
                          {hasError ? (
                            <span className="badge badge-danger">
                              <IconAlert size={12} />
                              <span>修正が必要</span>
                            </span>
                          ) : (
                            <span className="badge badge-safe">
                              <IconCheck size={12} />
                              <span>OK</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="preview-fields">
                        <div className="form-field">
                          <label className="form-label" style={{ fontSize: '0.78rem' }}>
                            利用者ID・記号
                          </label>
                          <input
                            className="input"
                            style={{ minHeight: '38px' }}
                            type="text"
                            value={row.clientLabel}
                            onChange={(e) =>
                              updateDraft(row.id, { clientLabel: e.target.value })
                            }
                            aria-label={`${row.lineNumber}行目の記号`}
                          />
                        </div>

                        <div className="form-field">
                          <label className="form-label" style={{ fontSize: '0.78rem' }}>
                            希望時間帯
                          </label>
                          <div className="time-range-row">
                            <input
                              className="input tabular"
                              style={{ minHeight: '38px', padding: '4px 8px' }}
                              type="time"
                              value={row.windowStart}
                              onChange={(e) =>
                                updateDraft(row.id, { windowStart: e.target.value })
                              }
                              aria-label={`${row.lineNumber}行目の開始時刻`}
                            />
                            <span>〜</span>
                            <input
                              className="input tabular"
                              style={{ minHeight: '38px', padding: '4px 8px' }}
                              type="time"
                              value={row.windowEnd}
                              onChange={(e) =>
                                updateDraft(row.id, { windowEnd: e.target.value })
                              }
                              aria-label={`${row.lineNumber}行目の終了時刻`}
                            />
                          </div>
                        </div>

                        <div className="form-field">
                          <label className="form-label" style={{ fontSize: '0.78rem' }}>
                            所要（分）
                          </label>
                          <input
                            className="input tabular"
                            style={{ minHeight: '38px' }}
                            type="number"
                            min={1}
                            max={720}
                            value={row.durationMin}
                            onChange={(e) =>
                              updateDraft(row.id, { durationMin: Number(e.target.value) })
                            }
                            aria-label={`${row.lineNumber}行目の所要時間`}
                          />
                        </div>
                      </div>

                      <div className="form-field">
                        <label className="form-label" style={{ fontSize: '0.78rem' }}>
                          手元用メモ
                        </label>
                        <input
                          className="input"
                          style={{ minHeight: '38px' }}
                          type="text"
                          value={row.memo}
                          onChange={(e) => updateDraft(row.id, { memo: e.target.value })}
                          aria-label={`${row.lineNumber}行目のメモ`}
                        />
                      </div>

                      {row.errors.length > 0 && (
                        <ul
                          className="unassigned-reasons"
                          style={{ color: 'var(--danger-fg)', fontWeight: 600 }}
                        >
                          {row.errors.map((err, i) => (
                            <li key={i}>{err}</li>
                          ))}
                        </ul>
                      )}
                      {row.warnings.length > 0 && (
                        <ul className="unassigned-reasons" style={{ color: 'var(--warn-fg)' }}>
                          {row.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="modal-foot">
          {phase === 'input' ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                キャンセル
              </button>
              <button
                id="btn-parse-preview"
                type="button"
                className="btn btn-primary"
                onClick={handleParse}
              >
                解析して確認プレビューへ
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPhase('input')}
              >
                入力画面に戻る
              </button>
              <button
                id="btn-approve-bulk-import"
                type="button"
                className="btn btn-primary"
                disabled={validIncludedRows.length === 0}
                onClick={handleApprove}
              >
                <IconCheck size={16} />
                <span>確認して {validIncludedRows.length}件 を取り込む</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
