import { useMemo } from 'react';
import {
  TRAVEL_MODE_LABELS,
  getHelperTimeSlots,
  type Helper,
  type RoutePlanResult,
  type RouteStop,
  type Visit,
} from '../types/domain';
import { formatDuration, formatMinToTime, parseTimeToMin, validateTimeSlots } from '../lib/time';
import { IconAlert } from './Icons';

const PX_PER_MIN = 2.0; // 120px per hour
const DEFAULT_RANGE_START = 8 * 60;
const DEFAULT_RANGE_END = 18 * 60;
const MIN_FREE_GAP_LABEL_MIN = 45;

interface RouteTimelineViewProps {
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult;
  selectedHelperFilter: string | null;
  selectedVisitId: string | null;
  onOpenAdjustStop: (helperId: string, visitId: string, stopIndex: number) => void;
}

interface SlotBand {
  startMin: number;
  endMin: number;
}

function getValidSlots(helper: Helper): SlotBand[] {
  const check = validateTimeSlots(getHelperTimeSlots(helper));
  if (!check.valid) return [];
  return check.sorted
    .map((s) => {
      const startMin = parseTimeToMin(s.start);
      const endMin = parseTimeToMin(s.end);
      if (startMin === null || endMin === null || endMin <= startMin) return null;
      return { startMin, endMin };
    })
    .filter((s): s is SlotBand => s !== null);
}

function getBreakBands(slots: SlotBand[]): SlotBand[] {
  const breaks: SlotBand[] = [];
  for (let i = 0; i < slots.length - 1; i++) {
    if (slots[i + 1].startMin > slots[i].endMin) {
      breaks.push({ startMin: slots[i].endMin, endMin: slots[i + 1].startMin });
    }
  }
  return breaks;
}

