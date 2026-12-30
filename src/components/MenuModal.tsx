import { useEffect } from 'react';
import {
  IconChevronRight,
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
      <div className="modal-panel menu-panel ios-sheet-grouped">
        <div className="modal-head">
          <h2 id="menu-modal-title" className="modal-title">
            <span>設定・メニュー</span>
          </h2>
          <button
            type="button"
            className="ios-circle-close"
            onClick={onClose}
            aria-label="メニューを閉じる"
          >
            <IconClose size={17} />
          </button>
        </div>

        <div className="modal-body ios-menu-body">
          <div className="ios-privacy-callout">
            <span className="ios-privacy-callout-icon" aria-hidden="true">
              <IconLock size={16} />
            </span>
            <div className="ios-privacy-callout-text">
              <strong>端末内保存のみ・入力データの外部送信なし</strong>
              <span>
                駅名・町名検索は番地等を送信前に自動ブロックします。現在地は地図移動のみに使用し保存しません。
              </span>
            </div>
          </div>

          <div className="ios-menu-section">
            <span className="ios-section-caption">設定・管理</span>
            <div className="ios-group-card">
              <button
                id="btn-menu-bases"
                type="button"
                className="ios-list-row"
                onClick={act(onOpenBases)}
              >
                <span className="ios-row-icon ios-row-icon-blue">
                  <IconHome size={16} />
                </span>
                <span className="ios-row-text">
                  <strong>よく使う拠点リスト</strong>
                  <span>事業所・駅・詰所を登録して使い回す</span>
                </span>
                <span className="ios-row-trailing">
                  <span className="ios-row-value tabular">{baseCount}件</span>
                  <IconChevronRight size={16} className="ios-chevron" />
                </span>
              </button>

              <button
                id="btn-open-settings"
                type="button"
                className="ios-list-row"
                onClick={act(onOpenSettings)}
              >
                <span className="ios-row-icon ios-row-icon-gray">
                  <IconSettings size={16} />
                </span>
                <span className="ios-row-text">
                  <strong>移動時間の設定</strong>
                  <span>徒歩・自転車・車の速度や迂回係数を調整</span>
                </span>
                <IconChevronRight size={16} className="ios-chevron" />
              </button>

              <button
                id="btn-menu-backup"
                type="button"
                className="ios-list-row"
                onClick={act(onOpenBackup)}
              >
                <span className="ios-row-icon ios-row-icon-indigo">
                  <IconDownload size={16} />
                </span>
                <span className="ios-row-text">
                  <strong>バックアップ・復元（暗号化）</strong>
                  <span>パスワード付きファイルで安全に保存・移行</span>
                </span>
                <IconChevronRight size={16} className="ios-chevron" />
              </button>

              <button
                id="btn-menu-privacy"
                type="button"
                className="ios-list-row"
                onClick={act(onOpenPrivacyInfo)}
              >
                <span className="ios-row-icon ios-row-icon-green">
                  <IconLock size={16} />
                </span>
                <span className="ios-row-text">
                  <strong>データ保護と安全設計について</strong>
                  <span>通信許可範囲・位置情報・地図タイルの説明</span>
                </span>
                <IconChevronRight size={16} className="ios-chevron" />
              </button>
            </div>
          </div>

          <div className="ios-menu-section">
            <span className="ios-section-caption">データ操作</span>
            <div className="ios-group-card">
              <button
                id="btn-load-dummy"
                type="button"
                className="ios-list-row"
                onClick={act(onRequestLoadDummy)}
              >
                <span className="ios-row-icon ios-row-icon-amber">
                  <IconDemo size={16} />
                </span>
                <span className="ios-row-text">
                  <strong>ダミーデータを読み込む</strong>
                  <span>動作確認用の架空データ（2名・5件・2拠点）</span>
                </span>
                <IconChevronRight size={16} className="ios-chevron" />
              </button>

              <button
                id="btn-wipe-all"
                type="button"
                className="ios-list-row ios-list-row-destructive"
                onClick={act(onRequestWipeAll)}
              >
                <span className="ios-row-icon ios-row-icon-red">
                  <IconTrash size={16} />
                </span>
                <span className="ios-row-text">
                  <strong>全データ完全消去</strong>
                  <span>共用端末対策（2段階確認付き）</span>
                </span>
                <IconChevronRight size={16} className="ios-chevron" />
              </button>
            </div>
          </div>

          <p className="ios-menu-footnote">
            ※プライベートモードではデータが消えやすいため、通常のブラウザまたは「ホーム画面に追加」でのご利用と、定期的な暗号化バックアップをおすすめします。
          </p>
        </div>
      </div>
    </div>
  );
}
