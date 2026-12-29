import { useEffect, useMemo, useState } from 'react';
import {
  COMPATIBILITY_META,
  GENDER_PREF_LABELS,
  TRAVEL_MODE_LABELS,
  getVisitCompatibility,
  getVisitPreferredGender,
  getVisitRequiredSkills,
  getVisitRequiredStaff,
  type Helper,
  type RoutePlanResult,
  type TravelSettings,
  type Visit,
} from '../types/domain';
import {
  STOP_WARNING_BADGE_LABELS,
  findRecommendedInsertIndex,
  previewStopPlacement,
} from '../lib/manualRoute';
import { formatMinToTime } from '../lib/time';
import {
  IconAlert,
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconClose,
  IconEdit,
  IconPin,
  IconSliders,
} from './Icons';

export type ManualAdjustTarget =
  | { kind: 'assigned'; helperId: string; visitId: string; stopIndex: number }
  | { kind: 'unassigned'; visitId: string }
  | null;

interface ManualAdjustModalProps {
  target: ManualAdjustTarget;
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult;
  settings: TravelSettings;
  onMoveStop: (
    visitId: string,
    targetHelperId: string,
    targetIndex: number,
    sourceHelperId: string
  ) => void;
  onUnassignStop: (visitId: string, sourceHelperId: string) => void;
  onAssignVisit: (visitId: string, targetHelperId: string, targetIndex: number) => void;
  onJumpToMap: (visitId: string) => void;
  onEditVisit: (visitId: string) => void;
  onClose: () => void;
}

