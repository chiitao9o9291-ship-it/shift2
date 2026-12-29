import { useEffect, useMemo, useRef, useState } from 'react';
import type { Helper, RoutePlanResult, Visit } from '../types/domain';
import { formatRouteForLine } from '../lib/lineFormat';
import { IconAlert, IconCheck, IconClose, IconCopy } from './Icons';

interface LineCopyModalProps {
  open: boolean;
  initialHelperId: string | null;
  selectedDate: string;
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult;
  onClose: () => void;
}

export function LineCopyModal({
  open,
  initialHelperId,
  selectedDate,
  helpers,
  visits,
  routeResult,
  onClose,
}: LineCopyModalProps) {
  const [scopeHelperId, setScopeHelperId] = useState<string>('__all__');
  // Privacy invariant: ALWAYS reset includeMemo to OFF whenever modal opens.
  const [includeMemo, setIncludeMemo] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setScopeHelperId(initialHelperId ?? '__all__');
    setIncludeMemo(false);
    setCopied(false);
    setCopyError(null);
  }, [open, initialHelperId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const previewText = useMemo(() => {
    return formatRouteForLine(selectedDate, helpers, visits, routeResult, {
      includeMemo,
      helperId: scopeHelperId === '__all__' ? null : scopeHelperId,
    });
  }, [selectedDate, helpers, visits, routeResult, includeMemo, scopeHelperId]);

  if (!open) return null;

  const handleCopy = async () => {
    setCopyError(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(previewText);
      } else if (textareaRef.current) {
        textareaRef.current.select();
        const ok = document.execCommand('copy');
        if (!ok) throw new Error('execCommand failed');
      } else {
        throw new Error('clipboard unavailable');
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopyError(
        '自動コピーに失敗しました。下のテキストを長押しまたは全選択してコピーしてください。'
      );
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.select();
      }
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="line-copy-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <h2 id="line-copy-title" className="modal-title">
            <IconCopy size={18} />
            <span>LINE用テキストコピー</span>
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
          <div className="form-field">
            <label htmlFor="line-copy-scope" className="form-label">
              コピー対象
            </label>
            <select
              id="line-copy-scope"
              className="select"
              value={scopeHelperId}
              onChange={(e) => {
                setScopeHelperId(e.target.value);
                setCopied(false);
              }}
            >
              <option value="__all__">全員分（未割当一覧も含む）</option>
              {helpers.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} のみ
                </option>
              ))}
            </select>
          </div>

          <label className="line-memo-toggle">
            <input
              id="line-copy-include-memo"
              type="checkbox"
              checked={includeMemo}
              onChange={(e) => {
                setIncludeMemo(e.target.checked);
                setCopied(false);
              }}
            />
            <span>手元メモを含める（個人情報保護のため標準OFF）</span>
          </label>

          {includeMemo && (
            <div className="notice-banner notice-banner-warn" style={{ margin: 0 }} role="alert">
              <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '6px' }}>
                <IconAlert size={15} />
                <span>
                  手元メモには番地や鍵情報などの個人情報が含まれている可能性があります。送信前に必ず下の内容をご確認ください。
                </span>
              </span>
            </div>
          )}

          <div className="form-field">
            <label htmlFor="line-copy-preview" className="form-label">
              コピー内容プレビュー（手動調整の内容も反映済み）
            </label>
            <textarea
              ref={textareaRef}
              id="line-copy-preview"
              className="textarea line-preview-textarea tabular"
              readOnly
              rows={10}
              value={previewText}
            />
          </div>

          {copyError && (
            <div className="notice-banner notice-banner-danger" style={{ margin: 0 }} role="alert">
              {copyError}
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            閉じる
          </button>
          <button
            id="btn-line-copy-exec"
            type="button"
            className="btn btn-primary"
            onClick={handleCopy}
          >
            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
            <span>{copied ? 'コピーしました' : 'クリップボードにコピー'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
