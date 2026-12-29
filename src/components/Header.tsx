import { IconDemo, IconLock, IconRoute, IconSettings, IconTrash } from './Icons';

interface HeaderProps {
  onOpenPrivacyInfo: () => void;
  onOpenSettings: () => void;
  onRequestLoadDummy: () => void;
  onRequestWipeAll: () => void;
}

export function Header({
  onOpenPrivacyInfo,
  onOpenSettings,
  onRequestLoadDummy,
  onRequestWipeAll,
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            <IconRoute size={20} />
          </span>
          <h1 className="brand-title">訪問ルート案メーカー</h1>
          <button
            id="privacy-status-btn"
            type="button"
            className="privacy-badge"
            onClick={onOpenPrivacyInfo}
            title="データ保護についての説明を表示"
          >
            <IconLock size={13} />
            <span>端末内のみ保存・外部送信なし</span>
          </button>
        </div>

        <nav className="header-actions" aria-label="アプリ操作">
          <button
            id="btn-open-settings"
            type="button"
            className="header-btn"
            onClick={onOpenSettings}
          >
            <IconSettings size={15} />
            <span>設定</span>
          </button>
          <button
            id="btn-load-dummy"
            type="button"
            className="header-btn"
            onClick={onRequestLoadDummy}
          >
            <IconDemo size={15} />
            <span>ダミー読込</span>
          </button>
          <button
            id="btn-wipe-all"
            type="button"
            className="header-btn header-btn-danger"
            onClick={onRequestWipeAll}
          >
            <IconTrash size={15} />
            <span>全データ消去</span>
          </button>
        </nav>
      </div>
    </header>
  );
}
