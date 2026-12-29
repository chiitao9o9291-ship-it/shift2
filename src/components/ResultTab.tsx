import { useMemo } from 'react';
import {
  TRAVEL_MODE_LABELS,
  type Helper,
  type RoutePlanResult,
  type Visit,
} from '../types/domain';
import { formatJapaneseDate } from '../lib/date';
import { formatDuration, formatMinToTime } from '../lib/time';
import { IconAlert, IconDemo, IconEdit, IconPin, IconRoute } from './Icons';

interface ResultTabProps {
  selectedDate: string;
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult | null;
  selectedHelperFilter: string | null;
  selectedVisitId: string | null;
  onSelectHelperFilter: (helperId: string | null) => void;
  onSelectVisit: (visitId: string, jumpToMap?: boolean) => void;
  onEditVisit: (visitId: string) => void;
  onRequestLoadDummy: () => void;
}

export function ResultTab({
  selectedDate,
  helpers,
  visits,
  routeResult,
  selectedHelperFilter,
  selectedVisitId,
  onSelectHelperFilter,
  onSelectVisit,
  onEditVisit,
  onRequestLoadDummy,
}: ResultTabProps) {
  const helperMap = useMemo(() => new Map(helpers.map((h) => [h.id, h])), [helpers]);
  const visitMap = useMemo(() => new Map(visits.map((v) => [v.id, v])), [visits]);
  const dateLabel = formatJapaneseDate(selectedDate);

  if (!routeResult) {
    return (
      <div className="empty-state">
        <span className="empty-icon">
          <IconRoute size={24} />
        </span>
        <p className="empty-title">{dateLabel} のルート案はまだありません</p>
        <p className="empty-desc">
          {helpers.length === 0 || visits.length === 0
            ? '「ヘルパー」と「訪問先」を登録してから、下のボタンでルート案を作成してください。'
            : `稼働${helpers.filter((h) => h.working !== false).length}名・訪問予定${visits.length}件から、相性・中抜け枠・移動時間を考慮したルート案を作成できます。`}
        </p>
        {helpers.length === 0 && visits.length === 0 && (
          <button type="button" className="btn btn-secondary" onClick={onRequestLoadDummy}>
            <IconDemo size={16} />
            <span>ダミーデータを読み込んで試す</span>
          </button>
        )}
      </div>
    );
  }

  const visibleRoutes = routeResult.routes.filter(
    (r) => !selectedHelperFilter || r.helperId === selectedHelperFilter
  );

  const avoidCount = routeResult.avoidAssignedCount ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div className="section-header compact-section-header">
        <h2 className="section-title">
          ルート結果
          <span className="section-date-sub">（{dateLabel}）</span>
        </h2>
        <span className="form-hint tabular">計算：{routeResult.calculatedAt}</span>
      </div>

      <div className="summary-grid">
        <div className="summary-tile">
          <span className="summary-label">割当済</span>
          <span
            className={`summary-value tabular${
              routeResult.unassigned.length === 0 ? ' summary-value-safe' : ''
            }`}
          >
            {routeResult.assignedCount} / {routeResult.totalVisits}件
          </span>
        </div>
        <div className="summary-tile">
          <span className="summary-label">未割当</span>
          <span
            className={`summary-value tabular${
              routeResult.unassigned.length > 0 ? ' summary-value-warn' : ''
            }`}
          >
            {routeResult.unassigned.length}件
          </span>
        </div>
        <div className="summary-tile">
          <span className="summary-label">合計移動目安</span>
          <span className="summary-value tabular">
            {formatDuration(routeResult.totalTravelMin)}
          </span>
        </div>
      </div>

      {avoidCount > 0 && (
        <div className="notice-banner notice-banner-warn" style={{ margin: 0 }} role="status">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <IconAlert size={15} />
            <span>
              相性「<strong>△ できれば避ける</strong>」での割り当てが{' '}
              <strong>{avoidCount}件</strong> あります（各枠に理由を表示しています）。
            </span>
          </span>
        </div>
      )}

      {routeResult.warnings.length > 0 && (
        <div
          className="notice-banner notice-banner-warn"
          style={{ margin: 0, flexDirection: 'column', gap: '4px' }}
        >
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <IconAlert size={15} />
            <span>確認事項</span>
          </strong>
          <ul className="unassigned-reasons" style={{ margin: 0 }}>
            {routeResult.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {routeResult.unassigned.length > 0 && (
        <section className="unassigned-card" aria-label="割り当てできなかった訪問先">
          <h3 className="unassigned-title">
            <IconAlert size={17} />
            <span>割り当てできなかった訪問先（{routeResult.unassigned.length}件）</span>
          </h3>
          {routeResult.unassigned.map((item) => (
            <div key={item.visitId} className="unassigned-item">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <strong>{item.clientLabel}</strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onEditVisit(item.visitId)}
                >
                  <IconEdit size={13} />
                  <span>編集・ピン設定</span>
                </button>
              </div>
              <ul className="unassigned-reasons">
                {item.reasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
              <span className="unassigned-suggestion">対処のヒント：{item.suggestion}</span>
            </div>
          ))}
        </section>
      )}

      {helpers.length > 1 && (
        <div className="preset-row" role="group" aria-label="ヘルパーで絞り込み">
          <button
            type="button"
            className={`filter-chip${selectedHelperFilter === null ? ' active' : ''}`}
            onClick={() => onSelectHelperFilter(null)}
          >
            全員表示
          </button>
          {helpers.map((h) => (
            <button
              key={h.id}
              type="button"
              className={`filter-chip${selectedHelperFilter === h.id ? ' active' : ''}`}
              onClick={() =>
                onSelectHelperFilter(selectedHelperFilter === h.id ? null : h.id)
              }
            >
              <span className="color-dot" style={{ background: h.color }} />
              <span>{h.name}</span>
            </button>
          ))}
        </div>
      )}

      {visibleRoutes.map((route) => {
        const helper = helperMap.get(route.helperId);
        if (!helper) return null;

        return (
          <article key={route.helperId} className="route-card">
            <div className="route-card-head">
              <div className="entity-title-row">
                <span className="color-dot" style={{ background: helper.color }} />
                <span className="entity-name">{helper.name}</span>
                <span className="badge badge-neutral compact-badge">
                  {TRAVEL_MODE_LABELS[helper.travelMode]}
                </span>
                {helper.working === false && (
                  <span className="badge badge-neutral compact-badge">休み</span>
                )}
              </div>
              <div className="entity-meta tabular" style={{ fontSize: '0.78rem' }}>
                <span>{route.stops.length}件</span>
                <span>移動 約{route.totalTravelMin}分</span>
                <span>約{route.totalDistanceKm.toFixed(1)}km</span>
              </div>
            </div>

            <div className="route-timeline">
              {route.stops.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  {helper.working === false
                    ? 'この日はお休み（非稼働）に設定されています。'
                    : '割り当てられた訪問予定はありません。'}
                </p>
              ) : (
                route.stops.map((stop) => {
                  const visit = visitMap.get(stop.visitId);
                  if (!visit) return null;
                  const isSelected = selectedVisitId === visit.id;

                  return (
                    <div
                      key={stop.visitId}
                      style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}
                    >
                      {stop.afterBreak &&
                        stop.breakStartMin !== undefined &&
                        stop.breakEndMin !== undefined && (
                          <div className="break-divider tabular">
                            <span>
                              休憩・中抜け（{formatMinToTime(stop.breakStartMin)}〜
                              {formatMinToTime(stop.breakEndMin)}）
                            </span>
                          </div>
                        )}

                      <div className="timeline-leg tabular">
                        {stop.fromBase ? (
                          <span>
                            出発拠点（{formatMinToTime(stop.departPrevMin)}頃）から移動：約
                            {stop.travelFromPrevMin}分（{stop.distanceFromPrevKm.toFixed(2)}km）
                          </span>
                        ) : stop.order === 1 || stop.afterBreak ? (
                          <span>拠点ピン未設定のため移動0分で開始</span>
                        ) : (
                          <span>
                            移動（{formatMinToTime(stop.departPrevMin)}発）：約
                            {stop.travelFromPrevMin}分（{stop.distanceFromPrevKm.toFixed(2)}km）
                          </span>
                        )}
                        {stop.waitMin > 0 && (
                          <span className="badge badge-neutral compact-badge">
                            待機 {stop.waitMin}分
                          </span>
                        )}
                      </div>

                      <div
                        className={`timeline-stop${isSelected ? ' selected' : ''}${
                          stop.compatibility === 'avoid' ? ' timeline-stop-avoid' : ''
                        }`}
                        onClick={() => onSelectVisit(visit.id, false)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectVisit(visit.id, false);
                          }
                        }}
                      >
                        <span className="stop-num" style={{ background: helper.color }}>
                          {stop.order}
                        </span>
                        <div className="stop-body">
                          <div className="stop-top">
                            <span className="stop-time tabular">
                              {formatMinToTime(stop.serviceStartMin)} 〜{' '}
                              {formatMinToTime(stop.serviceEndMin)}
                            </span>
                            <span className="form-hint tabular">
                              {visit.durationMin}分 / 希望 {visit.windowStart}〜{visit.windowEnd}
                            </span>
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '6px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                              <span className="stop-name">{visit.clientLabel}</span>
                              {stop.compatibility === 'preferred' && (
                                <span className="badge badge-safe compact-badge">◎ 優先</span>
                              )}
                              {stop.compatibility === 'avoid' && (
                                <span className="badge badge-warn compact-badge">△ 回避希望</span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="badge badge-primary compact-badge"
                              style={{ border: '1px solid var(--primary-border)', cursor: 'pointer' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectVisit(visit.id, true);
                              }}
                            >
                              <IconPin size={11} />
                              <span>地図で見る</span>
                            </button>
                          </div>
                          {stop.compatibility === 'avoid' && stop.compatibilityNote && (
                            <div className="stop-avoid-reason">
                              {stop.compatibilityNote}
                            </div>
                          )}
                          {visit.memo && <span className="stop-memo">{visit.memo}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
