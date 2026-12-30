import { useMemo, useState } from 'react';
import {
  TRAVEL_MODE_LABELS,
  getVisitRequiredStaff,
  type Helper,
  type ResultViewMode,
  type RoutePlanResult,
  type TravelSettings,
  type Visit,
} from '../types/domain';
import { formatJapaneseDate } from '../lib/date';
import { STOP_WARNING_BADGE_LABELS } from '../lib/manualRoute';
import { formatDuration, formatMinToTime } from '../lib/time';
import {
  IconAlert,
  IconChevronRight,
  IconCopy,
  IconDemo,
  IconEdit,
  IconList,
  IconRoute,
  IconSliders,
  IconTimeline,
  IconUndo,
  IconUserX,
} from './Icons';
import { WorkloadBalancePanel } from './WorkloadBalancePanel';
import { RouteTimelineView } from './RouteTimelineView';
import { ManualAdjustModal, type ManualAdjustTarget } from './ManualAdjustModal';
import { LineCopyModal } from './LineCopyModal';

interface ResultTabProps {
  selectedDate: string;
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult | null;
  settings: TravelSettings;
  canUndo: boolean;
  selectedHelperFilter: string | null;
  selectedVisitId: string | null;
  onSelectHelperFilter: (helperId: string | null) => void;
  onSelectVisit: (visitId: string, jumpToMap?: boolean) => void;
  onEditVisit: (visitId: string) => void;
  onRequestLoadDummy: () => void;
  onRequestRegenerateRoute: () => void;
  onManualMove: (
    visitId: string,
    targetHelperId: string,
    targetIndex: number,
    sourceHelperId: string
  ) => void;
  onManualUnassign: (visitId: string, sourceHelperId: string) => void;
  onManualAssign: (visitId: string, targetHelperId: string, targetIndex: number) => void;
  onUndoManualEdit: () => void;
  onRequestAbsenceReassign: (helperId: string) => void;
}