export function RouteTimelineView({
  helpers,
  visits,
  routeResult,
  selectedHelperFilter,
  selectedVisitId,
  onOpenAdjustStop,
}: RouteTimelineViewProps) {
  const visitMap = useMemo(() => new Map(visits.map((v) => [v.id, v])), [visits]);
  const routeMap = useMemo(
    () => new Map(routeResult.routes.map((r) => [r.helperId, r])),
    [routeResult.routes]
  );

  const visibleHelpers = useMemo(
    () => helpers.filter((h) => !selectedHelperFilter || h.id === selectedHelperFilter),
    [helpers, selectedHelperFilter]
  );

  const { rangeStartMin, rangeEndMin, hours } = useMemo(() => {
    let minVal = Infinity;
    let maxVal = -Infinity;

    for (const h of visibleHelpers) {
      if (h.working !== false) {
        for (const s of getValidSlots(h)) {
          minVal = Math.min(minVal, s.startMin);
          maxVal = Math.max(maxVal, s.endMin);
        }
      }
      const route = routeMap.get(h.id);
      if (route) {
        for (const stop of route.stops) {
          minVal = Math.min(minVal, stop.departPrevMin, stop.serviceStartMin);
          maxVal = Math.max(maxVal, stop.serviceEndMin);
        }
      }
    }

    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      minVal = DEFAULT_RANGE_START;
      maxVal = DEFAULT_RANGE_END;
    }

    let start = Math.floor(minVal / 60) * 60;
    let end = Math.ceil(maxVal / 60) * 60;
    if (end - start < 240) {
      end = start + 240;
    }
    start = Math.max(0, start);
    end = Math.min(24 * 60, Math.max(start + 60, end));

    const hourMarks: number[] = [];
    for (let m = start; m <= end; m += 60) {
      hourMarks.push(m);
    }

    return { rangeStartMin: start, rangeEndMin: end, hours: hourMarks };
  }, [visibleHelpers, routeMap]);

  const totalWidth = (rangeEndMin - rangeStartMin) * PX_PER_MIN;
  const toX = (min: number) => (min - rangeStartMin) * PX_PER_MIN;
  const toW = (startMin: number, endMin: number) => Math.max(2, (endMin - startMin) * PX_PER_MIN);

  const computeFreeGaps = (slots: SlotBand[], stops: RouteStop[]): SlotBand[] => {
    const gaps: SlotBand[] = [];
    for (const slot of slots) {
      const intervals: SlotBand[] = [];
      for (const stop of stops) {
        const busyStart = stop.travelFromPrevMin > 0 ? Math.min(stop.departPrevMin, stop.serviceStartMin) : stop.serviceStartMin;
        const busyEnd = stop.serviceEndMin;
        const cs = Math.max(slot.startMin, busyStart);
        const ce = Math.min(slot.endMin, busyEnd);
        if (ce > cs) {
          intervals.push({ startMin: cs, endMin: ce });
        }
      }
      intervals.sort((a, b) => a.startMin - b.startMin);
      let cursor = slot.startMin;
      for (const iv of intervals) {
        if (iv.startMin - cursor >= MIN_FREE_GAP_LABEL_MIN) {
          gaps.push({ startMin: cursor, endMin: iv.startMin });
        }
        cursor = Math.max(cursor, iv.endMin);
      }
      if (slot.endMin - cursor >= MIN_FREE_GAP_LABEL_MIN) {
        gaps.push({ startMin: cursor, endMin: slot.endMin });
      }
    }
    return gaps;
  };

  const helperMap = useMemo(() => new Map(helpers.map((h) => [h.id, h])), [helpers]);

  return (
    <div className="timeline-card" aria-label="時間軸タイムライン表示">
      <div className="timeline-top-meta">
        <div className="timeline-legend">
          <span className="timeline-legend-item">
            <span className="tl-swatch tl-swatch-slot" />
            <span>稼働・空き</span>
          </span>
          <span className="timeline-legend-item">
            <span className="tl-swatch tl-swatch-visit" />
            <span>訪問</span>
          </span>
          <span className="timeline-legend-item">
            <span className="tl-swatch tl-swatch-travel" />
            <span>移動</span>
          </span>
          <span className="timeline-legend-item">
            <span className="tl-swatch tl-swatch-break" />
            <span>休憩</span>
          </span>
          <span className="timeline-legend-item">
            <span className="tl-swatch tl-swatch-warn" />
            <span>警告</span>
          </span>
        </div>
        <span className="form-hint">左右にスクロール・ブロックをタップして調整</span>
      </div>

      <div className="timeline-scroll-wrap">
        <div className="timeline-grid" style={{ width: `${92 + totalWidth}px` }}>
          {/* Hour Ruler Header */}
          <div className="timeline-header-row">
            <div className="timeline-sticky-col timeline-corner-cell">ヘルパー</div>
            <div className="timeline-ruler-track" style={{ width: `${totalWidth}px` }}>
              {hours.map((hMin, idx) => (
                <div
                  key={hMin}
                  className={`timeline-hour-label tabular${
                    idx === hours.length - 1 ? ' timeline-hour-label-end' : ''
                  }`}
                  style={{ left: `${toX(hMin)}px` }}
                >
                  {formatMinToTime(hMin)}
                </div>
              ))}
            </div>
          </div>

          {/* Helper Rows */}
          {visibleHelpers.map((helper) => {
            const route = routeMap.get(helper.id);
            const stops = route?.stops ?? [];
            const isOff = helper.working === false;
            const slots = isOff ? [] : getValidSlots(helper);
            const breaks = isOff ? [] : getBreakBands(slots);
            const freeGaps = isOff ? [] : computeFreeGaps(slots, stops);

            return (
              <div
                key={helper.id}
                className={`timeline-helper-row${isOff ? ' timeline-helper-row-off' : ''}`}
              >
                <div className="timeline-sticky-col timeline-helper-cell">
                  <div className="timeline-helper-name-line">
                    <span className="color-dot" style={{ background: helper.color }} />
                    <span className="timeline-helper-name">{helper.name}</span>
                  </div>
                  <div className="timeline-helper-sub tabular">
                    <span>{TRAVEL_MODE_LABELS[helper.travelMode]}</span>
                    {isOff ? (
                      <span className="badge badge-neutral compact-badge">休み</span>
                    ) : (
                      <span>{stops.length}件</span>
                    )}
                  </div>
                </div>

                <div className="timeline-track" style={{ width: `${totalWidth}px` }}>
                  {/* Working Slot Tracks */}
                  {slots.map((slot, idx) => (
                    <div
                      key={`slot-${idx}`}
                      className="timeline-slot-band"
                      style={{
                        left: `${toX(slot.startMin)}px`,
                        width: `${toW(slot.startMin, slot.endMin)}px`,
                      }}
                    />
                  ))}

                  {/* Mid-day Break Hatch Bands */}
                  {breaks.map((br, idx) => {
                    const width = toW(br.startMin, br.endMin);
                    return (
                      <div
                        key={`brk-${idx}`}
                        className="timeline-break-band"
                        style={{ left: `${toX(br.startMin)}px`, width: `${width}px` }}
                        title={`休憩・中抜け ${formatMinToTime(br.startMin)}〜${formatMinToTime(
                          br.endMin
                        )}`}
                      >
                        {width >= 36 && <span>休憩</span>}
                      </div>
                    );
                  })}

                  {/* Free Gap Labels */}
                  {freeGaps.map((gap, idx) => {
                    const width = toW(gap.startMin, gap.endMin);
                    return (
                      <div
                        key={`gap-${idx}`}
                        className="timeline-free-gap tabular"
                        style={{ left: `${toX(gap.startMin)}px`, width: `${width}px` }}
                      >
                        {width >= 68 && <span>空き {formatDuration(gap.endMin - gap.startMin)}</span>}
                      </div>
                    );
                  })}

                  {/* Hourly Gridlines */}
                  {hours.map((hMin) => (
                    <div
                      key={`gl-${hMin}`}
                      className="timeline-gridline"
                      style={{ left: `${toX(hMin)}px` }}
                    />
                  ))}

                  {/* Travel Bars */}
                  {stops.map((stop) => {
                    if (stop.travelFromPrevMin <= 0) return null;
                    const tStart = stop.departPrevMin;
                    const tEnd = Math.min(stop.serviceStartMin, stop.departPrevMin + stop.travelFromPrevMin);
                    if (tEnd <= tStart) return null;
                    const width = toW(tStart, tEnd);
                    return (
                      <div
                        key={`trv-${stop.visitId}`}
                        className="timeline-travel-bar"
                        style={{ left: `${toX(tStart)}px`, width: `${width}px` }}
                        title={`移動 約${stop.travelFromPrevMin}分（${formatMinToTime(
                          tStart
                        )}〜${formatMinToTime(tEnd)}）`}
                      />
                    );
                  })}

                  {/* Interactive Visit Blocks */}
                  {stops.map((stop, stopIndex) => {
                    const visit = visitMap.get(stop.visitId);
                    if (!visit) return null;
                    const rawLeft = toX(stop.serviceStartMin);
                    const rawWidth = toW(stop.serviceStartMin, stop.serviceEndMin);
                    const displayWidth = Math.max(44, rawWidth);
                    const warnings = stop.manualWarnings ?? [];
                    const hasError = warnings.some((w) => w.severity === 'error');
                    const hasWarn = !hasError && (warnings.length > 0 || stop.compatibility === 'avoid');
                    const isSelected = selectedVisitId === visit.id;
                    const isTwoPerson = stop.requiredStaff === 2 || visit.requiredStaff === 2;
                    const partnerNames = (stop.partnerHelperIds ?? [])
                      .map((id) => helperMap.get(id)?.name)
                      .filter((n): n is string => Boolean(n));
                    const pairNote = isTwoPerson
                      ? partnerNames.length > 0
                        ? `2人介助（ペア：${partnerNames.join('・')}）`
                        : '2人介助（あと1名不足）'
                      : '';

                    return (
                      <button
                        key={stop.visitId}
                        type="button"
                        className={`timeline-visit-block${isSelected ? ' selected' : ''}${
                          hasError ? ' has-error' : hasWarn ? ' has-warn' : ''
                        }`}
                        style={{
                          left: `${Math.max(0, rawLeft)}px`,
                          width: `${displayWidth}px`,
                          background: hasError
                            ? 'var(--danger-bg)'
                            : hasWarn
                            ? 'var(--warn-bg)'
                            : helper.color,
                          borderColor: hasError
                            ? 'var(--danger-fg)'
                            : hasWarn
                            ? '#d97706'
                            : 'rgba(255,255,255,0.65)',
                          color: hasError
                            ? 'var(--danger-fg)'
                            : hasWarn
                            ? 'var(--warn-fg)'
                            : '#ffffff',
                        }}
                        title={
                          `${visit.clientLabel} ${formatMinToTime(stop.serviceStartMin)}〜${formatMinToTime(
                            stop.serviceEndMin
                          )}${pairNote ? ` / ${pairNote}` : ''}`
                        }
                        onClick={() => onOpenAdjustStop(helper.id, visit.id, stopIndex)}
                        aria-label={`${helper.name} ${stop.order}件目 ${visit.clientLabel} ${formatMinToTime(
                          stop.serviceStartMin
                        )}から${formatMinToTime(stop.serviceEndMin)} ${pairNote} ${
                          hasError ? '警告あり' : hasWarn ? '注意あり' : ''
                        } タップして調整`}
                      >
                        <div className="tl-block-top">
                          <span className="tl-block-order tabular">{stop.order}</span>
                          <span className="tl-block-name">{visit.clientLabel}</span>
                          {isTwoPerson && (
                            <span className="tl-block-two-pill">2人</span>
                          )}
                          {hasError ? (
                            <span className="tl-block-icon" aria-hidden="true">
                              <IconAlert size={11} />
                            </span>
                          ) : stop.compatibility === 'preferred' ? (
                            <span className="tl-block-symbol">◎</span>
                          ) : stop.compatibility === 'avoid' ? (
                            <span className="tl-block-symbol">△</span>
                          ) : null}
                        </div>
                        <div className="tl-block-time tabular">
                          {formatMinToTime(stop.serviceStartMin)}〜{formatMinToTime(stop.serviceEndMin)}
                          {isTwoPerson && partnerNames.length > 0 ? ` ・${partnerNames[0]}` : ''}
                        </div>
                      </button>
                    );
                  })}

                  {isOff && stops.length === 0 && (
                    <div className="timeline-off-note">お休み（非稼働）</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
