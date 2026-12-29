import type {
  AppState,
  ClientMaster,
  DailyHelperShift,
  DailyPlan,
  DailyVisit,
  Helper,
  HelperMaster,
  Visit,
} from '../types/domain';

export function getOrCreateDayPlan(days: Record<string, DailyPlan>, date: string): DailyPlan {
  return (
    days[date] ?? {
      date,
      helperShifts: {},
      visits: [],
      routeResult: null,
    }
  );
}

/**
 * Resolves shared helper masters against a specific date's shift overrides.
 */
export function resolveDayHelpers(
  helpers: HelperMaster[],
  dayPlan?: DailyPlan
): Helper[] {
  return helpers.map((h) => {
    const shift = dayPlan?.helperShifts[h.id];
    return {
      id: h.id,
      name: h.name,
      availableStart: shift ? shift.availableStart : h.defaultAvailableStart,
      availableEnd: shift ? shift.availableEnd : h.defaultAvailableEnd,
      travelMode: h.travelMode,
      baseLocation: h.baseLocation,
      baseLabel: h.baseLabel,
      color: h.color,
      working: shift ? shift.working : true,
    };
  });
}

/**
 * Resolves a date's visit schedule against shared client masters.
 */
export function resolveDayVisits(
  clients: ClientMaster[],
  dayPlan?: DailyPlan
): Visit[] {
  if (!dayPlan) return [];
  const clientMap = new Map<string, ClientMaster>(clients.map((c) => [c.id, c]));

  const resolved: Visit[] = [];
  for (const dv of dayPlan.visits) {
    const client = clientMap.get(dv.clientId);
    if (!client) continue;

    const ngHelperIds = Object.entries(client.compatibility || {})
      .filter(([, level]) => level === 'ng')
      .map(([helperId]) => helperId);

    const combinedMemo =
      dv.dayMemo && dv.dayMemo.trim()
        ? client.memo
          ? `${client.memo} / ${dv.dayMemo.trim()}`
          : dv.dayMemo.trim()
        : client.memo;

    resolved.push({
      id: dv.id,
      clientId: client.id,
      clientLabel: client.clientLabel,
      memo: combinedMemo,
      location: client.location,
      windowStart: dv.windowStart,
      windowEnd: dv.windowEnd,
      durationMin: dv.durationMin,
      requiredHelperId: client.requiredHelperId,
      ngHelperIds,
      compatibility: { ...client.compatibility },
    });
  }

  return resolved;
}

/**
 * Copies visits (and optionally helper shifts) from sourceDate into targetDate
 * without mutating sourceDate. Clears targetDate's routeResult so it gets recalculated.
 */
export function copyDayPlan(
  state: AppState,
  sourceDate: string,
  targetDate: string,
  includeShifts: boolean
): AppState {
  if (sourceDate === targetDate) return state;
  const sourceDay = state.days[sourceDate];
  if (!sourceDay) return state;

  const existingTarget = getOrCreateDayPlan(state.days, targetDate);
  const stamp = Date.now();

  const copiedVisits: DailyVisit[] = sourceDay.visits.map((dv, idx) => ({
    ...dv,
    id: `visit_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
  }));

  const copiedShifts: Record<string, DailyHelperShift> = includeShifts
    ? Object.fromEntries(
        Object.entries(sourceDay.helperShifts).map(([hId, shift]) => [hId, { ...shift }])
      )
    : Object.fromEntries(
        Object.entries(existingTarget.helperShifts).map(([hId, shift]) => [hId, { ...shift }])
      );

  return {
    ...state,
    days: {
      ...state.days,
      [targetDate]: {
        date: targetDate,
        helperShifts: copiedShifts,
        visits: copiedVisits,
        routeResult: null,
      },
    },
  };
}
