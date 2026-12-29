import { useEffect, useMemo, useState } from 'react';
import {
  COMPATIBILITY_META,
  type Helper,
  type RoutePlanResult,
  type TravelSettings,
  type Visit,
} from '../types/domain';
import { formatJapaneseDate } from '../lib/date';
import {
  planAbsenceReassignment,
  type AbsenceReassignmentPlan,
} from '../lib/reassignment';
import { formatMinToTime } from '../lib/time';
import { IconAlert, IconCheck, IconClose, IconUserX } from './Icons';

interface AbsenceReassignModalProps {
  open: boolean;
  initialHelperId: string | null;
  selectedDate: string;
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult;
  settings: TravelSettings;
  onApprove: (plan: AbsenceReassignmentPlan) => void;
  onClose: () => void;
}

export function AbsenceReassignModal({
  open,
  initialHelperId,
  selectedDate,
  helpers,
  visits,
  routeResult,
  settings,
  onApprove,
  onClose,
}: AbsenceReassignModalProps) {
  const workingHelpers = useMemo(
    () => helpers.filter((h) => h.working !== false),
    [helpers]
  );

  const [selectedHelperId, setSelectedHelperId] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    if (
      initialHelperId &&
      workingHelpers.some((h) => h.id === initialHelperId)
    ) {
      setSelectedHelperId(initialHelperId);
    } else {
      setSelectedHelperId(workingHelpers[0]?.id ?? '');
    }
  }, [open, initialHelperId, workingHelpers]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const plan = useMemo(() => {
    if (!open || !selectedHelperId) return null;
    return planAbsenceReassignment(
      selectedHelperId,
      helpers,
      visits,
      routeResult,
      settings
    );
  }, [open, selectedHelperId, helpers, visits, routeResult, settings]);

  if (!open) return null;

  const dateLabel = formatJapaneseDate(selectedDate);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="absence-reassign-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel modal-panel-wide">
        <div className="modal-head">
          <h2 id="absence-reassign-title" className="modal-title" style={{ color: 'var(--danger-fg)' }}>
            <IconUserX size={18} />
            <span>急な欠勤の自動再振り分け（確認プレビュー）</span>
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
          {workingHelpers.length === 0 ? (
            <div className="notice-banner notice-banner-warn" style={{ margin: 0 }}>
              現在、出勤設定のヘルパーがいません。
            </div>
          ) : (
            <>
              <div className="form-field">
                <label htmlFor="absence-helper-select" className="form-label">
                  欠勤するヘルパー（{dateLabel}）
                </label>
                <select
                  id="absence-helper-select"
                  className="select"
                  value={selectedHelperId}
                  onChange={(e) => setSelectedHelperId(e.target.value)}
                >
                  {workingHelpers.map((h) => {
                    const cnt =
                      routeResult.routes.find((r) => r.helperId === h.id)?.stops.length ?? 0;
                    return (
                      <option key={h.id} value={h.id}>
                        {h.name}（担当 {cnt}件）
                      </option>
                    );
                  })}
                </select>
              </div>

              {plan && (
                <>
                  <div className="notice-banner notice-banner-warn" style={{ margin: 0 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '6px' }}>
                      <IconAlert size={15} />
                      <span>
                        <strong>「{plan.absentHelperName}」を {dateLabel} は「休み」に変更</strong>
                        し、担当していた <strong>{plan.affectedCount}件</strong>（2人介助は欠けた1名分のみ）を他の出勤ヘルパーへ自動で振り直します。他の人の既存予定は極力動かしません。承認後に「1手戻す」で元の状態に戻せます。
                      </span>
                    </span>
                  </div>

                  {plan.affectedCount === 0 ? (
                    <div className="notice-banner notice-banner-info" style={{ margin: 0 }}>
                      「{plan.absentHelperName}」に割り当てられている訪問予定はありません。「休み」への変更のみ行えます。
                    </div>
                  ) : (
                    <>
                      {/* Reassigned changes */}
                      <section className="absence-preview-section">
                        <h3 className="absence-preview-heading">
                          <IconCheck size={15} />
                          <span>変更内容プレビュー（代替割当 {plan.reassigned.length}件）</span>
                        </h3>
                        {plan.reassigned.length === 0 ? (
                          <p className="form-hint" style={{ margin: 0 }}>
                            条件を満たして自動振り分けできる案件はありませんでした。
                          </p>
                        ) : (
                          <div className="absence-change-list">
                            {plan.reassigned.map((ch) => (
                              <div key={ch.visitId} className="absence-change-card">
                                <div className="absence-change-top">
                                  <strong>{ch.clientLabel}</strong>
                                  {ch.isTwoPerson && (
                                    <span className="badge badge-info compact-badge">
                                      2人介助
                                      {ch.partnerHelperName
                                        ? `（ペア：${ch.partnerHelperName}）`
                                        : ''}
                                    </span>
                                  )}
                                  {ch.compatibility === 'preferred' && (
                                    <span className="badge badge-safe compact-badge">◎ 優先</span>
                                  )}
                                  {ch.compatibility === 'avoid' && (
                                    <span className="badge badge-warn compact-badge">△ 回避</span>
                                  )}
                                </div>
                                <div className="absence-change-arrow tabular">
                                  <span className="absence-from">
                                    旧：{ch.fromHelperName}（{formatMinToTime(ch.fromStartMin)}〜
                                    {formatMinToTime(ch.fromEndMin)}）
                                  </span>
                                  <span className="absence-arrow-mark">→</span>
                                  <span className="absence-to">
                                    新：{ch.toHelperName}（{formatMinToTime(ch.toStartMin)}〜
                                    {formatMinToTime(ch.toEndMin)}）
                                  </span>
                                </div>
                                <div className="form-hint tabular">
                                  移動時間の変化：
                                  {ch.travelDeltaMin >= 0
                                    ? `+約${ch.travelDeltaMin}分`
                                    : `約${ch.travelDeltaMin}分`}
                                  （相性：{COMPATIBILITY_META[ch.compatibility].shortLabel}）
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* Unreassigned items */}
                      {plan.unreassigned.length > 0 && (
                        <section className="unassigned-card" aria-label="振り分けできなかった案件">
                          <h3 className="unassigned-title">
                            <IconAlert size={16} />
                            <span>
                              振り分けできない案件（{plan.unreassigned.length}件・未割当／不足）
                            </span>
                          </h3>
                          {plan.unreassigned.map((item) => (
                            <div key={item.visitId} className="unassigned-item">
                              <div className="unassigned-item-head">
                                <strong>{item.clientLabel}</strong>
                                {item.isTwoPerson && (
                                  <span className="badge badge-danger compact-badge">
                                    2人介助：あと{item.shortfallCount ?? 1}名不足
                                  </span>
                                )}
                              </div>
                              <ul className="unassigned-reasons">
                                {item.reasons.map((r, idx) => (
                                  <li key={idx}>{r}</li>
                                ))}
                              </ul>
                              <span className="unassigned-suggestion">
                                対処のヒント：{item.suggestion}
                              </span>
                            </div>
                          ))}
                        </section>
                      )}
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            キャンセル
          </button>
          <button
            id="btn-absence-approve"
            type="button"
            className="btn btn-danger"
            disabled={!plan}
            onClick={() => {
              if (plan) onApprove(plan);
            }}
          >
            <IconUserX size={16} />
            <span>この内容で休みに変更して反映</span>
          </button>
        </div>
      </div>
    </div>
  );
}
