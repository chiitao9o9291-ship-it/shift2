import { addDays, formatJapaneseDate } from '../lib/date';
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconMoreHorizontal,
  IconRoute,
} from './Icons';

interface HeaderProps {
  selectedDate: string;
  todayDate: string;
  weekExpanded: boolean;
  onToggleWeekExpanded: () => void;
  onSelectDate: (dateKey: string) => void;
  onOpenMenu: () => void;
}

export function Header({
  selectedDate,
  todayDate,
  weekExpanded,
  onToggleWeekExpanded,
  onSelectDate,
  onOpenMenu,
}: HeaderProps) {
  const isTodaySelected = selectedDate === todayDate;

  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            <IconRoute size={17} />
          </span>
          <h1 className="brand-title">訪問ルート案メーカー</h1>
        </div>

        <div className="header-date-nav" aria-label="日付の切り替え">
          <button
            id="header-prev-day"
            type="button"
            className="header-icon-btn"
            onClick={() => onSelectDate(addDays(selectedDate, -1))}
            aria-label="前の日へ"
          >
            <IconChevronLeft size={19} />
          </button>

          <button
            id="header-date-toggle"
            type="button"
            className="header-date-pill"
            aria-expanded={weekExpanded}
            aria-controls="week-calendar-strip"
            onClick={onToggleWeekExpanded}
            title="週カレンダーを表示・非表示"
          >
            <span className="tabular">{formatJapaneseDate(selectedDate)}</span>
            <IconChevronDown
              size={15}
              className={`header-date-chevron${weekExpanded ? ' expanded' : ''}`}
            />
          </button>

          <button
            id="header-next-day"
            type="button"
            className="header-icon-btn"
            onClick={() => onSelectDate(addDays(selectedDate, 1))}
            aria-label="次の日へ"
          >
            <IconChevronRight size={19} />
          </button>

          {!isTodaySelected && (
            <button
              id="week-today"
              type="button"
              className="header-today-btn"
              onClick={() => onSelectDate(todayDate)}
            >
              今日
            </button>
          )}
        </div>

        <button
          id="btn-open-menu"
          type="button"
          className="header-menu-btn"
          onClick={onOpenMenu}
          aria-label="メニューを開く"
          title="メニュー・設定"
        >
          <IconMoreHorizontal size={20} />
        </button>
      </div>
    </header>
  );
}
