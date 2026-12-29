import { useMemo, useState } from 'react';
import type { Helper, RoutePlanResult } from '../types/domain';
import { formatDuration } from '../lib/time';
import { computeWorkloadSummary } from '../lib/workload';
import { IconAlert, IconBarChart, IconChevronDown, IconChevronUp } from './Icons';

interface WorkloadBalancePanelProps {
  helpers: Helper[];
  routeResult: RoutePlanResult;
}

export function WorkloadBalancePanel({ helpers, routeResult }: WorkloadBalancePanelProps) {
  const [expanded, setExpanded] = useState(true);

  const summary = useMemo(
    () => computeWorkloadSummary(helpers, routeResult),
    [helpers, routeResult]
  );

  if (helpers.length === 0) return null;

  return (
    <section className="balance-panel" aria-label="稼働バランス">
      <button
        id="btn-toggle-balance-panel"
        type="button"
        className="balance-panel-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div className="balance-head-left">
          <IconBarChart size={15} />
          <strong className="balance-title">稼働バランス</strong>
          <span
            className={`badge compact-badge ${
              summary.hasImbalance ? 'badge-warn' : 'badge-safe'
            }`}
          >
            {summary.hasImbalance ? '偏りあり' : 'バランス良好'}
          </span>
        </div>
        <span className="balance-head-right">
          {summary.workingCount > 0 && (
            <span className="form-hint tabular">平均稼働 {summary.avgUtilizationPct}%</span>
          )}
          {expanded ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}
        </span>
      </button>

      {expanded && (
        <div className="balance-panel-body">
          {summary.hasImbalance && summary.imbalanceMessages.length > 0 && (
            <div className="balance-imbalance-note" role="status">
              <IconAlert size={14} />
              <ul>
                {summary.imbalanceMessages.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="balance-legend">
            <span className="balance-legend-item">
              <span className="balance-legend-swatch balance-swatch-care" />
              <span>ケア</span>
            </span>
            <span className="balance-legend-item">
              <span className="balance-legend-swatch balance-swatch-travel" />
              <span>移動</span>
            </span>
            <span className="balance-legend-item">
              <span className="balance-legend-swatch balance-swatch-free" />
              <span>空き</span>
            </span>
          </div>

          <div className="balance-rows">
            {summary.items.map((item) => {
              const hasWarn = item.flags.some(
                (f) => f.kind === 'over-capacity' || f.kind === 'high-load' || f.kind === 'high-travel'
              );
              const isOver = item.flags.some((f) => f.kind === 'over-capacity');

              return (
                <div
                  key={item.helperId}
                  className={`balance-row${
                    isOver ? ' balance-row-danger' : hasWarn ? ' balance-row-warn' : ''
                  }${!item.working ? ' balance-row-off' : ''}`}
                >
                  <div className="balance-row-top">
                    <div className="balance-name-group">
                      <span className="color-dot" style={{ background: item.color }} />
                      <span className="balance-helper-name">{item.helperName}</span>
                      {!item.working && (
                        <span className="badge badge-neutral compact-badge">休み</span>
                      )}
                      {item.flags.map((flag) => (
                        <span
                          key={flag.kind}
                          className={`badge compact-badge ${
                            flag.tone === 'danger'
                              ? 'badge-danger'
                              : flag.tone === 'warn'
                              ? 'badge-warn'
                              : 'badge-primary'
                          }`}
                        >
                          {flag.label}
                        </span>
                      ))}
                    </div>
                    {item.working && (
                      <span className="balance-util tabular">
                        稼働率 <strong>{item.utilizationPct}%</strong>
                      </span>
                    )}
                  </div>

                  {item.working ? (
                    <>
                      <div
                        className="balance-bar-track"
                        role="img"
                        aria-label={`${item.helperName} ケア${item.careMin}分 移動${item.travelMin}分 空き${item.freeMin}分`}
                      >
                        {item.careBarPct > 0 && (
                          <div
                            className="balance-bar-care"
                            style={{
                              width: `${item.careBarPct}%`,
                              background: item.color,
                            }}
                          />
                        )}
                        {item.travelBarPct > 0 && (
                          <div
                            className="balance-bar-travel"
                            style={{ width: `${item.travelBarPct}%` }}
                          />
                        )}
                      </div>

                      <div className="balance-metrics tabular">
                        <span>{item.visitCount}件</span>
                        <span>ケア {formatDuration(item.careMin)}</span>
                        <span>
                          移動 {formatDuration(item.travelMin)}
                          {item.activeMin > 0 ? `（${item.travelRatioPct}%）` : ''}
                        </span>
                        <span>空き {formatDuration(item.freeMin)}</span>
                      </div>
                    </>
                  ) : (
                    <div className="balance-metrics">この日は非稼働（お休み）です</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
