import {
  getHelperTimeSlots,
  getVisitCompatibility,
  type Helper,
  type HelperRoute,
  type RoutePlanResult,
  type RouteStop,
  type StopWarning,
  type StopWarningKind,
  type TravelSettings,
  type UnassignedVisit,
  type Visit,
} from '../types/domain';
import { estimateTravel, sanitizeSettings } from './distance';
import { formatMinToTime, parseTimeToMin, validateTimeSlots } from './time';

export const STOP_WARNING_BADGE_LABELS: Record<StopWarningKind, string> = {
  'time-overlap': '時間重複',
  'insufficient-travel': '移動不足',
  'break-overlap': '休憩かぶり',
  'outside-shift': '時間外',
  'window-overrun': '希望超過',
  'compatibility-ng': '×NG',
  'compatibility-avoid': '△回避',
  'required-helper-mismatch': '必須不一致',
  'helper-off': '休み',
  'missing-pin': 'ピン未設定',
};

interface ParsedSlot {
  startMin: number;
  endMin: number;
}

interface BreakRange {
  startMin: number;
  endMin: number;
}

export interface ManualSequenceEvaluation {
  stops: RouteStop[];
  totalTravelMin: number;
  totalDistanceKm: number;
  totalCareMin: number;
  totalWaitMin: number;
  preferredCount: number;
  avoidCount: number;
  warningStopCount: number;
  errorStopCount: number;
}

function getParsedSlots(helper: Helper): { valid: boolean; slots: ParsedSlot[]; rawError?: string } {
  const rawSlots = getHelperTimeSlots(helper);
  const check = validateTimeSlots(rawSlots);
  if (check.valid) {
    return {
      valid: true,
      slots: check.sorted.map((s) => ({
        startMin: parseTimeToMin(s.start)!,
        endMin: parseTimeToMin(s.end)!,
      })),
    };
  }

  const fallback: ParsedSlot[] = [];
  for (const s of rawSlots) {
    const sm = parseTimeToMin(s.start);
    const em = parseTimeToMin(s.end);
    if (sm !== null && em !== null && sm < em) {
      fallback.push({ startMin: sm, endMin: em });
    }
  }
  fallback.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  return {
    valid: false,
    slots: fallback,
    rawError: check.errors.join(' '),
  };
}

