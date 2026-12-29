import type {
  AppState,
  BaseLocationMaster,
  ClientMaster,
  DailyHelperShift,
  DailyPlan,
  DailyVisit,
  Helper,
  HelperMaster,
  TimeSlot,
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

function getEffectiveSlots(
  helper: HelperMaster,
  shift?: DailyHelperShift
): TimeSlot[] {
  if (shift && Array.isArray(shift.timeSlots) && shift.timeSlots.length > 0) {
    return shift.timeSlots;
  }
  if (shift && shift.availableStart && shift.availableEnd) {
    return [{ start: shift.availableStart, end: shift.availableEnd }];
  }
  if (Array.isArray(helper.defaultTimeSlots) && helper.defaultTimeSlots.length > 0) {
    return helper.defaultTimeSlots;
  }
  return [{ start: helper.defaultAvailableStart, end: helper.defaultAvailableEnd }];
}

/**
 * Resolves shared helper masters against a specific date's shift overrides and reusable base list.
 */
export function resolveDayHelpers(
  helpers: HelperMaster[],
  dayPlan?: DailyPlan,
  bases: BaseLocationMaster[] = []
): Helper[] {
  const baseMap = new Map<string, BaseLocationMaster>(bases.map((b) => [b.id, b]));

  return helpers.map((h) => {
    const shift = dayPlan?.helperShifts[h.id];
    const timeSlots = getEffectiveSlots(h, shift).map((s) => ({ ...s }));
    const preset = h.basePresetId ? baseMap.get(h.basePresetId) : undefined;

    return {
      id: h.id,
      name: h.name,
      availableStart: timeSlots[0]?.start ?? h.defaultAvailableStart,
      availableEnd: timeSlots[timeSlots.length - 1]?.end ?? h.defaultAvailableEnd,
      timeSlots,
      travelMode: h.travelMode,
      basePresetId: preset ? preset.id : null,
      baseLocation: preset ? preset.location : h.baseLocation,
      baseLabel: preset ? preset.name : h.baseLabel,
      color: h.color,
      working: shift ? shift.working : true,
      gender: h.gender === 'female' || h.gender === 'male' ? h.gender : 'unspecified',
      skills: Array.isArray(h.skills) ? [...h.skills] : [],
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
      preferredGender:
        client.preferredGender === 'female' || client.preferredGender === 'male'
          ? client.preferredGender
          : 'any',
      requiredSkills: Array.isArray(client.requiredSkills) ? [...client.requiredSkills] : [],
      requiredStaff: dv.requiredStaff === 2 ? 2 : client.requiredStaff === 2 ? 2 : 1,
    });
  }

  return resolved;
}

/**
 * Copies visits (and optionally multi-slot helper shifts) from sourceDate into targetDate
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

  const cloneShiftMap = (shifts: Record<string, DailyHelperShift>) =>
    Object.fromEntries(
      Object.entries(shifts).map(([hId, shift]) => [
        hId,
        {
          ...shift,
          timeSlots: Array.isArray(shift.timeSlots)
            ? shift.timeSlots.map((s) => ({ ...s }))
            : [{ start: shift.availableStart, end: shift.availableEnd }],
        },
      ])
    );

  const copiedShifts = includeShifts
    ? cloneShiftMap(sourceDay.helperShifts)
    : cloneShiftMap(existingTarget.helperShifts);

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
