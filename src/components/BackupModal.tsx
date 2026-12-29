import { useEffect, useState } from 'react';
import type { AppState } from '../types/domain';
import { decryptAppState, encryptAppState } from '../lib/backup';
import { getTodayDateKey } from '../lib/date';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconDownload,
  IconLock,
  IconUpload,
} from './Icons';

interface BackupModalProps {
  open: boolean;
  appState: AppState;
  onRestoreState: (restored: AppState) => void;
  onClose: () => void;
}

export function BackupModal({ open, appState, onRestoreState, onClose }: BackupModalProps) {
  const [mode, setMode] = useState<'export' | 'restore'>('export');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fileText, setFileText] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<AppState | null>(null);

  useEffect(() => {
    if (open) {
      setMode('export');
      setPassword('');
      setConfirmPassword('');
      setFileText(null);
      setFileName('');
      setBusy(false);
      setError(null);
      setSuccessMsg(null);
      setPendingRestore(null);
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

  const totalDays = Object.keys(appState.days).length;

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (password.length < 4) {
      setError('暗号化パスワードは4文字以上で入力してください。');
      return;
    }
    if (password !== confirmPassword) {
      setError('確認用パスワードが一致していません。');
      return;
    }

    setBusy(true);
    try {
      const encrypted = await encryptAppState(appState, password);
      const blob = new Blob([encrypted], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `helper-route-backup-${getTodayDateKey()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setSuccessMsg('暗号化バックアップファイルを書き出しました。パスワードは忘れずに控えてください。');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '書き出しに失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setPendingRestore(null);
    const file = e.target.files?.[0];
    if (!file) {
      setFileText(null);
      setFileName('');
      return;
    }
    try {
      const text = await file.text();
      setFileText(text);
      setFileName(file.name);
    } catch {
      setError('ファイルの読み込みに失敗しました。');
    }
  };

  const handleDecryptPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setPendingRestore(null);
    if (!fileText) {
      setError('復元するバックアップファイル（.json）を選択してください。');
      return;
    }
    if (!password) {
      setError('復号用のパスワードを入力してください。');
      return;
    }

    setBusy(true);
    try {
      const loaded = await decryptAppState(fileText, password, getTodayDateKey());
      setPendingRestore(loaded.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : '復元に失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRestore = () => {
    if (!pendingRestore) return;
    onRestoreState(pendingRestore);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-head">
          <h2 id="backup-modal-title" className="modal-title">
            <IconLock size={18} />
            <span>バックアップ・復元（暗号化）</span>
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
          <div className="notice-banner notice-banner-info" style={{ margin: 0, fontSize: '0.82rem' }}>
            <span>
              暗号化・復号はすべてブラウザ内で完結し、外部へ送信されません。プライベートモードではデータが消えやすいため、<strong>通常ブラウザ／ホーム画面追加での利用＋定期バックアップ</strong>をおすすめします。
            </span>
          </div>

          <div className="backup-mode-tabs" role="tablist">
            <button
              id="backup-tab-export"
              type="button"
              role="tab"
              aria-selected={mode === 'export'}
              className={`btn btn-sm${mode === 'export' ? ' btn-primary' : ' btn-secondary'}`}
              onClick={() => {
                setMode('export');
                setError(null);
                setSuccessMsg(null);
                setPendingRestore(null);
              }}
            >
              <IconDownload size={14} />
              <span>書き出し（保存）</span>
            </button>
            <button
              id="backup-tab-restore"
              type="button"
              role="tab"
              aria-selected={mode === 'restore'}
              className={`btn btn-sm${mode === 'restore' ? ' btn-primary' : ' btn-secondary'}`}
              onClick={() => {
                setMode('restore');
                setError(null);
                setSuccessMsg(null);
                setPendingRestore(null);
              }}
            >
              <IconUpload size={14} />
              <span>復元（読み込み）</span>
            </button>
          </div>

          {mode === 'export' ? (
            <form onSubmit={handleExport} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} noValidate>
              <div className="sample-box tabular" style={{ fontSize: '0.82rem' }}>
                現在の保存対象：拠点 <strong>{appState.bases.length}件</strong> / ヘルパー{' '}
                <strong>{appState.helpers.length}名</strong> / 利用者{' '}
                <strong>{appState.clients.length}件</strong> / 日別データ{' '}
                <strong>{totalDays}日分</strong>
              </div>

              <div className="form-field">
                <label htmlFor="backup-export-pw" className="form-label">
                  暗号化パスワード（4文字以上）
                </label>
                <input
                  id="backup-export-pw"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="復元時に必要になります"
                />
              </div>

              <div className="form-field">
                <label htmlFor="backup-export-pw-confirm" className="form-label">
                  パスワード（確認用）
                </label>
                <input
                  id="backup-export-pw-confirm"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="同じパスワードを再入力"
                />
              </div>

              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}
              {successMsg && (
                <div className="notice-banner notice-banner-info" style={{ margin: 0 }} role="status">
                  <span>{successMsg}</span>
                </div>
              )}

              <button
                id="btn-execute-export"
                type="submit"
                className="btn btn-primary btn-block"
                disabled={busy}
              >
                <IconDownload size={16} />
                <span>{busy ? '暗号化しています...' : '暗号化してダウンロード'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleDecryptPreview} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} noValidate>
              <div className="form-field">
                <label htmlFor="backup-file-input" className="form-label">
                  バックアップファイル（.json）
                </label>
                <input
                  id="backup-file-input"
                  type="file"
                  accept="application/json,.json"
                  onChange={handleFileChange}
                  className="input"
                  style={{ padding: '8px' }}
                />
                {fileName && <span className="form-hint">選択中：{fileName}</span>}
              </div>

              <div className="form-field">
                <label htmlFor="backup-restore-pw" className="form-label">
                  復元用パスワード
                </label>
                <input
                  id="backup-restore-pw"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="書き出し時に設定したパスワード"
                />
              </div>

              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}

              {!pendingRestore ? (
                <button
                  id="btn-decrypt-preview"
                  type="submit"
                  className="btn btn-secondary btn-block"
                  disabled={busy}
                >
                  <IconUpload size={16} />
                  <span>{busy ? '確認しています...' : 'ファイルを確認する'}</span>
                </button>
              ) : (
                <div
                  className="notice-banner notice-banner-warn"
                  style={{ margin: 0, flexDirection: 'column', gap: '8px' }}
                  role="alert"
                >
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <IconAlert size={15} />
                    <span>復元内容の確認（現在のデータを上書きします）</span>
                  </strong>
                  <div className="tabular" style={{ fontSize: '0.84rem' }}>
                    拠点：{pendingRestore.bases.length}件 / ヘルパー：{pendingRestore.helpers.length}名 /
                    利用者：{pendingRestore.clients.length}件 / 日別データ：
                    {Object.keys(pendingRestore.days).length}日分
                  </div>
                  <button
                    id="btn-confirm-restore"
                    type="button"
                    className="btn btn-danger btn-block"
                    onClick={handleConfirmRestore}
                  >
                    <IconCheck size={16} />
                    <span>この内容で復元する（上書き）</span>
                  </button>
                </div>
              )}
            </form>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
