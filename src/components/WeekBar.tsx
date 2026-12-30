import type { DailyPlan } from '../types/domain';
import {
  addDays,
  formatJapaneseDate,
  getWeekDays,
  getWeekStartMonday,
} from '../lib/date';
import { IconChevronLeft, IconChevronRight } from './Icons';

interface WeekBarProps {
  selectedDate: string;
  todayDate: string;
  days: Record<string, DailyPlan>;
  expanded: boolean;
  onSelectDate: (dateKey: string) => void;
}

export function WeekBar({
  selectedDate,
  todayDate,
  days,
  expanded,
  onSelectDate,
}: WeekBarProps) {
  if (!expanded) return null;

  const weekStart = getWeekStartMonday(selectedDate);
  const weekDays = getWeekDays(weekStart);

  return (
    <section
      id="week-calendar-strip"
      className="week-bar"
      aria-label="カレンダー週と日付の選択"
    >
      <div className="week-bar-inner">
        <button
          id="week-prev"
          type="button"
          className="week-arrow-btn"
          onClick={() => onSelectDate(addDays(selectedDate, -7))}
          aria-label="前の週へ"
          title="前の週へ"
        >
          <IconChevronLeft size={16} />
        </button>

        <div className="week-days-grid" role="group" aria-label="日付ボタン（月〜日）">
          {weekDays.map((day) => {
            const plan = days[day.dateKey];
            const visitCount = plan?.visits.length ?? 0;
            const hasRoute = Boolean(plan?.routeResult);
            const isSelected = day.dateKey === selectedDate;
            const isToday = day.dateKey === todayDate;

            const statusNote = hasRoute
              ? ` 訪問${visitCount}件 ルート作成済`
              : visitCount > 0
              ? ` 訪問${visitCount}件`
              : ' 予定なし';

            return (
              <button
                key={day.dateKey}
                id={`day-btn-${day.dateKey}`}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${formatJapaneseDate(day.dateKey)}${isToday ? ' 今日' : ''}${statusNote}`}
                className={`day-btn${isSelected ? ' active' : ''}${
                  isToday && !isSelected ? ' is-today' : ''
                }${day.isWeekend === 'sat' ? ' is-sat' : ''}${
                  day.isWeekend === 'sun' ? ' is-sun' : ''
                }`}
                onClick={() => onSelectDate(day.dateKey)}
              >
                <span className="day-weekday">{day.weekdayLabel}</span>
                <span className="day-num tabular">{day.dayOfMonth}</span>
                <span className="day-dots" aria-hidden="true">
                  {hasRoute ? (
                    <span className="day-dot day-dot-route" title="ルート作成済" />
                  ) : visitCount > 0 ? (
                    <span className="day-dot day-dot-visits" title={`訪問${visitCount}件`} />
                  ) : (
                    <span className="day-dot day-dot-empty" />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <button
          id="week-next"
          type="button"
          className="week-arrow-btn"
          onClick={() => onSelectDate(addDays(selectedDate, 7))}
          aria-label="次の週へ"
          title="次の週へ"
        >
          <IconChevronRight size={16} />
        </button>
      </div>
    </section>
  );
}