function buildBreaks(slots: ParsedSlot[]): BreakRange[] {
  const breaks: BreakRange[] = [];
  for (let i = 0; i < slots.length - 1; i++) {
    if (slots[i + 1].startMin > slots[i].endMin) {
      breaks.push({
        startMin: slots[i].endMin,
        endMin: slots[i + 1].startMin,
      });
    }
  }
  return breaks;
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

function formatNowHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function pushUniqueWarning(list: StopWarning[], warning: StopWarning): void {
  if (list.some((w) => w.kind === warning.kind && w.message === warning.message)) return;
  list.push(warning);
}

/**
 * Evaluates a helper's ordered visit sequence for manual fine-tuning.
 * Unlike auto-routing, every visit is kept in place and any constraint violations
 * are attached to the stop as clear red/yellow Japanese warnings.
 */
export function evaluateManualSequence(
  helper: Helper,
  visitIds: string[],
  visitMap: Map<string, Visit>,
  helperMap: Map<string, Helper>,
  settings: TravelSettings
): ManualSequenceEvaluation {
  const safeSettings = sanitizeSettings(settings);
  const slotInfo = getParsedSlots(helper);
  const slots = slotInfo.slots;
  const breaks = buildBreaks(slots);

  const stops: RouteStop[] = [];
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let totalCareMin = 0;
  let totalWaitMin = 0;
  let preferredCount = 0;
  let avoidCount = 0;
  let warningStopCount = 0;
  let errorStopCount = 0;

  let currentSlotIdx = 0;
  let prevVisit: Visit | null = null;
  let prevStop: RouteStop | null = null;

  for (let i = 0; i < visitIds.length; i++) {
    const visit = visitMap.get(visitIds[i]);
    if (!visit) continue;

    const warnings: StopWarning[] = [];
    const compat = getVisitCompatibility(visit, helper.id);

    if (helper.working === false) {
      pushUniqueWarning(warnings, {
        kind: 'helper-off',
        severity: 'error',
        message: `「${helper.name}」はこの日お休み（非稼働）に設定されています。`,
      });
    }

    if (!visit.location) {
      pushUniqueWarning(warnings, {
        kind: 'missing-pin',
        severity: 'warn',
        message: `「${visit.clientLabel}」の地図ピンが未設定のため、移動時間は0分として計算しています。`,
      });
    }

    if (visit.requiredHelperId && visit.requiredHelperId !== helper.id) {
      const reqHelper = helperMap.get(visit.requiredHelperId);
      const reqName = reqHelper ? reqHelper.name : '別のヘルパー';
      pushUniqueWarning(warnings, {
        kind: 'required-helper-mismatch',
        severity: 'error',
        message: `必須ヘルパー「${reqName}」以外が割り当てられています。`,
      });
    }

    if (compat === 'ng') {
      pushUniqueWarning(warnings, {
        kind: 'compatibility-ng',
        severity: 'error',
        message: `相性「× NG」に設定されている組み合わせです。`,
      });
    } else if (compat === 'avoid') {
      pushUniqueWarning(warnings, {
        kind: 'compatibility-avoid',
        severity: 'warn',
        message: `相性「△ できれば避ける」に設定されています。`,
      });
    }

    if (!slotInfo.valid) {
      pushUniqueWarning(warnings, {
        kind: 'outside-shift',
        severity: 'error',
        message: `稼働時間帯の設定に不備があります（${slotInfo.rawError || '要確認'}）。`,
      });
    }

    const parsedStart = parseTimeToMin(visit.windowStart);
    const parsedEnd = parseTimeToMin(visit.windowEnd);
    const rawDuration = Number.isFinite(visit.durationMin) ? Math.round(visit.durationMin) : 30;
    const durationMin = Math.max(1, rawDuration);
    const windowInvalid =
      parsedStart === null ||
      parsedEnd === null ||
      parsedStart >= parsedEnd ||
      parsedEnd - parsedStart < durationMin;

    const windowStart = parsedStart ?? 9 * 60;
    const windowEnd = parsedEnd !== null && parsedEnd > windowStart ? parsedEnd : windowStart + durationMin;
    const latestValidStart = windowEnd - durationMin;

    if (windowInvalid) {
      pushUniqueWarning(warnings, {
        kind: 'window-overrun',
        severity: 'warn',
        message: `希望時間（${visit.windowStart}〜${visit.windowEnd}）または所要時間（${visit.durationMin}分）の設定を見直してください。`,
      });
    }

    const lastStop: RouteStop | null = prevStop;
    const lastVisit: Visit | null = prevVisit;
    let placedStop: RouteStop | null = null;
    let placedSlotIdx: number = currentSlotIdx;

    // 1. Try clean placement inside the current shift slot (when continuing)
    if (lastStop && slots.length > 0 && currentSlotIdx < slots.length) {
      const slot = slots[currentSlotIdx];
      let travelMin = 0;
      let distanceKm = 0;
      if (lastVisit?.location && visit.location) {
        const est = estimateTravel(lastVisit.location, visit.location, helper.travelMode, safeSettings);
        travelMin = est.minutes;
        distanceKm = est.distanceKm;
      }
      const departPrevMin: number = lastStop.serviceEndMin;
      const arrivalMin: number = departPrevMin + travelMin;
      const serviceStartMin: number = Math.max(arrivalMin, windowStart);
      const waitMin: number = Math.max(0, serviceStartMin - arrivalMin);
      const serviceEndMin: number = serviceStartMin + durationMin;

      if (
        arrivalMin <= slot.endMin &&
        serviceEndMin <= slot.endMin &&
        serviceEndMin <= windowEnd &&
        serviceStartMin >= slot.startMin
      ) {
        placedStop = {
          visitId: visit.id,
          order: stops.length + 1,
          departPrevMin,
          arrivalMin,
          serviceStartMin,
          serviceEndMin,
          travelFromPrevMin: travelMin,
          distanceFromPrevKm: distanceKm,
          waitMin,
          fromBase: false,
          compatibility: compat,
          compatibilityNote:
            compat === 'avoid' ? '手動調整により「△ できれば避ける」担当で配置中。' : undefined,
          slotIndex: currentSlotIdx,
          afterBreak: false,
        };
      }
    }

    // 2. Try clean placement inside the first available slot (no travel across breaks)
    if (!placedStop && slots.length > 0) {
      const startK: number = lastStop === null ? 0 : currentSlotIdx + 1;
      for (let k: number = startK; k < slots.length; k++) {
        const slot = slots[k];
        let travelMin = 0;
        let distanceKm = 0;
        let fromBase = false;

        if (visit.location && helper.baseLocation) {
          const est = estimateTravel(helper.baseLocation, visit.location, helper.travelMode, safeSettings);
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = true;
        } else if (visit.location && lastVisit?.location) {
          const est = estimateTravel(lastVisit.location, visit.location, helper.travelMode, safeSettings);
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = false;
        }

        const earliestArrival: number = slot.startMin + travelMin;
        const serviceStartMin: number = Math.max(earliestArrival, windowStart);
        const departPrevMin: number = Math.max(slot.startMin, serviceStartMin - travelMin);
        const arrivalMin: number = departPrevMin + travelMin;
        const waitMin: number = Math.max(0, serviceStartMin - arrivalMin);
        const serviceEndMin: number = serviceStartMin + durationMin;

        if (
          departPrevMin >= slot.startMin &&
          serviceEndMin <= slot.endMin &&
          serviceEndMin <= windowEnd
        ) {
          const isAfterBreak: boolean = lastStop !== null;
          const prevSlotEnd = slots[Math.min(currentSlotIdx, slots.length - 1)]?.endMin;
          placedStop = {
            visitId: visit.id,
            order: stops.length + 1,
            departPrevMin,
            arrivalMin,
            serviceStartMin,
            serviceEndMin,
            travelFromPrevMin: travelMin,
            distanceFromPrevKm: distanceKm,
            waitMin,
            fromBase,
            compatibility: compat,
            compatibilityNote:
              compat === 'avoid' ? '手動調整により「△ できれば避ける」担当で配置中。' : undefined,
            slotIndex: k,
            afterBreak: isAfterBreak,
            breakStartMin: isAfterBreak ? prevSlotEnd : undefined,
            breakEndMin: isAfterBreak ? slot.startMin : undefined,
          };
          placedSlotIdx = k;
          break;
        }
      }
    }

    // 3. Forced placement (preserve the visit and emit clear timing warnings)
    if (!placedStop) {
      let travelMin = 0;
      let distanceKm = 0;
      let fromBase = false;
      let afterBreak = false;
      let breakStartMin: number | undefined;
      let breakEndMin: number | undefined;
      let departPrevMin = windowStart;
      let arrivalMin = windowStart;
      let serviceStartMin = windowStart;
      let serviceEndMin = windowStart + durationMin;
      let activeSlot: ParsedSlot | null =
        slots.length > 0 ? slots[Math.min(currentSlotIdx, slots.length - 1)] : null;
      let nextSlotIdx: number = Math.min(currentSlotIdx, Math.max(0, slots.length - 1));

      if (lastStop !== null) {
        // Check if moving cleanly to a later slot after a break makes sense
        let breakTargetK = -1;
        for (let k = currentSlotIdx + 1; k < slots.length; k++) {
          if (
            windowStart >= (slots[currentSlotIdx]?.endMin ?? 0) &&
            slots[k].endMin > windowStart
          ) {
            breakTargetK = k;
            break;
          }
        }

        if (breakTargetK >= 0) {
          const targetSlot = slots[breakTargetK];
          afterBreak = true;
          breakStartMin = slots[currentSlotIdx]?.endMin;
          breakEndMin = targetSlot.startMin;
          activeSlot = targetSlot;
          nextSlotIdx = breakTargetK;

          if (visit.location && helper.baseLocation) {
            const est = estimateTravel(helper.baseLocation, visit.location, helper.travelMode, safeSettings);
            travelMin = est.minutes;
            distanceKm = est.distanceKm;
            fromBase = true;
          } else if (visit.location && lastVisit?.location) {
            const est = estimateTravel(lastVisit.location, visit.location, helper.travelMode, safeSettings);
            travelMin = est.minutes;
            distanceKm = est.distanceKm;
            fromBase = false;
          }

          departPrevMin = targetSlot.startMin;
          arrivalMin = departPrevMin + travelMin;
          serviceStartMin = Math.max(arrivalMin, windowStart);
          serviceEndMin = serviceStartMin + durationMin;
        } else {
          // Chain directly after the previous stop
          afterBreak = false;
          if (visit.location && lastVisit?.location) {
            const est = estimateTravel(lastVisit.location, visit.location, helper.travelMode, safeSettings);
            travelMin = est.minutes;
            distanceKm = est.distanceKm;
          }
          departPrevMin = lastStop.serviceEndMin;
          arrivalMin = departPrevMin + travelMin;
          serviceStartMin = Math.max(arrivalMin, windowStart);
          serviceEndMin = serviceStartMin + durationMin;
        }
      } else {
        // First stop of the route
        if (visit.location && helper.baseLocation) {
          const est = estimateTravel(helper.baseLocation, visit.location, helper.travelMode, safeSettings);
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = true;
        }

        if (slots.length > 0) {
          // Pick the best matching/nearest slot for the desired window
          let bestIdx = 0;
          let bestDist = Infinity;
          for (let k = 0; k < slots.length; k++) {
            const s = slots[k];
            if (windowStart >= s.startMin && windowStart < s.endMin) {
              bestIdx = k;
              bestDist = 0;
              break;
            }
            const dist =
              windowStart < s.startMin ? s.startMin - windowStart : windowStart - s.endMin;
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = k;
            }
          }
          activeSlot = slots[bestIdx];
          nextSlotIdx = bestIdx;

          const startsBeforeFirstShift = windowStart < slots[0].startMin;
          const startsInsideBreak = breaks.some(
            (b) => windowStart >= b.startMin && windowStart < b.endMin
          );

          if (startsBeforeFirstShift || startsInsideBreak) {
            // Visually anchor at desired start time so the timeline clearly shows the overlap
            serviceStartMin = windowStart;
            serviceEndMin = windowStart + durationMin;
            departPrevMin = Math.max(0, serviceStartMin - travelMin);
            arrivalMin = serviceStartMin;
          } else if (activeSlot.startMin <= latestValidStart) {
            departPrevMin = activeSlot.startMin;
            arrivalMin = departPrevMin + travelMin;
            serviceStartMin = Math.max(arrivalMin, windowStart);
            serviceEndMin = serviceStartMin + durationMin;
          } else {
            serviceStartMin = windowStart;
            serviceEndMin = windowStart + durationMin;
            departPrevMin = Math.max(0, serviceStartMin - travelMin);
            arrivalMin = serviceStartMin;
          }
        } else {
          serviceStartMin = windowStart;
          serviceEndMin = windowStart + durationMin;
          departPrevMin = Math.max(0, serviceStartMin - travelMin);
          arrivalMin = serviceStartMin;
        }
      }

      const waitMin = Math.max(0, serviceStartMin - arrivalMin);

      // Attach precise timing warnings
      let hasHardTimingWarning = false;

      // 1. Time overlap with previous stop
      if (lastStop !== null && !afterBreak && lastStop.serviceEndMin > latestValidStart) {
        hasHardTimingWarning = true;
        const prevLabel = lastVisit ? `「${lastVisit.clientLabel}」` : '前の訪問';
        const reversedNote =
          windowStart < lastStop.serviceStartMin
            ? '（訪問順が前後している可能性があります）'
            : '';
        pushUniqueWarning(warnings, {
          kind: 'time-overlap',
          severity: 'error',
          message: `${prevLabel}（〜${formatMinToTime(
            lastStop.serviceEndMin
          )}）と時間が重複します${reversedNote}。`,
        });
      }

      // 2. Insufficient travel time
      const sequentialTravelShort =
        lastStop !== null &&
        !afterBreak &&
        lastStop.serviceEndMin <= latestValidStart &&
        lastStop.serviceEndMin + travelMin > latestValidStart;
      const baseTravelShort =
        (lastStop === null || afterBreak) &&
        activeSlot !== null &&
        activeSlot.startMin <= latestValidStart &&
        activeSlot.startMin + travelMin > latestValidStart;

      if (sequentialTravelShort) {
        hasHardTimingWarning = true;
        const prevLabel = lastVisit ? `「${lastVisit.clientLabel}」` : '前の訪問';
        pushUniqueWarning(warnings, {
          kind: 'insufficient-travel',
          severity: 'error',
          message: `${prevLabel}からの移動時間（約${travelMin}分）を含めると、希望終了（${formatMinToTime(
            windowEnd
          )}）までに完了できません。`,
        });
      } else if (baseTravelShort && activeSlot) {
        hasHardTimingWarning = true;
        pushUniqueWarning(warnings, {
          kind: 'insufficient-travel',
          severity: 'error',
          message: `稼働開始（${formatMinToTime(
            activeSlot.startMin
          )}）からの移動時間（約${travelMin}分）を含めると、希望終了（${formatMinToTime(
            windowEnd
          )}）までに完了できません。`,
        });
      }

      // 3. Break overlap
      for (const b of breaks) {
        const serviceHitsBreak = rangesOverlap(serviceStartMin, serviceEndMin, b.startMin, b.endMin);
        const travelHitsBreak =
          !afterBreak && travelMin > 0 && rangesOverlap(departPrevMin, arrivalMin, b.startMin, b.endMin);
        if (serviceHitsBreak || travelHitsBreak) {
          hasHardTimingWarning = true;
          pushUniqueWarning(warnings, {
            kind: 'break-overlap',
            severity: 'error',
            message: `休憩・中抜け時間（${formatMinToTime(b.startMin)}〜${formatMinToTime(
              b.endMin
            )}）と${serviceHitsBreak ? '訪問' : '移動'}が重なっています。`,
          });
          break;
        }
      }

      // 4. Outside shift bounds
      if (slots.length > 0) {
        const firstStart = slots[0].startMin;
        const lastEnd = slots[slots.length - 1].endMin;
        const isOutside =
          serviceStartMin < firstStart ||
          serviceEndMin > lastEnd ||
          windowEnd - durationMin < firstStart ||
          windowStart + durationMin > lastEnd;
        if (isOutside) {
          hasHardTimingWarning = true;
          pushUniqueWarning(warnings, {
            kind: 'outside-shift',
            severity: 'error',
            message: `稼働時間（${formatMinToTime(firstStart)}〜${formatMinToTime(
              lastEnd
            )}）の外にはみ出しています。`,
          });
        }
      }

      // 5. Window overrun fallback
      if (!hasHardTimingWarning && serviceEndMin > windowEnd) {
        pushUniqueWarning(warnings, {
          kind: 'window-overrun',
          severity: 'warn',
          message: `希望終了時刻（${formatMinToTime(windowEnd)}）を超えています（終了予定 ${formatMinToTime(
            serviceEndMin
          )}）。`,
        });
      }

      placedStop = {
        visitId: visit.id,
        order: stops.length + 1,
        departPrevMin,
        arrivalMin,
        serviceStartMin,
        serviceEndMin,
        travelFromPrevMin: travelMin,
        distanceFromPrevKm: distanceKm,
        waitMin,
        fromBase,
        compatibility: compat,
        compatibilityNote:
          compat === 'avoid' ? '手動調整により「△ できれば避ける」担当で配置中。' : undefined,
        slotIndex: nextSlotIdx,
        afterBreak,
        breakStartMin,
        breakEndMin,
        manualWarnings: warnings.length > 0 ? warnings : undefined,
      };
      placedSlotIdx = nextSlotIdx;
    } else if (warnings.length > 0) {
      placedStop.manualWarnings = warnings;
    }

    stops.push(placedStop);
    totalTravelMin += placedStop.travelFromPrevMin;
    totalDistanceKm += placedStop.distanceFromPrevKm;
    totalCareMin += durationMin;
    totalWaitMin += placedStop.waitMin;
    if (compat === 'preferred') preferredCount += 1;
    if (compat === 'avoid') avoidCount += 1;

    if (placedStop.manualWarnings && placedStop.manualWarnings.length > 0) {
      warningStopCount += 1;
      if (placedStop.manualWarnings.some((w) => w.severity === 'error')) {
        errorStopCount += 1;
      }
    }

    currentSlotIdx = placedSlotIdx;
    prevStop = placedStop;
    prevVisit = visit;
  }

  return {
    stops,
    totalTravelMin,
    totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
    totalCareMin,
    totalWaitMin,
    preferredCount,
    avoidCount,
    warningStopCount,
    errorStopCount,
  };
}

