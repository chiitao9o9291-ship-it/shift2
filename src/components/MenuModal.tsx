import { useEffect } from 'react';
import {
  IconClose,
  IconDemo,
  IconDownload,
  IconHome,
  IconLock,
  IconSettings,
  IconTrash,
} from './Icons';

interface MenuModalProps {
  open: boolean;
  baseCount: number;
  onOpenBases: () => void;
  onOpenSettings: () => void;
  onOpenBackup: () => void;
  onOpenPrivacyInfo: () => void;
  onRequestLoadDummy: () => void;
  onRequestWipeAll: () => void;
  onClose: () => void;
}

export function MenuModal({
  open,
  baseCount,
  onOpenBases,
  onOpenSettings,
  onOpenBackup,
  onOpenPrivacyInfo,
  onRequestLoadDummy,
  onRequestWipeAll,
  onClose,
}: MenuModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <div
      className="modal-backdrop modal-backdrop-menu"
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel menu-panel">
        <div className="modal-head">
          <h2 id="menu-modal-title" className="modal-title">
            <span>メニュー・管理</span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="メニューを閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: '8px' }}>
          <button
            id="btn-menu-bases"
            type="button"
            className="menu-item-btn"
            onClick={act(onOpenBases)}
          >
            <span className="menu-item-icon">
              <IconHome size={18} />
            </span>
            <span className="menu-item-text">
              <strong>よく使う拠点リスト</strong>
              <span>事業所・駅・詰所を登録して使い回す</span>
            </span>
            <span className="badge badge-neutral tabular">{baseCount}件</span>
          </button>

          <button
            id="btn-open-settings"
            type="button"
            className="menu-item-btn"
            onClick={act(onOpenSettings)}
          >
            <span className="menu-item-icon">
              <IconSettings size={18} />
            </span>
            <span className="menu-item-text">
              <strong>移動時間の設定</strong>
              <span>徒歩・自転車・車の速度や迂回係数を調整</span>
            </span>
          </button>

          <button
            id="btn-menu-backup"
            type="button"
            className="menu-item-btn"
            onClick={act(onOpenBackup)}
          >
            <span className="menu-item-icon">
              <IconDownload size={18} />
            </span>
            <span className="menu-item-text">
              <strong>バックアップ・復元（暗号化）</strong>
              <span>パスワード付きファイルで安全に保存・移行</span>
            </span>
          </button>

          <button
            id="btn-load-dummy"
            type="button"
            className="menu-item-btn"
            onClick={act(onRequestLoadDummy)}
          >
            <span className="menu-item-icon">
              <IconDemo size={18} />
            </span>
            <span className="menu-item-text">
              <strong>ダミーデータを読み込む</strong>
              <span>動作確認用の架空データ（2名・5件・2拠点）</span>
            </span>
          </button>

          <button
            id="btn-menu-privacy"
            type="button"
            className="menu-item-btn"
            onClick={act(onOpenPrivacyInfo)}
          >
            <span className="menu-item-icon" style={{ color: 'var(--safe-fg)', background: 'var(--safe-bg)' }}>
              <IconLock size={18} />
            </span>
            <span className="menu-item-text">
              <strong>データ保護と安全設計について</strong>
              <span>端末内保存・外部送信なしの説明</span>
            </span>
          </button>

          <button
            id="btn-wipe-all"
            type="button"
            className="menu-item-btn menu-item-danger"
            onClick={act(onRequestWipeAll)}
          >
            <span className="menu-item-icon" style={{ color: 'var(--danger-fg)', background: 'var(--danger-bg)' }}>
              <IconTrash size={18} />
            </span>
            <span className="menu-item-text">
              <strong>全データ完全消去</strong>
              <span>共用端末対策（2段階確認付き）</span>
            </span>
          </button>

          <div className="notice-banner notice-banner-info" style={{ margin: '6px 0 0', fontSize: '0.79rem' }}>
            <span>
              ※プライベートモードではデータが消えやすいため、<strong>通常のブラウザまたは「ホーム画面に追加」でのご利用＋定期的なバックアップ</strong>をおすすめします。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
