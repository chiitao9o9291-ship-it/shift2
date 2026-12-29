import { IconLock, IconMenu, IconRoute } from './Icons';

interface HeaderProps {
  onOpenPrivacyInfo: () => void;
  onOpenMenu: () => void;
}

export function Header({ onOpenPrivacyInfo, onOpenMenu }: HeaderProps) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            <IconRoute size={18} />
          </span>
          <h1 className="brand-title">訪問ルート案メーカー</h1>
          <button
            id="privacy-status-btn"
            type="button"
            className="privacy-badge"
            onClick={onOpenPrivacyInfo}
            title="データ保護についての説明を表示"
          >
            <IconLock size={12} />
            <span className="privacy-text-long">端末内のみ保存・外部送信なし</span>
            <span className="privacy-text-short">端末内のみ</span>
          </button>
        </div>

        <button
          id="btn-open-menu"
          type="button"
          className="header-menu-btn"
          onClick={onOpenMenu}
          aria-label="メニューを開く"
        >
          <IconMenu size={19} />
          <span>メニュー</span>
        </button>
      </div>
    </header>
  );
}