/**
 * Finds the best insertion index (0..existingVisitIds.length) for a visit inside a helper's route,
 * minimizing (errorStopCount, warningStopCount, totalTravelMin, distanceFromChronologicalPos).
 */
export function findRecommendedInsertIndex(
  helper: Helper,
  existingVisitIds: string[],
  visitId: string,
  visitMap: Map<string, Visit>,
  helperMap: Map<string, Helper>,
  settings: TravelSettings
): number {
  const targetVisit = visitMap.get(visitId);
  const targetStart = targetVisit ? parseTimeToMin(targetVisit.windowStart) ?? 0 : 0;

  let chronologicalPos = 0;
  for (const id of existingVisitIds) {
    const v = visitMap.get(id);
    if (!v) continue;
    const vs = parseTimeToMin(v.windowStart) ?? 0;
    if (vs < targetStart) chronologicalPos += 1;
  }

  let bestIdx = chronologicalPos;
  let bestScore: [number, number, number, number] = [Infinity, Infinity, Infinity, Infinity];

  for (let pos = 0; pos <= existingVisitIds.length; pos++) {
    const candidate = [
      ...existingVisitIds.slice(0, pos),
      visitId,
      ...existingVisitIds.slice(pos),
    ];
    const evalRes = evaluateManualSequence(helper, candidate, visitMap, helperMap, settings);
    const score: [number, number, number, number] = [
      evalRes.errorStopCount,
      evalRes.warningStopCount,
      evalRes.totalTravelMin,
      Math.abs(pos - chronologicalPos),
    ];

    let better = false;
    for (let k = 0; k < 4; k++) {
      if (score[k] !== bestScore[k]) {
        better = score[k] < bestScore[k];
        break;
      }
    }
    if (better) {
      bestScore = score;
      bestIdx = pos;
    }
  }

  return bestIdx;
}

