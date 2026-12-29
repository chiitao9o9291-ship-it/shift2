import { getHelperTimeSlots, type Helper, type RoutePlanResult } from '../types/domain';
import { formatDuration, parseTimeToMin, validateTimeSlots } from './time';

export interface HelperWorkloadFlag {
  kind: 'over-capacity' | 'high-load' | 'high-travel' | 'has-room';
  tone: 'danger' | 'warn' | 'info';
  label: string;
}

export interface HelperWorkload {
  helperId: string;
  helperName: string;
  color: string;
  working: boolean;
  shiftTotalMin: number;
  visitCount: number;
  twoPersonCount?: number;
  careMin: number;
  travelMin: number;
  waitMin: number;
  activeMin: number;
  freeMin: number;
  utilizationPct: number;
  travelRatioPct: number;
  careBarPct: number;
  travelBarPct: number;
  flags: HelperWorkloadFlag[];
}

export interface WorkloadSummary {
  items: HelperWorkload[];
  workingCount: number;
  avgCareMin: number;
  avgTravelMin: number;
  avgUtilizationPct: number;
  hasImbalance: boolean;
  imbalanceMessages: string[];
}

function getHelperShiftTotalMin(helper: Helper): number {
  if (helper.working === false) return 0;
  const check = validateTimeSlots(getHelperTimeSlots(helper));
  if (!check.valid) return 0;
  let total = 0;
  for (const s of check.sorted) {
    const sm = parseTimeToMin(s.start);
    const em = parseTimeToMin(s.end);
    if (sm !== null && em !== null && em > sm) {
      total += em - sm;
    }
  }
  return total;
}

/**
 * Computes per-helper workload metrics and detects noticeable imbalances across working helpers.
 */
export function computeWorkloadSummary(
  helpers: Helper[],
  routeResult: RoutePlanResult
): WorkloadSummary {
  const routeMap = new Map(routeResult.routes.map((r) => [r.helperId, r]));

  const items: HelperWorkload[] = helpers.map((helper) => {
    const route = routeMap.get(helper.id);
    const working = helper.working !== false;
    const shiftTotalMin = getHelperShiftTotalMin(helper);
    const visitCount = route?.stops.length ?? 0;
    const twoPersonCount = route?.stops.filter((s) => s.requiredStaff === 2).length ?? 0;
    const careMin = route?.totalCareMin ?? 0;
    const travelMin = route?.totalTravelMin ?? 0;
    const waitMin = route?.totalWaitMin ?? 0;
    const activeMin = careMin + travelMin;
    const freeMin = Math.max(0, shiftTotalMin - activeMin);

    const utilizationPct =
      shiftTotalMin > 0 ? Math.round((activeMin / shiftTotalMin) * 100) : 0;
    const travelRatioPct =
      activeMin > 0 ? Math.round((travelMin / activeMin) * 100) : 0;

    let careBarPct = 0;
    let travelBarPct = 0;
    if (shiftTotalMin > 0) {
      careBarPct = Math.min(100, Math.round((careMin / shiftTotalMin) * 1000) / 10);
      travelBarPct = Math.min(
        Math.max(0, 100 - careBarPct),
        Math.round((travelMin / shiftTotalMin) * 1000) / 10
      );
    }

    return {
      helperId: helper.id,
      helperName: helper.name,
      color: helper.color,
      working,
      shiftTotalMin,
      visitCount,
      twoPersonCount,
      careMin,
      travelMin,
      waitMin,
      activeMin,
      freeMin,
      utilizationPct,
      travelRatioPct,
      careBarPct,
      travelBarPct,
      flags: [],
    };
  });

  const workingItems = items.filter((i) => i.working);
  const workingCount = workingItems.length;

  const avgCareMin =
    workingCount > 0
      ? Math.round(workingItems.reduce((s, i) => s + i.careMin, 0) / workingCount)
      : 0;
  const avgTravelMin =
    workingCount > 0
      ? Math.round(workingItems.reduce((s, i) => s + i.travelMin, 0) / workingCount)
      : 0;
  const avgUtilizationPct =
    workingCount > 0
      ? Math.round(workingItems.reduce((s, i) => s + i.utilizationPct, 0) / workingCount)
      : 0;

  const minUtil = workingCount > 0 ? Math.min(...workingItems.map((i) => i.utilizationPct)) : 0;
  const maxUtil = workingCount > 0 ? Math.max(...workingItems.map((i) => i.utilizationPct)) : 0;
  const minTravel = workingCount > 0 ? Math.min(...workingItems.map((i) => i.travelMin)) : 0;
  const minVisits = workingCount > 0 ? Math.min(...workingItems.map((i) => i.visitCount)) : 0;
  const maxVisits = workingCount > 0 ? Math.max(...workingItems.map((i) => i.visitCount)) : 0;

  const imbalanceMessages: string[] = [];

  for (const item of workingItems) {
    if (item.shiftTotalMin > 0 && item.activeMin > item.shiftTotalMin) {
      item.flags.push({ kind: 'over-capacity', tone: 'danger', label: '枠超過' });
      imbalanceMessages.push(
        `「${item.helperName}」はケア＋移動が稼働時間を ${formatDuration(
          item.activeMin - item.shiftTotalMin
        )} 超過しています。`
      );
    } else if (
      item.utilizationPct >= 85 ||
      (item.visitCount > 0 && item.shiftTotalMin > 0 && item.freeMin <= 20) ||
      (workingCount >= 2 && item.utilizationPct >= 65 && item.utilizationPct - minUtil >= 30)
    ) {
      item.flags.push({ kind: 'high-load', tone: 'warn', label: '負荷高め' });
      imbalanceMessages.push(
        `「${item.helperName}」は稼働率 ${item.utilizationPct}%（空き ${formatDuration(
          item.freeMin
        )}）と負担が偏り気味です。`
      );
    }

    if (
      (item.travelMin >= 45 && item.travelRatioPct >= 30) ||
      (workingCount >= 2 &&
        item.travelMin >= 25 &&
        item.travelMin >= avgTravelMin * 1.5 &&
        item.travelMin - minTravel >= 20)
    ) {
      item.flags.push({ kind: 'high-travel', tone: 'warn', label: '移動多め' });
      imbalanceMessages.push(
        `「${item.helperName}」の移動時間（約${item.travelMin}分 / 比率${item.travelRatioPct}%）が長めです。`
      );
    }

    if (workingCount >= 2 && maxUtil - item.utilizationPct >= 30 && item.utilizationPct <= 40) {
      item.flags.push({ kind: 'has-room', tone: 'info', label: '余裕あり' });
    }
  }

  const visitSpreadHigh =
    workingCount >= 2 && (maxVisits - minVisits >= 3 || (maxVisits >= 2 && minVisits === 0));
  if (visitSpreadHigh) {
    imbalanceMessages.push(
      `訪問件数に差があります（最多 ${maxVisits}件 / 最少 ${minVisits}件）。`
    );
  }

  const hasImbalance =
    visitSpreadHigh ||
    workingItems.some((item) =>
      item.flags.some(
        (f) => f.kind === 'over-capacity' || f.kind === 'high-load' || f.kind === 'high-travel'
      )
    );

  return {
    items,
    workingCount,
    avgCareMin,
    avgTravelMin,
    avgUtilizationPct,
    hasImbalance,
    imbalanceMessages,
  };
}