export function ManualAdjustModal({
  target,
  helpers,
  visits,
  routeResult,
  settings,
  onMoveStop,
  onUnassignStop,
  onAssignVisit,
  onJumpToMap,
  onEditVisit,
  onClose,
}: ManualAdjustModalProps) {
  const helperMap = useMemo(() => new Map(helpers.map((h) => [h.id, h])), [helpers]);
  const visitMap = useMemo(() => new Map(visits.map((v) => [v.id, v])), [visits]);

  const [selectedHelperId, setSelectedHelperId] = useState<string>('');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  const sourceHelperId = target?.kind === 'assigned' ? target.helperId : undefined;
  const visit = target ? visitMap.get(target.visitId) : undefined;
  const isTwoPerson = visit ? getVisitRequiredStaff(visit) === 2 : false;

  const otherPartnerEntries = useMemo(() => {
    if (!target || !isTwoPerson) return [];
    const list: Array<{ helperId: string; helperName: string; startMin: number }> = [];
    for (const r of routeResult.routes) {
      if (sourceHelperId && r.helperId === sourceHelperId) continue;
      const st = r.stops.find((s) => s.visitId === target.visitId);
      if (st) {
        list.push({
          helperId: r.helperId,
          helperName: helperMap.get(r.helperId)?.name ?? r.helperId,
          startMin: st.serviceStartMin,
        });
      }
    }
    return list;
  }, [target, isTwoPerson, routeResult.routes, sourceHelperId, helperMap]);

  const otherPartnerIds = useMemo(
    () => new Set(otherPartnerEntries.map((p) => p.helperId)),
    [otherPartnerEntries]
  );

  const partnerFixedStarts = useMemo(() => {
    if (!target || otherPartnerEntries.length === 0) return undefined;
    return new Map<string, number>([[target.visitId, otherPartnerEntries[0].startMin]]);
  }, [target, otherPartnerEntries]);

  useEffect(() => {
    if (!target) return;
    if (target.kind === 'assigned') {
      setSelectedHelperId(target.helperId);
      setSelectedIndex(target.stopIndex);
      return;
    }

    const availableHelpers = helpers.filter((h) => !otherPartnerIds.has(h.id));
    const firstWorking = availableHelpers.find((h) => h.working !== false) ?? availableHelpers[0];
    if (!firstWorking) {
      setSelectedHelperId('');
      setSelectedIndex(0);
      return;
    }

    const targetVisit = visitMap.get(target.visitId);
    const bestInitial =
      (targetVisit
        ? availableHelpers.find(
            (h) => h.working !== false && getVisitCompatibility(targetVisit, h.id) !== 'ng'
          )
        : undefined) ?? firstWorking;

    const existingRoute = routeResult.routes.find((r) => r.helperId === bestInitial.id);
    const existingIds = (existingRoute?.stops.map((s) => s.visitId) ?? []).filter(
      (id) => id !== target.visitId
    );
    const recIdx = findRecommendedInsertIndex(
      bestInitial,
      existingIds,
      target.visitId,
      visitMap,
      helperMap,
      settings,
      partnerFixedStarts
    );
    setSelectedHelperId(bestInitial.id);
    setSelectedIndex(recIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const targetHelperSeq = useMemo(() => {
    if (!target || !selectedHelperId) return [];
    const r = routeResult.routes.find((rt) => rt.helperId === selectedHelperId);
    return (r?.stops.map((s) => s.visitId) ?? []).filter((id) => id !== target.visitId);
  }, [routeResult.routes, selectedHelperId, target]);

  const maxIndex = targetHelperSeq.length;
  const clampedIndex = Math.max(0, Math.min(selectedIndex, maxIndex));

  const preview = useMemo(() => {
    if (!target || !selectedHelperId || !visit) return null;
    return previewStopPlacement(
      routeResult,
      target.visitId,
      selectedHelperId,
      clampedIndex,
      helpers,
      visits,
      settings,
      sourceHelperId
    );
  }, [
    target,
    selectedHelperId,
    clampedIndex,
    routeResult,
    helpers,
    visits,
    settings,
    visit,
    sourceHelperId,
  ]);

  const helperBadges = useMemo(() => {
    const map = new Map<string, { hasError: boolean; hasWarn: boolean }>();
    if (!target || !visit) return map;
    for (const h of helpers) {
      if (isTwoPerson && otherPartnerIds.has(h.id)) {
        map.set(h.id, { hasError: false, hasWarn: false });
        continue;
      }
      const r = routeResult.routes.find((rt) => rt.helperId === h.id);
      const existingIds = (r?.stops.map((s) => s.visitId) ?? []).filter(
        (id) => id !== target.visitId
      );
      const idx =
        target.kind === 'assigned' && h.id === target.helperId
          ? target.stopIndex
          : findRecommendedInsertIndex(
              h,
              existingIds,
              target.visitId,
              visitMap,
              helperMap,
              settings,
              partnerFixedStarts
            );
      const sim = previewStopPlacement(
        routeResult,
        target.visitId,
        h.id,
        idx,
        helpers,
        visits,
        settings,
        sourceHelperId
      );
      if (sim) {
        map.set(h.id, {
          hasError: sim.warnings.some((w) => w.severity === 'error'),
          hasWarn: sim.warnings.some((w) => w.severity === 'warn'),
        });
      }
    }
    return map;
  }, [
    target,
    visit,
    helpers,
    routeResult,
    visitMap,
    helperMap,
    settings,
    isTwoPerson,
    otherPartnerIds,
    partnerFixedStarts,
    sourceHelperId,
  ]);

  if (!target || !visit) return null;

  const isAssigned = target.kind === 'assigned';
  const currentUnassignedInfo =
    target.kind === 'unassigned'
      ? routeResult.unassigned.find((u) => u.visitId === target.visitId)
      : undefined;
  const currentStop =
    target.kind === 'assigned'
      ? routeResult.routes
          .find((r) => r.helperId === target.helperId)
          ?.stops.find((s) => s.visitId === target.visitId)
      : undefined;

  const hasErrorWarnings =
    (preview?.warnings.some((w) => w.severity === 'error') ?? false) ||
    (preview?.impactedVisitLabels.length ?? 0) > 0;
  const hasAnyWarning =
    hasErrorWarnings || (preview?.warnings.some((w) => w.severity === 'warn') ?? false);

  const isUnchanged =
    target.kind === 'assigned' &&
    selectedHelperId === target.helperId &&
    clampedIndex === target.stopIndex;

  const partnerBlocked = Boolean(preview?.partnerAlreadyAssigned);
  const prefGender = getVisitPreferredGender(visit);
  const reqSkills = getVisitRequiredSkills(visit);

  const handleSelectHelper = (helperId: string) => {
    if (isTwoPerson && otherPartnerIds.has(helperId)) return;
    setSelectedHelperId(helperId);
    const h = helperMap.get(helperId);
    if (!h) return;
    if (target.kind === 'assigned' && helperId === target.helperId) {
      setSelectedIndex(target.stopIndex);
      return;
    }
    const r = routeResult.routes.find((rt) => rt.helperId === helperId);
    const existingIds = (r?.stops.map((s) => s.visitId) ?? []).filter(
      (id) => id !== target.visitId
    );
    const recIdx = findRecommendedInsertIndex(
      h,
      existingIds,
      target.visitId,
      visitMap,
      helperMap,
      settings,
      partnerFixedStarts
    );
    setSelectedIndex(recIdx);
  };

  const handleApply = () => {
    if (!selectedHelperId || partnerBlocked) return;
    if (target.kind === 'assigned') {
      onMoveStop(target.visitId, selectedHelperId, clampedIndex, target.helperId);
    } else {
      onAssignVisit(target.visitId, selectedHelperId, clampedIndex);
    }
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-adjust-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel manual-adjust-panel">
        <div className="modal-head">
          <h2 id="manual-adjust-title" className="modal-title">
            <IconSliders size={18} />
            <span>
              {isAssigned ? '訪問予定の手動調整' : '未割当・不足分の手動割り当て'}
            </span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Target Visit Info */}
          <div className="adjust-visit-summary">
            <div className="adjust-visit-head">
              <strong>{visit.clientLabel}</strong>
              <span className="badge badge-neutral compact-badge tabular">
                {visit.durationMin}分
              </span>
              {isTwoPerson && (
                <span className="badge badge-two-person compact-badge">2人介助</span>
              )}
              {prefGender !== 'any' && (
                <span className="badge badge-info compact-badge">
                  {GENDER_PREF_LABELS[prefGender]}
                </span>
              )}
              {reqSkills.map((sk) => (
                <span key={sk} className="badge badge-primary compact-badge">
                  {sk}
                </span>
              ))}
            </div>
            <div className="adjust-visit-meta tabular">
              希望時間：{visit.windowStart}〜{visit.windowEnd}
            </div>
            {otherPartnerEntries.length > 0 && (
              <div className="adjust-visit-meta tabular" style={{ color: 'var(--info-fg)' }}>
                ペア相手：{otherPartnerEntries.map((p) => `${p.helperName}（${formatMinToTime(p.startMin)}〜）`).join('・')}
              </div>
            )}
            {visit.memo && <div className="adjust-visit-memo">メモ：{visit.memo}</div>}
            <div className="adjust-quick-links">
              <button
                type="button"
                className="btn btn-secondary btn-sm compact-action-btn"
                onClick={() => {
                  onClose();
                  onJumpToMap(visit.id);
                }}
              >
                <IconPin size={13} />
                <span>地図で見る</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm compact-action-btn"
                onClick={() => {
                  onClose();
                  onEditVisit(visit.id);
                }}
              >
                <IconEdit size={13} />
                <span>訪問先を編集</span>
              </button>
            </div>
          </div>

          {/* Original unassigned reasons */}
          {!isAssigned && currentUnassignedInfo && currentUnassignedInfo.reasons.length > 0 && (
            <div className="notice-banner notice-banner-warn" style={{ margin: 0, flexDirection: 'column', gap: '4px' }}>
              <strong>未割当・不足の理由</strong>
              <ul className="unassigned-reasons" style={{ margin: 0 }}>
                {currentUnassignedInfo.reasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Current warnings when editing assigned stop */}
          {isAssigned && currentStop?.manualWarnings && currentStop.manualWarnings.length > 0 && (
            <div className="notice-banner notice-banner-danger" style={{ margin: 0, flexDirection: 'column', gap: '4px' }}>
              <strong>現在の警告</strong>
              <ul className="unassigned-reasons" style={{ margin: 0 }}>
                {currentStop.manualWarnings.map((w, idx) => (
                  <li key={idx}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Helper selector */}
          <div className="adjust-field-group">
            <span className="form-label">
              {isTwoPerson && otherPartnerEntries.length > 0
                ? 'ペアのもう1名（異なるヘルパー）を選択'
                : '担当ヘルパー'}
            </span>
            {helpers.length === 0 ? (
              <p className="form-hint" style={{ margin: 0 }}>
                ヘルパーが登録されていません。
              </p>
            ) : (
              <div className="adjust-helper-list" role="radiogroup" aria-label="担当ヘルパー選択">
                {helpers.map((h) => {
                  const compat = getVisitCompatibility(visit, h.id);
                  const compatMeta = COMPATIBILITY_META[compat];
                  const isPartner = isTwoPerson && otherPartnerIds.has(h.id);
                  const isActive = selectedHelperId === h.id && !isPartner;
                  const status = helperBadges.get(h.id);
                  const isOff = h.working === false;

                  return (
                    <button
                      key={h.id}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      disabled={isPartner}
                      className={`adjust-helper-option${isActive ? ' active' : ''}${
                        isPartner ? ' adjust-helper-disabled' : ''
                      }`}
                      onClick={() => handleSelectHelper(h.id)}
                    >
                      <div className="adjust-helper-opt-left">
                        <span className="color-dot" style={{ background: h.color }} />
                        <span className="adjust-helper-opt-name">{h.name}</span>
                        <span className="badge badge-neutral compact-badge">
                          {TRAVEL_MODE_LABELS[h.travelMode]}
                        </span>
                        {isOff && <span className="badge badge-neutral compact-badge">休み</span>}
                      </div>
                      <div className="adjust-helper-opt-right">
                        {isPartner ? (
                          <span className="badge badge-info compact-badge">ペア配置済</span>
                        ) : (
                          <>
                            <span
                              className={`badge compact-badge ${
                                compat === 'preferred'
                                  ? 'badge-safe'
                                  : compat === 'avoid'
                                  ? 'badge-warn'
                                  : compat === 'ng'
                                  ? 'badge-danger'
                                  : 'badge-neutral'
                              }`}
                            >
                              {compatMeta.shortLabel}
                            </span>
                            {status?.hasError ? (
                              <span className="badge badge-danger compact-badge">警告あり</span>
                            ) : status?.hasWarn ? (
                              <span className="badge badge-warn compact-badge">注意</span>
                            ) : (
                              <span className="badge badge-safe compact-badge">割当OK</span>
                            )}
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Visit Order Controls */}
          {selectedHelperId && !partnerBlocked && (
            <div className="adjust-field-group">
              <div className="adjust-order-head">
                <label htmlFor="adjust-position-select" className="form-label">
                  訪問順（{clampedIndex + 1}番目 / 全{maxIndex + 1}件）
                </label>
                <div className="adjust-order-btns">
                  <button
                    id="btn-adjust-move-up"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={clampedIndex <= 0}
                    onClick={() => setSelectedIndex((prev) => Math.max(0, prev - 1))}
                  >
                    <IconArrowUp size={14} />
                    <span>1つ前へ</span>
                  </button>
                  <button
                    id="btn-adjust-move-down"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={clampedIndex >= maxIndex}
                    onClick={() => setSelectedIndex((prev) => Math.min(maxIndex, prev + 1))}
                  >
                    <IconArrowDown size={14} />
                    <span>1つ後ろへ</span>
                  </button>
                </div>
              </div>
              <select
                id="adjust-position-select"
                className="select"
                value={clampedIndex}
                onChange={(e) => setSelectedIndex(Number(e.target.value))}
              >
                {Array.from({ length: maxIndex + 1 }, (_, idx) => {
                  const beforeName =
                    idx > 0 ? visitMap.get(targetHelperSeq[idx - 1])?.clientLabel : null;
                  const afterName =
                    idx < maxIndex ? visitMap.get(targetHelperSeq[idx])?.clientLabel : null;
                  const posLabel =
                    maxIndex === 0
                      ? '1番目（この日の最初）'
                      : idx === 0
                      ? `1番目（先頭 / 「${afterName}」の前）`
                      : idx === maxIndex
                      ? `${idx + 1}番目（最後 / 「${beforeName}」の後）`
                      : `${idx + 1}番目（「${beforeName}」と「${afterName}」の間）`;
                  return (
                    <option key={idx} value={idx}>
                      {posLabel}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Live placement preview */}
          {preview && (
            <div
              className={`adjust-preview-box${
                hasErrorWarnings
                  ? ' adjust-preview-error'
                  : hasAnyWarning
                  ? ' adjust-preview-warn'
                  : ' adjust-preview-safe'
              }`}
              role="status"
            >
              <div className="adjust-preview-title">
                {hasErrorWarnings ? (
                  <>
                    <IconAlert size={15} />
                    <span>変更後の確認（警告あり・このまま維持も可能）</span>
                  </>
                ) : hasAnyWarning ? (
                  <>
                    <IconAlert size={15} />
                    <span>変更後の確認（注意あり）</span>
                  </>
                ) : (
                  <>
                    <IconCheck size={15} />
                    <span>変更後の確認（問題なし）</span>
                  </>
                )}
              </div>

              <div className="adjust-preview-time tabular">
                <span>
                  予定時刻：{formatMinToTime(preview.stop.serviceStartMin)}〜
                  {formatMinToTime(preview.stop.serviceEndMin)}
                </span>
                <span>移動目安：約{preview.stop.travelFromPrevMin}分</span>
                <span>担当の移動計：約{preview.routeTravelMin}分</span>
              </div>

              {preview.warnings.length > 0 && (
                <div className="adjust-warning-badges">
                  {preview.warnings.map((w, idx) => (
                    <span
                      key={idx}
                      className={`badge compact-badge ${
                        w.severity === 'error' ? 'badge-danger' : 'badge-warn'
                      }`}
                    >
                      {STOP_WARNING_BADGE_LABELS[w.kind]}
                    </span>
                  ))}
                </div>
              )}

              {preview.warnings.length > 0 && (
                <ul className="unassigned-reasons" style={{ margin: 0 }}>
                  {preview.warnings.map((w, idx) => (
                    <li key={idx}>{w.message}</li>
                  ))}
                </ul>
              )}

              {preview.impactedVisitLabels.length > 0 && (
                <div className="adjust-impact-note">
                  ※この変更により、同じ担当の後続予定（{preview.impactedVisitLabels.join('・')}）にも警告が発生します。
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-foot adjust-modal-foot">
          {isAssigned && (
            <button
              id="btn-adjust-unassign"
              type="button"
              className="btn btn-danger-outline"
              onClick={() => {
                onUnassignStop(target.visitId, target.helperId);
                onClose();
              }}
            >
              {isTwoPerson ? 'この担当のみ外す' : '未割当へ戻す'}
            </button>
          )}
          <div className="adjust-modal-foot-right">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              キャンセル
            </button>
            <button
              id="btn-adjust-apply"
              type="button"
              className={hasErrorWarnings ? 'btn btn-danger' : 'btn btn-primary'}
              disabled={!selectedHelperId || isUnchanged || partnerBlocked}
              onClick={handleApply}
            >
              {isAssigned
                ? hasAnyWarning
                  ? '警告を確認して反映'
                  : 'この内容で反映'
                : hasAnyWarning
                ? '警告を確認して割り当てる'
                : 'この内容で割り当てる'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