function buildRouteSequences(
  currentResult: RoutePlanResult,
  helpers: Helper[]
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  helpers.forEach((h) => map.set(h.id, []));
  for (const r of currentResult.routes) {
    if (!map.has(r.helperId)) {
      map.set(r.helperId, []);
    }
    map.set(
      r.helperId,
      r.stops.map((s) => s.visitId)
    );
  }
  return map;
}

function makeManualUnassignedEntry(
  visit: Visit,
  prevEntry?: UnassignedVisit
): UnassignedVisit {
  if (prevEntry) return prevEntry;
  return {
    visitId: visit.id,
    clientLabel: visit.clientLabel,
    reasons: ['手動操作により未割当へ戻されました。'],
    suggestion: '「手動で割り当てる」ボタンから任意のヘルパー・順番に配置できます。',
  };
}

/**
 * Rebuilds the entire RoutePlanResult after a manual adjustment to helper sequences.
 */
export function recalculateManualRoutePlan(
  currentResult: RoutePlanResult,
  nextSeqMap: Map<string, string[]>,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings,
  manualUnassignedReasons?: Map<string, UnassignedVisit>
): RoutePlanResult {
  const helperMap = new Map<string, Helper>(helpers.map((h) => [h.id, h]));
  const visitMap = new Map<string, Visit>(visits.map((v) => [v.id, v]));
  const prevUnassignedMap = new Map<string, UnassignedVisit>(
    currentResult.unassigned.map((u) => [u.visitId, u])
  );

  const assignedVisitIds = new Set<string>();
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let assignedCount = 0;
  let avoidAssignedCount = 0;
  let preferredAssignedCount = 0;
  let warningStopCount = 0;
  let errorStopCount = 0;

  const routes: HelperRoute[] = helpers.map((helper) => {
    const rawSeq = nextSeqMap.get(helper.id) ?? [];
    const uniqueSeq = rawSeq.filter((id) => {
      if (!visitMap.has(id) || assignedVisitIds.has(id)) return false;
      assignedVisitIds.add(id);
      return true;
    });

    const evalRes = evaluateManualSequence(helper, uniqueSeq, visitMap, helperMap, settings);
    totalTravelMin += evalRes.totalTravelMin;
    totalDistanceKm += evalRes.totalDistanceKm;
    assignedCount += evalRes.stops.length;
    avoidAssignedCount += evalRes.avoidCount;
    preferredAssignedCount += evalRes.preferredCount;
    warningStopCount += evalRes.warningStopCount;
    errorStopCount += evalRes.errorStopCount;

    return {
      helperId: helper.id,
      stops: evalRes.stops,
      totalTravelMin: evalRes.totalTravelMin,
      totalDistanceKm: Math.round(evalRes.totalDistanceKm * 100) / 100,
      totalCareMin: evalRes.totalCareMin,
      totalWaitMin: evalRes.totalWaitMin,
    };
  });

  const unassigned: UnassignedVisit[] = [];
  for (const visit of visits) {
    if (assignedVisitIds.has(visit.id)) continue;
    const custom = manualUnassignedReasons?.get(visit.id);
    unassigned.push(makeManualUnassignedEntry(visit, custom ?? prevUnassignedMap.get(visit.id)));
  }

  return {
    ...currentResult,
    routes,
    unassigned,
    totalVisits: visits.length,
    assignedCount,
    totalTravelMin,
    totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
    avoidAssignedCount,
    preferredAssignedCount,
    manuallyEdited: true,
    manualEditCount: (currentResult.manualEditCount ?? 0) + 1,
    lastManualEditAt: formatNowHHMM(),
    warningStopCount,
    errorStopCount,
  };
}

