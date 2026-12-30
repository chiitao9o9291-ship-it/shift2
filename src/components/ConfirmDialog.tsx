import { useEffect, useState } from 'react';
import { IconAlert, IconClose, IconTrash } from './Icons';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  detailList?: string[];
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'warn';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  detailList,
  confirmLabel,
  cancelLabel = 'キャンセル',
  tone = 'primary',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const confirmClass =
    tone === 'danger' ? 'btn btn-danger' : 'btn btn-primary';

  return (
    <div
      className="modal-backdrop modal-backdrop-alert"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <h2 id="confirm-dialog-title" className="modal-title">
            {tone !== 'primary' && <IconAlert size={18} />}
            <span>{title}</span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancel}
            aria-label="閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>
        <div className="modal-body">
          <p style={{ margin: 0 }}>{description}</p>
          {detailList && detailList.length > 0 && (
            <ul className="unassigned-reasons">
              {detailList.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={confirmClass} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface WipeAllDataDialogProps {
  open: boolean;
  helperCount: number;
  visitCount: number;
  onConfirmWipe: () => void;
  onCancel: () => void;
}

/**
 * Two-step confirmation dialog to protect shared devices from accidental data loss.
 */
export function WipeAllDataDialog({
  open,
  helperCount,
  visitCount,
  onConfirmWipe,
  onCancel,
}: WipeAllDataDialogProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [understood, setUnderstood] = useState(false);

  useEffect(() => {
    if (open) {
      setStep(1);
      setUnderstood(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop modal-backdrop-alert"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wipe-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <h2 id="wipe-dialog-title" className="modal-title" style={{ color: 'var(--danger-fg)' }}>
            <IconTrash size={18} />
            <span>
              {step === 1
                ? '全データ完全消去（確認 1 / 2）'
                : '全データ完全消去（最終確認 2 / 2）'}
            </span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancel}
            aria-label="閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal-body">
          {step === 1 ? (
            <>
              <p style={{ margin: 0 }}>
                共用端末のプライバシー保護のため、このブラウザ内に保存されているすべてのデータを消去します。
              </p>
              <div className="notice-banner notice-banner-danger" style={{ margin: 0 }}>
                <ul className="unassigned-reasons" style={{ margin: 0 }}>
                  <li>ヘルパー情報：{helperCount}名</li>
                  <li>利用者・訪問予定・手元メモ：{visitCount}件</li>
                  <li>作成したルート案・移動速度などの設定</li>
                </ul>
              </div>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                消去後は元に戻せません。よろしければ「次へ進む（最終確認）」を押してください。
              </p>
            </>
          ) : (
            <>
              <p style={{ margin: 0, fontWeight: 700, color: 'var(--danger-fg)' }}>
                本当にすべてのデータを完全に消去しますか？
              </p>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                この操作は取り消せません。ブラウザ内保存領域（ローカルストレージ）のデータがすべて空になります。
              </p>
              <label className="confirm-check-box">
                <input
                  id="wipe-confirm-checkbox"
                  type="checkbox"
                  checked={understood}
                  onChange={(e) => setUnderstood(e.target.checked)}
                />
                <span>全データを完全に消去し、元に戻せないことを理解しました</span>
              </label>
            </>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            キャンセル
          </button>
          {step === 1 ? (
            <button
              id="wipe-step1-next"
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setStep(2)}
            >
              次へ進む（最終確認）
            </button>
          ) : (
            <button
              id="wipe-final-confirm"
              type="button"
              className="btn btn-danger"
              disabled={!understood}
              onClick={onConfirmWipe}
            >
              <IconTrash size={16} />
              <span>完全に消去する</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
