import type { DailyPlan } from '../types/domain';
import {
  addDays,
  formatJapaneseDate,
  formatWeekRangeLabel,
  getWeekDays,
  getWeekStartMonday,
} from '../lib/date';

interface WeekBarProps {
  selectedDate: string;
  todayDate: string;
  days: Record<string, DailyPlan>;
  onSelectDate: (dateKey: string) => void;
}

export function WeekBar({ selectedDate, todayDate, days, onSelectDate }: WeekBarProps) {
  const weekStart = getWeekStartMonday(selectedDate);
  const weekDays = getWeekDays(weekStart);
  const rangeLabel = formatWeekRangeLabel(weekStart);
  const isThisWeek = getWeekStartMonday(todayDate) === weekStart;

  return (
    <section className="week-bar" aria-label="カレンダー週と日付の選択">
      <div className="week-bar-inner">
        <div className="week-nav-row">
          <button
            id="week-prev"
            type="button"
            className="btn btn-secondary btn-sm week-nav-btn"
            onClick={() => onSelectDate(addDays(selectedDate, -7))}
          >
            ‹ 前週
          </button>

          <div className="week-range-group">
            <span className="week-range-label tabular">{rangeLabel}</span>
            {!isThisWeek || selectedDate !== todayDate ? (
              <button
                id="week-today"
                type="button"
                className="btn btn-soft btn-sm week-today-btn"
                onClick={() => onSelectDate(todayDate)}
              >
                今週・今日
              </button>
            ) : (
              <span className="badge badge-primary" style={{ fontSize: '0.72rem' }}>
                今日を表示中
              </span>
            )}
          </div>

          <button
            id="week-next"
            type="button"
            className="btn btn-secondary btn-sm week-nav-btn"
            onClick={() => onSelectDate(addDays(selectedDate, 7))}
          >
            次週 ›
          </button>
        </div>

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
      </div>
    </section>
  );
}