export function moveStopToHelper(
  currentResult: RoutePlanResult,
  visitId: string,
  targetHelperId: string,
  targetIndex: number,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings
): RoutePlanResult {
  const seqMap = buildRouteSequences(currentResult, helpers);
  for (const [hId, seq] of seqMap.entries()) {
    seqMap.set(
      hId,
      seq.filter((id) => id !== visitId)
    );
  }
  const targetSeq = [...(seqMap.get(targetHelperId) ?? [])];
  const clampedIdx = Math.max(0, Math.min(targetIndex, targetSeq.length));
  targetSeq.splice(clampedIdx, 0, visitId);
  seqMap.set(targetHelperId, targetSeq);

  return recalculateManualRoutePlan(currentResult, seqMap, helpers, visits, settings);
}

export function reorderStopInHelper(
  currentResult: RoutePlanResult,
  helperId: string,
  visitId: string,
  newIndex: number,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings
): RoutePlanResult {
  return moveStopToHelper(currentResult, visitId, helperId, newIndex, helpers, visits, settings);
}

export function unassignStop(
  currentResult: RoutePlanResult,
  visitId: string,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings
): RoutePlanResult {
  const seqMap = buildRouteSequences(currentResult, helpers);
  for (const [hId, seq] of seqMap.entries()) {
    seqMap.set(
      hId,
      seq.filter((id) => id !== visitId)
    );
  }

  const visit = visits.find((v) => v.id === visitId);
  const customMap = new Map<string, UnassignedVisit>();
  if (visit) {
    customMap.set(visitId, {
      visitId: visit.id,
      clientLabel: visit.clientLabel,
      reasons: ['手動操作により未割当へ戻しました。'],
      suggestion: '「手動で割り当てる」ボタンから別のヘルパーや時間帯に配置できます。',
    });
  }

  return recalculateManualRoutePlan(currentResult, seqMap, helpers, visits, settings, customMap);
}