export function ResultTab({
  selectedDate,
  helpers,
  visits,
  routeResult,
  settings,
  canUndo,
  selectedHelperFilter,
  selectedVisitId,
  onSelectHelperFilter,
  onSelectVisit,
  onEditVisit,
  onRequestLoadDummy,
  onRequestRegenerateRoute,
  onManualMove,
  onManualUnassign,
  onManualAssign,
  onUndoManualEdit,
  onRequestAbsenceReassign,
}: ResultTabProps) {
  const [viewMode, setViewMode] = useState<ResultViewMode>('list');
  const [adjustTarget, setAdjustTarget] = useState<ManualAdjustTarget>(null);
  const [lineCopyOpen, setLineCopyOpen] = useState(false);
  const [lineCopyHelperId, setLineCopyHelperId] = useState<string | null>(null);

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
            ? '「ヘルパー」と「訪問先」を登録してから、下のボタンでルート案を作成できます。'
            : `稼働${helpers.filter((h) => h.working !== false).length}名・訪問予定${visits.length}件から、相性・性別・資格・2人介助・中抜け枠・移動時間を考慮したルート案を作成できます。`}
        </p>
        {helpers.length === 0 && visits.length === 0 && (
          <button type="button" className="btn btn-soft" onClick={onRequestLoadDummy}>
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
  const errorStopCount = routeResult.errorStopCount ?? 0;
  const warningStopCount = routeResult.warningStopCount ?? 0;

  const openLineCopy = (helperId: string | null) => {
    setLineCopyHelperId(helperId);
    setLineCopyOpen(true);
  };

  return (
    <div className="result-tab-wrap ios-tab-content">
      <div className="ios-list-header">
        <div className="ios-list-header-title">
          <h2 className="section-title">ルート</h2>
          {routeResult.manuallyEdited ? (
            <span className="badge badge-primary compact-badge">手動調整済</span>
          ) : (
            <span className="ios-list-header-sub tabular">
              {routeResult.calculatedAt} 計算
            </span>
          )}
        </div>
        <button
          id="btn-regenerate-route"
          type="button"
          className="ios-add-pill ios-mobile-only-inline"
          onClick={onRequestRegenerateRoute}
        >
          <IconRoute size={14} />
          <span>再作成</span>
        </button>
      </div>

      {/* Unified iOS Segmented View Switch & Quick Actions */}
      <div className="result-toolbar">
        <div className="result-view-switch" role="group" aria-label="表示切替">
          <button
            id="btn-view-list"
            type="button"
            className={`view-switch-btn${viewMode === 'list' ? ' active' : ''}`}
            aria-pressed={viewMode === 'list'}
            onClick={() => setViewMode('list')}
          >
            <IconList size={14} />
            <span>リスト</span>
          </button>
          <button
            id="btn-view-timeline"
            type="button"
            className={`view-switch-btn${viewMode === 'timeline' ? ' active' : ''}`}
            aria-pressed={viewMode === 'timeline'}
            onClick={() => setViewMode('timeline')}
          >
            <IconTimeline size={14} />
            <span>タイムライン</span>
          </button>
        </div>

        <div className="result-toolbar-actions">
          <button
            id="btn-undo-manual-edit"
            type="button"
            className="ios-toolbar-pill"
            disabled={!canUndo}
            onClick={onUndoManualEdit}
            title={canUndo ? '直前の操作を元に戻します' : '戻せる操作はありません'}
          >
            <IconUndo size={14} />
            <span>戻す</span>
          </button>
          <button
            id="btn-open-line-copy"
            type="button"
            className="ios-toolbar-pill"
            onClick={() => openLineCopy(selectedHelperFilter)}
          >
            <IconCopy size={14} />
            <span>LINE</span>
          </button>
        </div>
      </div>

      {/* Unified 3-column KPI Card */}
      <div className="ios-kpi-card" role="group" aria-label="ルート集計">
        <div className="ios-kpi-cell">
          <span className="summary-label">割当済</span>
          <span
            className={`summary-value tabular${
              routeResult.unassigned.length === 0 && errorStopCount === 0
                ? ' summary-value-safe'
                : ''
            }`}
          >
            {routeResult.assignedCount}/{routeResult.totalVisits}件
          </span>
        </div>
        <div className="ios-kpi-cell">
          <span className="summary-label">未割当・不足</span>
          <span
            className={`summary-value tabular${
              routeResult.unassigned.length > 0 ? ' summary-value-warn' : ''
            }`}
          >
            {routeResult.unassigned.length}件
          </span>
        </div>
        <div className="ios-kpi-cell">
          <span className="summary-label">移動目安</span>
          <span className="summary-value tabular">
            {formatDuration(routeResult.totalTravelMin)}
          </span>
        </div>
      </div>

      {(errorStopCount > 0 || warningStopCount > 0) && (
        <div
          className={`notice-banner ${
            errorStopCount > 0 ? 'notice-banner-danger' : 'notice-banner-warn'
          }`}
          style={{ margin: 0 }}
          role="status"
        >
          <span className="notice-inline-flex">
            <IconAlert size={15} />
            <span>
              {errorStopCount > 0 ? (
                <>
                  警告（重複・休憩かぶり・性別／資格不足・2人介助不足等）が{' '}
                  <strong>{errorStopCount}件</strong> あります。行をタップして調整できます。
                </>
              ) : (
                <>
                  注意が必要な訪問予定が <strong>{warningStopCount}件</strong> あります。
                </>
              )}
            </span>
          </span>
        </div>
      )}

      {avoidCount > 0 && errorStopCount === 0 && (
        <div className="notice-banner notice-banner-warn" style={{ margin: 0 }} role="status">
          <span className="notice-inline-flex">
            <IconAlert size={15} />
            <span>
              相性「<strong>△ できれば避ける</strong>」での割当が <strong>{avoidCount}件</strong> あります。
            </span>
          </span>
        </div>
      )}

      {routeResult.warnings.length > 0 && (
        <div
          className="notice-banner notice-banner-warn"
          style={{ margin: 0, flexDirection: 'column', gap: '4px' }}
        >
          <strong className="notice-inline-flex">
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

      {/* Workload Balance Summary */}
      <WorkloadBalancePanel helpers={helpers} routeResult={routeResult} />

      {/* Unassigned Visits Box */}
      {routeResult.unassigned.length > 0 && (
        <section className="unassigned-card" aria-label="割り当てできなかった訪問先">
          <h3 className="unassigned-title">
            <IconAlert size={16} />
            <span>未割当・不足（{routeResult.unassigned.length}件）</span>
          </h3>
          {routeResult.unassigned.map((item) => (
            <div key={item.visitId} className="unassigned-item">
              <div className="unassigned-item-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <strong>{item.clientLabel}</strong>
                  {item.requiredStaff === 2 && (
                    <span className="badge badge-danger compact-badge">
                      2人介助：あと{item.shortfallCount ?? 2}名不足
                    </span>
                  )}
                </div>
                <div className="unassigned-item-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm compact-action-btn"
                    onClick={() =>
                      setAdjustTarget({ kind: 'unassigned', visitId: item.visitId })
                    }
                  >
                    <IconSliders size={13} />
                    <span>手動割当</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm compact-action-btn"
                    onClick={() => onEditVisit(item.visitId)}
                  >
                    <IconEdit size={13} />
                    <span>編集</span>
                  </button>
                </div>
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

      {/* Helper filter chips */}
      {helpers.length > 1 && (
        <div className="ios-filter-scroll" role="group" aria-label="ヘルパーで絞り込み">
          <button
            type="button"
            className={`filter-chip${selectedHelperFilter === null ? ' active' : ''}`}
            onClick={() => onSelectHelperFilter(null)}
          >
            全員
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

      {/* Main Content: List View vs Timeline View */}
      {viewMode === 'timeline' ? (
        <RouteTimelineView
          helpers={helpers}
          visits={visits}
          routeResult={routeResult}
          selectedHelperFilter={selectedHelperFilter}
          selectedVisitId={selectedVisitId}
          onOpenAdjustStop={(helperId, visitId, stopIndex) => {
            onSelectVisit(visitId, false);
            setAdjustTarget({ kind: 'assigned', helperId, visitId, stopIndex });
          }}
        />
      ) : (
        visibleRoutes.map((route) => {
          const helper = helperMap.get(route.helperId);
          if (!helper) return null;

          return (
            <article key={route.helperId} className="route-card">
              <div className="route-card-head">
                <div className="route-card-head-left">
                  <span className="color-dot" style={{ background: helper.color }} />
                  <span className="entity-name">{helper.name}</span>
                  <span className="route-card-sub tabular">
                    {TRAVEL_MODE_LABELS[helper.travelMode]} ・ {route.stops.length}件 ・ 移動{route.totalTravelMin}分
                  </span>
                  {helper.working === false && (
                    <span className="badge badge-neutral compact-badge">休み</span>
                  )}
                </div>
                <div className="route-card-head-right">
                  {helper.working !== false && (
                    <button
                      id={`btn-absence-reassign-${helper.id}`}
                      type="button"
                      className="ios-card-action-danger"
                      onClick={() => onRequestAbsenceReassign(helper.id)}
                      aria-label={`${helper.name}を急な欠勤として再振り分け`}
                    >
                      <IconUserX size={13} />
                      <span>欠勤</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ios-card-action-btn"
                    onClick={() => openLineCopy(helper.id)}
                    aria-label={`${helper.name}の予定をLINEコピー`}
                  >
                    <IconCopy size={13} />
                    <span>LINE</span>
                  </button>
                </div>
              </div>

              <div className="route-timeline">
                {route.stops.length === 0 ? (
                  <p className="route-empty-note">
                    {helper.working === false
                      ? 'この日はお休み（非稼働）に設定されています。'
                      : '割り当てられた訪問予定はありません。'}
                  </p>
                ) : (
                  route.stops.map((stop, stopIndex) => {
                    const visit = visitMap.get(stop.visitId);
                    if (!visit) return null;
                    const isSelected = selectedVisitId === visit.id;
                    const manualWarnings = stop.manualWarnings ?? [];
                    const hasError = manualWarnings.some((w) => w.severity === 'error');
                    const hasManualWarn = !hasError && manualWarnings.length > 0;
                    const isTwoPerson =
                      stop.requiredStaff === 2 || getVisitRequiredStaff(visit) === 2;
                    const partnerNames = (stop.partnerHelperIds ?? [])
                      .map((id) => helperMap.get(id)?.name)
                      .filter((n): n is string => Boolean(n));

                    return (
                      <div key={`${helper.id}-${stop.visitId}`} className="route-stop-group">
                        {stop.afterBreak &&
                          stop.breakStartMin !== undefined &&
                          stop.breakEndMin !== undefined && (
                            <div className="break-divider tabular">
                              <span>
                                休憩（{formatMinToTime(stop.breakStartMin)}〜
                                {formatMinToTime(stop.breakEndMin)}）
                              </span>
                            </div>
                          )}

                        <div className="timeline-leg tabular">
                          {stop.fromBase ? (
                            <span>
                              拠点発 {formatMinToTime(stop.departPrevMin)}頃 ・ 移動 約
                              {stop.travelFromPrevMin}分（{stop.distanceFromPrevKm.toFixed(1)}km）
                            </span>
                          ) : stop.order === 1 || stop.afterBreak ? (
                            <span>拠点未設定（移動0分）</span>
                          ) : (
                            <span>
                              {formatMinToTime(stop.departPrevMin)}発 ・ 移動 約
                              {stop.travelFromPrevMin}分（{stop.distanceFromPrevKm.toFixed(1)}km）
                            </span>
                          )}
                          {stop.waitMin > 0 && (
                            <span className="badge badge-neutral compact-badge">
                              待機{stop.waitMin}分
                            </span>
                          )}
                        </div>

                        <div
                          className={`timeline-stop${isSelected ? ' selected' : ''}${
                            hasError
                              ? ' timeline-stop-error'
                              : hasManualWarn || stop.compatibility === 'avoid'
                              ? ' timeline-stop-avoid'
                              : ''
                          }`}
                          onClick={() => {
                            onSelectVisit(visit.id, false);
                            setAdjustTarget({
                              kind: 'assigned',
                              helperId: helper.id,
                              visitId: visit.id,
                              stopIndex,
                            });
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectVisit(visit.id, false);
                              setAdjustTarget({
                                kind: 'assigned',
                                helperId: helper.id,
                                visitId: visit.id,
                                stopIndex,
                              });
                            }
                          }}
                        >
                          <span className="stop-num" style={{ background: helper.color }}>
                            {stop.order}
                          </span>
                          <div className="stop-body">
                            <div className="stop-top">
                              <span className="stop-time tabular">
                                {formatMinToTime(stop.serviceStartMin)}〜
                                {formatMinToTime(stop.serviceEndMin)}
                              </span>
                              <span className="form-hint tabular">
                                {visit.durationMin}分
                              </span>
                            </div>

                            <div className="stop-name-badges">
                              <span className="stop-name">{visit.clientLabel}</span>
                              {isTwoPerson && (
                                <span className="badge badge-two-person compact-badge">
                                  2人介助
                                </span>
                              )}
                              {isTwoPerson && partnerNames.length > 0 && (
                                <span className="badge badge-info compact-badge">
                                  ペア：{partnerNames.join('・')}
                                </span>
                              )}
                              {stop.compatibility === 'preferred' && (
                                <span className="badge badge-safe compact-badge">◎ 優先</span>
                              )}
                              {stop.compatibility === 'avoid' &&
                                !manualWarnings.some((w) => w.kind === 'compatibility-avoid') && (
                                  <span className="badge badge-warn compact-badge">△ 回避</span>
                                )}
                              {manualWarnings.map((w, wIdx) => (
                                <span
                                  key={wIdx}
                                  className={`badge compact-badge ${
                                    w.severity === 'error' ? 'badge-danger' : 'badge-warn'
                                  }`}
                                >
                                  {STOP_WARNING_BADGE_LABELS[w.kind]}
                                </span>
                              ))}
                            </div>

                            {manualWarnings.length > 0 && (
                              <ul
                                className={`stop-warning-list${
                                  hasError ? ' stop-warning-list-error' : ''
                                }`}
                              >
                                {manualWarnings.map((w, wIdx) => (
                                  <li key={wIdx}>{w.message}</li>
                                ))}
                              </ul>
                            )}

                            {manualWarnings.length === 0 &&
                              stop.compatibility === 'avoid' &&
                              stop.compatibilityNote && (
                                <div className="stop-avoid-reason">{stop.compatibilityNote}</div>
                              )}
                            {visit.memo && <span className="stop-memo">{visit.memo}</span>}
                          </div>
                          <IconChevronRight size={16} className="ios-chevron stop-chevron" />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </article>
          );
        })
      )}

      {/* Manual Adjust Modal */}
      <ManualAdjustModal
        target={adjustTarget}
        helpers={helpers}
        visits={visits}
        routeResult={routeResult}
        settings={settings}
        onMoveStop={onManualMove}
        onUnassignStop={onManualUnassign}
        onAssignVisit={onManualAssign}
        onJumpToMap={(visitId) => onSelectVisit(visitId, true)}
        onEditVisit={onEditVisit}
        onClose={() => setAdjustTarget(null)}
      />

      {/* LINE Copy Modal */}
      <LineCopyModal
        open={lineCopyOpen}
        initialHelperId={lineCopyHelperId}
        selectedDate={selectedDate}
        helpers={helpers}
        visits={visits}
        routeResult={routeResult}
        onClose={() => setLineCopyOpen(false)}
      />
    </div>
  );
}