export function assignUnassignedVisit(
  currentResult: RoutePlanResult,
  visitId: string,
  targetHelperId: string,
  targetIndex: number,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings
): RoutePlanResult {
  return moveStopToHelper(currentResult, visitId, targetHelperId, targetIndex, helpers, visits, settings);
}

export interface StopPlacementPreview {
  stop: RouteStop;
  warnings: StopWarning[];
  routeErrorCount: number;
  routeWarningCount: number;
  routeTravelMin: number;
  impactedVisitLabels: string[];
}

/**
 * Simulates placing visitId into targetHelperId at targetIndex without mutating state.
 */
export function previewStopPlacement(
  currentResult: RoutePlanResult,
  visitId: string,
  targetHelperId: string,
  targetIndex: number,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings
): StopPlacementPreview | null {
  const helperMap = new Map<string, Helper>(helpers.map((h) => [h.id, h]));
  const visitMap = new Map<string, Visit>(visits.map((v) => [v.id, v]));
  const helper = helperMap.get(targetHelperId);
  if (!helper) return null;

  const existingRoute = currentResult.routes.find((r) => r.helperId === targetHelperId);
  const baseSeq = (existingRoute?.stops.map((s) => s.visitId) ?? []).filter((id) => id !== visitId);
  const clampedIdx = Math.max(0, Math.min(targetIndex, baseSeq.length));
  const nextSeq = [...baseSeq];
  nextSeq.splice(clampedIdx, 0, visitId);

  const evalRes = evaluateManualSequence(helper, nextSeq, visitMap, helperMap, settings);
  const targetStop = evalRes.stops.find((s) => s.visitId === visitId);
  if (!targetStop) return null;

  const impactedVisitLabels = evalRes.stops
    .filter(
      (s) =>
        s.visitId !== visitId &&
        s.manualWarnings &&
        s.manualWarnings.some((w) => w.severity === 'error')
    )
    .map((s) => visitMap.get(s.visitId)?.clientLabel ?? '訪問先');

  return {
    stop: targetStop,
    warnings: targetStop.manualWarnings ?? [],
    routeErrorCount: evalRes.errorStopCount,
    routeWarningCount: evalRes.warningStopCount,
    routeTravelMin: evalRes.totalTravelMin,
    impactedVisitLabels,
  };
}
