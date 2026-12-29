import {
  GENDER_PREF_LABELS,
  getHelperTimeSlots,
  getMissingSkills,
  getVisitCompatibility,
  getVisitPreferredGender,
  getVisitRequiredStaff,
  matchesGenderRequirement,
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
  'gender-mismatch': '性別不一致',
  'missing-skill': '資格不足',
  'two-person-shortage': '2人介助不足',
  'two-person-time-mismatch': '同時刻不一致',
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
  settings: TravelSettings,
  fixedStartByVisitId?: ReadonlyMap<string, number>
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
    const reqStaff = getVisitRequiredStaff(visit);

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

    // For 2-person care, requiredHelperId is validated at plan level (so partner #2 is not falsely flagged)
    if (reqStaff === 1 && visit.requiredHelperId && visit.requiredHelperId !== helper.id) {
      const reqHelper = helperMap.get(visit.requiredHelperId);
      const reqName = reqHelper ? reqHelper.name : '別のヘルパー';
      pushUniqueWarning(warnings, {
        kind: 'required-helper-mismatch',
        severity: 'error',
        message: `必須ヘルパー「${reqName}」以外が割り当てられています。`,
      });
    }

    if (!matchesGenderRequirement(helper, visit)) {
      const prefLabel = GENDER_PREF_LABELS[getVisitPreferredGender(visit)];
      pushUniqueWarning(warnings, {
        kind: 'gender-mismatch',
        severity: 'error',
        message: `希望性別（${prefLabel}）の条件と一致していません。`,
      });
    }

    const missingSkills = getMissingSkills(helper, visit);
    if (missingSkills.length > 0) {
      pushUniqueWarning(warnings, {
        kind: 'missing-skill',
        severity: 'error',
        message: `必須資格・スキル（${missingSkills.join('・')}）が不足しています。`,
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
    const windowEnd =
      parsedEnd !== null && parsedEnd > windowStart ? parsedEnd : windowStart + durationMin;
    const latestValidStart = windowEnd - durationMin;
    const fixedStart: number | undefined = fixedStartByVisitId?.get(visit.id);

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
        const est = estimateTravel(
          lastVisit.location,
          visit.location,
          helper.travelMode,
          safeSettings
        );
        travelMin = est.minutes;
        distanceKm = est.distanceKm;
      }
      const departPrevMin: number = lastStop.serviceEndMin;
      const arrivalMin: number = departPrevMin + travelMin;
      const serviceStartMin: number =
        fixedStart !== undefined ? fixedStart : Math.max(arrivalMin, windowStart);
      const waitMin: number = Math.max(0, serviceStartMin - arrivalMin);
      const serviceEndMin: number = serviceStartMin + durationMin;

      const fixedOk =
        fixedStart === undefined ||
        (arrivalMin <= fixedStart && fixedStart >= windowStart && fixedStart >= slot.startMin);

      if (
        fixedOk &&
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
          requiredStaff: reqStaff === 2 ? 2 : undefined,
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
          const est = estimateTravel(
            helper.baseLocation,
            visit.location,
            helper.travelMode,
            safeSettings
          );
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = true;
        } else if (visit.location && lastVisit?.location) {
          const est = estimateTravel(
            lastVisit.location,
            visit.location,
            helper.travelMode,
            safeSettings
          );
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = false;
        }

        const earliestArrival: number = slot.startMin + travelMin;
        const serviceStartMin: number =
          fixedStart !== undefined ? fixedStart : Math.max(earliestArrival, windowStart);
        const departPrevMin: number = Math.max(slot.startMin, serviceStartMin - travelMin);
        const arrivalMin: number = departPrevMin + travelMin;
        const waitMin: number = Math.max(0, serviceStartMin - arrivalMin);
        const serviceEndMin: number = serviceStartMin + durationMin;

        const fixedOk =
          fixedStart === undefined ||
          (earliestArrival <= fixedStart && fixedStart >= windowStart && fixedStart >= slot.startMin);

        if (
          fixedOk &&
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
            requiredStaff: reqStaff === 2 ? 2 : undefined,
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

      const anchorTargetStart = fixedStart ?? windowStart;

      if (lastStop !== null) {
        let breakTargetK = -1;
        for (let k = currentSlotIdx + 1; k < slots.length; k++) {
          if (
            anchorTargetStart >= (slots[currentSlotIdx]?.endMin ?? 0) &&
            slots[k].endMin > anchorTargetStart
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
            const est = estimateTravel(
              helper.baseLocation,
              visit.location,
              helper.travelMode,
              safeSettings
            );
            travelMin = est.minutes;
            distanceKm = est.distanceKm;
            fromBase = true;
          } else if (visit.location && lastVisit?.location) {
            const est = estimateTravel(
              lastVisit.location,
              visit.location,
              helper.travelMode,
              safeSettings
            );
            travelMin = est.minutes;
            distanceKm = est.distanceKm;
            fromBase = false;
          }

          departPrevMin = targetSlot.startMin;
          arrivalMin = departPrevMin + travelMin;
          serviceStartMin = Math.max(arrivalMin, anchorTargetStart);
          serviceEndMin = serviceStartMin + durationMin;
        } else {
          afterBreak = false;
          if (visit.location && lastVisit?.location) {
            const est = estimateTravel(
              lastVisit.location,
              visit.location,
              helper.travelMode,
              safeSettings
            );
            travelMin = est.minutes;
            distanceKm = est.distanceKm;
          }
          departPrevMin = lastStop.serviceEndMin;
          arrivalMin = departPrevMin + travelMin;
          serviceStartMin = Math.max(arrivalMin, anchorTargetStart);
          serviceEndMin = serviceStartMin + durationMin;
        }
      } else {
        if (visit.location && helper.baseLocation) {
          const est = estimateTravel(
            helper.baseLocation,
            visit.location,
            helper.travelMode,
            safeSettings
          );
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = true;
        }

        if (slots.length > 0) {
          let bestIdx = 0;
          let bestDist = Infinity;
          for (let k = 0; k < slots.length; k++) {
            const s = slots[k];
            if (anchorTargetStart >= s.startMin && anchorTargetStart < s.endMin) {
              bestIdx = k;
              bestDist = 0;
              break;
            }
            const dist =
              anchorTargetStart < s.startMin
                ? s.startMin - anchorTargetStart
                : anchorTargetStart - s.endMin;
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = k;
            }
          }
          activeSlot = slots[bestIdx];
          nextSlotIdx = bestIdx;

          const startsBeforeFirstShift = anchorTargetStart < slots[0].startMin;
          const startsInsideBreak = breaks.some(
            (b) => anchorTargetStart >= b.startMin && anchorTargetStart < b.endMin
          );

          if (startsBeforeFirstShift || startsInsideBreak) {
            serviceStartMin = anchorTargetStart;
            serviceEndMin = anchorTargetStart + durationMin;
            departPrevMin = Math.max(0, serviceStartMin - travelMin);
            arrivalMin = serviceStartMin;
          } else if (activeSlot.startMin <= latestValidStart) {
            departPrevMin = activeSlot.startMin;
            arrivalMin = departPrevMin + travelMin;
            serviceStartMin = Math.max(arrivalMin, anchorTargetStart);
            serviceEndMin = serviceStartMin + durationMin;
          } else {
            serviceStartMin = anchorTargetStart;
            serviceEndMin = anchorTargetStart + durationMin;
            departPrevMin = Math.max(0, serviceStartMin - travelMin);
            arrivalMin = serviceStartMin;
          }
        } else {
          serviceStartMin = anchorTargetStart;
          serviceEndMin = anchorTargetStart + durationMin;
          departPrevMin = Math.max(0, serviceStartMin - travelMin);
          arrivalMin = serviceStartMin;
        }
      }

      const waitMin = Math.max(0, serviceStartMin - arrivalMin);

      let hasHardTimingWarning = false;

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
        requiredStaff: reqStaff === 2 ? 2 : undefined,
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
  settings: TravelSettings,
  fixedStartByVisitId?: ReadonlyMap<string, number>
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
    const evalRes = evaluateManualSequence(
      helper,
      candidate,
      visitMap,
      helperMap,
      settings,
      fixedStartByVisitId
    );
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

function buildPartnerFixedStarts(
  currentResult: RoutePlanResult,
  visitId: string,
  excludeHelperId?: string
): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of currentResult.routes) {
    if (excludeHelperId && r.helperId === excludeHelperId) continue;
    const stop = r.stops.find((s) => s.visitId === visitId);
    if (stop) {
      map.set(visitId, stop.serviceStartMin);
      break;
    }
  }
  return map;
}

function makeManualUnassignedEntry(
  visit: Visit,
  prevEntry?: UnassignedVisit
): UnassignedVisit {
  if (prevEntry) return prevEntry;
  const reqStaff = getVisitRequiredStaff(visit);
  return {
    visitId: visit.id,
    clientLabel: visit.clientLabel,
    reasons: ['手動操作により未割当へ戻されました。'],
    suggestion: '「手動で割り当てる」ボタンから任意のヘルパー・順番に配置できます。',
    requiredStaff: reqStaff === 2 ? 2 : undefined,
    shortfallCount: reqStaff === 2 ? 2 : undefined,
  };
}

/**
 * Rebuilds the entire RoutePlanResult after a manual adjustment or sudden absence reassignment.
 * Supports synchronized 2-person care across 2 distinct helpers, partner linkage, and shortfall warnings.
 */
export function recalculateManualRoutePlan(
  currentResult: RoutePlanResult,
  nextSeqMap: Map<string, string[]>,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings,
  manualUnassignedReasons?: Map<string, UnassignedVisit>,
  fixedStartByVisitId?: ReadonlyMap<string, number>
): RoutePlanResult {
  const helperMap = new Map<string, Helper>(helpers.map((h) => [h.id, h]));
  const visitMap = new Map<string, Visit>(visits.map((v) => [v.id, v]));
  const prevUnassignedMap = new Map<string, UnassignedVisit>(
    currentResult.unassigned.map((u) => [u.visitId, u])
  );

  // Track how many distinct helpers hold each visit (up to requiredStaff)
  const visitAssignedHelpers = new Map<string, string[]>();
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let avoidAssignedCount = 0;
  let preferredAssignedCount = 0;

  const routes: HelperRoute[] = helpers.map((helper) => {
    const rawSeq = nextSeqMap.get(helper.id) ?? [];
    const seenInHelper = new Set<string>();
    const uniqueSeq = rawSeq.filter((id) => {
      const visit = visitMap.get(id);
      if (!visit || seenInHelper.has(id)) return false;
      const existingHelpers = visitAssignedHelpers.get(id) ?? [];
      if (existingHelpers.length >= getVisitRequiredStaff(visit)) return false;
      seenInHelper.add(id);
      existingHelpers.push(helper.id);
      visitAssignedHelpers.set(id, existingHelpers);
      return true;
    });

    const evalRes = evaluateManualSequence(
      helper,
      uniqueSeq,
      visitMap,
      helperMap,
      settings,
      fixedStartByVisitId
    );
    totalTravelMin += evalRes.totalTravelMin;
    totalDistanceKm += evalRes.totalDistanceKm;
    avoidAssignedCount += evalRes.avoidCount;
    preferredAssignedCount += evalRes.preferredCount;

    return {
      helperId: helper.id,
      stops: evalRes.stops,
      totalTravelMin: evalRes.totalTravelMin,
      totalDistanceKm: Math.round(evalRes.totalDistanceKm * 100) / 100,
      totalCareMin: evalRes.totalCareMin,
      totalWaitMin: evalRes.totalWaitMin,
    };
  });

  // Plan-level 2-person care post-pass (partnerHelperIds, shortage, time mismatch, requiredHelperId)
  const shortfallUnassigned = new Map<string, UnassignedVisit>();
  for (const visit of visits) {
    if (getVisitRequiredStaff(visit) !== 2) continue;
    const assignedHelperIds = visitAssignedHelpers.get(visit.id) ?? [];

    const stopEntries: Array<{ helperId: string; stop: RouteStop }> = [];
    for (const r of routes) {
      const found = r.stops.find((s) => s.visitId === visit.id);
      if (found) stopEntries.push({ helperId: r.helperId, stop: found });
    }

    for (const entry of stopEntries) {
      const partnerIds = assignedHelperIds.filter((id) => id !== entry.helperId);
      entry.stop.requiredStaff = 2;
      entry.stop.partnerHelperIds = partnerIds;
    }

    if (visit.requiredHelperId && assignedHelperIds.length > 0 && !assignedHelperIds.includes(visit.requiredHelperId)) {
      const reqName = helperMap.get(visit.requiredHelperId)?.name ?? '別のヘルパー';
      for (const entry of stopEntries) {
        const list = entry.stop.manualWarnings ? [...entry.stop.manualWarnings] : [];
        pushUniqueWarning(list, {
          kind: 'required-helper-mismatch',
          severity: 'error',
          message: `必須ヘルパー「${reqName}」が2人介助のペアに含まれていません。`,
        });
        entry.stop.manualWarnings = list;
      }
    }

    if (assignedHelperIds.length === 1) {
      const onlyHelperName = helperMap.get(assignedHelperIds[0])?.name ?? '1名';
      for (const entry of stopEntries) {
        const list = entry.stop.manualWarnings ? [...entry.stop.manualWarnings] : [];
        pushUniqueWarning(list, {
          kind: 'two-person-shortage',
          severity: 'error',
          message: '2人介助：あと1名不足しています（現在 1 / 2名）。',
        });
        entry.stop.manualWarnings = list;
      }
      const custom = manualUnassignedReasons?.get(visit.id);
      shortfallUnassigned.set(visit.id, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons: custom?.reasons?.length
          ? custom.reasons
          : [
              `2人介助：あと1名不足しています（現在は「${onlyHelperName}」の1名のみ配置中）。`,
            ],
        suggestion:
          custom?.suggestion ||
          '「手動で割り当てる」ボタンから、もう1名のヘルパーを同じ時間帯に追加してください。',
        requiredStaff: 2,
        shortfallCount: 1,
      });
    } else if (stopEntries.length >= 2) {
      const [first, second] = stopEntries;
      if (
        first.stop.serviceStartMin !== second.stop.serviceStartMin ||
        first.stop.serviceEndMin !== second.stop.serviceEndMin
      ) {
        const firstName = helperMap.get(first.helperId)?.name ?? '相手';
        const secondName = helperMap.get(second.helperId)?.name ?? '相手';

        const list1 = first.stop.manualWarnings ? [...first.stop.manualWarnings] : [];
        pushUniqueWarning(list1, {
          kind: 'two-person-time-mismatch',
          severity: 'error',
          message: `2人介助の時刻がペア相手「${secondName}」（${formatMinToTime(
            second.stop.serviceStartMin
          )}〜${formatMinToTime(second.stop.serviceEndMin)}）とずれています。`,
        });
        first.stop.manualWarnings = list1;

        const list2 = second.stop.manualWarnings ? [...second.stop.manualWarnings] : [];
        pushUniqueWarning(list2, {
          kind: 'two-person-time-mismatch',
          severity: 'error',
          message: `2人介助の時刻がペア相手「${firstName}」（${formatMinToTime(
            first.stop.serviceStartMin
          )}〜${formatMinToTime(first.stop.serviceEndMin)}）とずれています。`,
        });
        second.stop.manualWarnings = list2;
      }
    }
  }

  let warningStopCount = 0;
  let errorStopCount = 0;
  for (const r of routes) {
    for (const s of r.stops) {
      if (s.manualWarnings && s.manualWarnings.length > 0) {
        warningStopCount += 1;
        if (s.manualWarnings.some((w) => w.severity === 'error')) {
          errorStopCount += 1;
        }
      }
    }
  }

  const unassigned: UnassignedVisit[] = [];
  let assignedCount = 0;
  for (const visit of visits) {
    const reqStaff = getVisitRequiredStaff(visit);
    const assignedCountForVisit = (visitAssignedHelpers.get(visit.id) ?? []).length;
    if (assignedCountForVisit >= reqStaff) {
      assignedCount += 1;
      continue;
    }
    if (shortfallUnassigned.has(visit.id)) {
      unassigned.push(shortfallUnassigned.get(visit.id)!);
      continue;
    }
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
  settings: TravelSettings,
  sourceHelperId?: string
): RoutePlanResult {
  const visit = visits.find((v) => v.id === visitId);
  const isTwoPerson = visit ? getVisitRequiredStaff(visit) === 2 : false;
  const seqMap = buildRouteSequences(currentResult, helpers);

  if (sourceHelperId) {
    // Only remove from the specific source helper so a 2-person partner remains intact
    const srcSeq = seqMap.get(sourceHelperId) ?? [];
    seqMap.set(
      sourceHelperId,
      srcSeq.filter((id) => id !== visitId)
    );
  } else {
    for (const [hId, seq] of seqMap.entries()) {
      seqMap.set(
        hId,
        seq.filter((id) => id !== visitId)
      );
    }
  }

  const targetSeq = [...(seqMap.get(targetHelperId) ?? [])];
  // Guard against placing the same 2-person visit twice on the same helper
  if (isTwoPerson && targetSeq.includes(visitId)) {
    return currentResult;
  }

  const clampedIdx = Math.max(0, Math.min(targetIndex, targetSeq.length));
  targetSeq.splice(clampedIdx, 0, visitId);
  seqMap.set(targetHelperId, targetSeq);

  const fixedStarts =
    isTwoPerson && sourceHelperId
      ? buildPartnerFixedStarts(currentResult, visitId, sourceHelperId)
      : undefined;

  return recalculateManualRoutePlan(
    currentResult,
    seqMap,
    helpers,
    visits,
    settings,
    undefined,
    fixedStarts
  );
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
  return moveStopToHelper(
    currentResult,
    visitId,
    helperId,
    newIndex,
    helpers,
    visits,
    settings,
    helperId
  );
}

export function unassignStop(
  currentResult: RoutePlanResult,
  visitId: string,
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings,
  sourceHelperId?: string
): RoutePlanResult {
  const visit = visits.find((v) => v.id === visitId);
  const isTwoPerson = visit ? getVisitRequiredStaff(visit) === 2 : false;
  const seqMap = buildRouteSequences(currentResult, helpers);

  if (sourceHelperId) {
    const srcSeq = seqMap.get(sourceHelperId) ?? [];
    seqMap.set(
      sourceHelperId,
      srcSeq.filter((id) => id !== visitId)
    );
  } else {
    for (const [hId, seq] of seqMap.entries()) {
      seqMap.set(
        hId,
        seq.filter((id) => id !== visitId)
      );
    }
  }

  const customMap = new Map<string, UnassignedVisit>();
  if (visit) {
    const remainingHelpers = Array.from(seqMap.entries())
      .filter(([, seq]) => seq.includes(visitId))
      .map(([hId]) => helpers.find((h) => h.id === hId)?.name ?? hId);

    if (isTwoPerson && remainingHelpers.length === 1) {
      customMap.set(visitId, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons: [
          `2人介助：あと1名不足しています（手動操作により「${remainingHelpers[0]}」の1名のみ配置中）。`,
        ],
        suggestion: '「手動で割り当てる」ボタンから、もう1名のヘルパーを同じ時間帯に追加してください。',
        requiredStaff: 2,
        shortfallCount: 1,
      });
    } else {
      customMap.set(visitId, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons: ['手動操作により未割当へ戻しました。'],
        suggestion: '「手動で割り当てる」ボタンから別のヘルパーや時間帯に配置できます。',
        requiredStaff: isTwoPerson ? 2 : undefined,
        shortfallCount: isTwoPerson ? 2 : undefined,
      });
    }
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
  const visit = visits.find((v) => v.id === visitId);
  const isTwoPerson = visit ? getVisitRequiredStaff(visit) === 2 : false;
  const seqMap = buildRouteSequences(currentResult, helpers);

  if (isTwoPerson) {
    // Keep existing partner intact and add targetHelperId at synchronized time
    const existingSeq = seqMap.get(targetHelperId) ?? [];
    if (existingSeq.includes(visitId)) {
      return currentResult;
    }
    const clampedIdx = Math.max(0, Math.min(targetIndex, existingSeq.length));
    const nextSeq = [...existingSeq];
    nextSeq.splice(clampedIdx, 0, visitId);
    seqMap.set(targetHelperId, nextSeq);

    const fixedStarts = buildPartnerFixedStarts(currentResult, visitId);
    return recalculateManualRoutePlan(
      currentResult,
      seqMap,
      helpers,
      visits,
      settings,
      undefined,
      fixedStarts
    );
  }

  return moveStopToHelper(currentResult, visitId, targetHelperId, targetIndex, helpers, visits, settings);
}

export interface StopPlacementPreview {
  stop: RouteStop;
  warnings: StopWarning[];
  routeErrorCount: number;
  routeWarningCount: number;
  routeTravelMin: number;
  impactedVisitLabels: string[];
  partnerAlreadyAssigned?: boolean;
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
  settings: TravelSettings,
  sourceHelperId?: string
): StopPlacementPreview | null {
  const helperMap = new Map<string, Helper>(helpers.map((h) => [h.id, h]));
  const visitMap = new Map<string, Visit>(visits.map((v) => [v.id, v]));
  const helper = helperMap.get(targetHelperId);
  const visit = visitMap.get(visitId);
  if (!helper || !visit) return null;

  const isTwoPerson = getVisitRequiredStaff(visit) === 2;
  const existingRoute = currentResult.routes.find((r) => r.helperId === targetHelperId);
  const rawSeq = existingRoute?.stops.map((s) => s.visitId) ?? [];

  const partnerAlreadyAssigned =
    isTwoPerson &&
    targetHelperId !== sourceHelperId &&
    rawSeq.includes(visitId);

  const baseSeq = rawSeq.filter((id) => id !== visitId);
  const clampedIdx = Math.max(0, Math.min(targetIndex, baseSeq.length));
  const nextSeq = [...baseSeq];
  nextSeq.splice(clampedIdx, 0, visitId);

  // Check if another helper holds the partner slot for 2-person care
  let partnerEntry: { helperId: string; stop: RouteStop } | undefined;
  if (isTwoPerson) {
    for (const r of currentResult.routes) {
      if (sourceHelperId && r.helperId === sourceHelperId) continue;
      if (r.helperId === targetHelperId) continue;
      const st = r.stops.find((s) => s.visitId === visitId);
      if (st) {
        partnerEntry = { helperId: r.helperId, stop: st };
        break;
      }
    }
  }

  const fixedStarts = partnerEntry
    ? new Map<string, number>([[visitId, partnerEntry.stop.serviceStartMin]])
    : undefined;

  const evalRes = evaluateManualSequence(
    helper,
    nextSeq,
    visitMap,
    helperMap,
    settings,
    fixedStarts
  );
  const targetStop = evalRes.stops.find((s) => s.visitId === visitId);
  if (!targetStop) return null;

  const warnings: StopWarning[] = targetStop.manualWarnings
    ? [...targetStop.manualWarnings]
    : [];

  if (partnerAlreadyAssigned) {
    pushUniqueWarning(warnings, {
      kind: 'two-person-shortage',
      severity: 'error',
      message: `「${helper.name}」はすでにペアのもう1名として配置済みです（異なる2名が必要です）。`,
    });
  } else if (isTwoPerson) {
    if (!partnerEntry) {
      pushUniqueWarning(warnings, {
        kind: 'two-person-shortage',
        severity: 'error',
        message: '2人介助：あと1名不足しています（現在 1 / 2名）。',
      });
    } else if (
      targetStop.serviceStartMin !== partnerEntry.stop.serviceStartMin ||
      targetStop.serviceEndMin !== partnerEntry.stop.serviceEndMin
    ) {
      const pName = helperMap.get(partnerEntry.helperId)?.name ?? '相手';
      pushUniqueWarning(warnings, {
        kind: 'two-person-time-mismatch',
        severity: 'error',
        message: `2人介助の時刻がペア相手「${pName}」（${formatMinToTime(
          partnerEntry.stop.serviceStartMin
        )}〜${formatMinToTime(partnerEntry.stop.serviceEndMin)}）とずれています。`,
      });
    }
  }

  const impactedVisitLabels = evalRes.stops
    .filter(
      (s) =>
        s.visitId !== visitId &&
        s.manualWarnings &&
        s.manualWarnings.some((w) => w.severity === 'error')
    )
    .map((s) => visitMap.get(s.visitId)?.clientLabel ?? '訪問先');

  return {
    stop: {
      ...targetStop,
      manualWarnings: warnings.length > 0 ? warnings : undefined,
    },
    warnings,
    routeErrorCount: evalRes.errorStopCount,
    routeWarningCount: evalRes.warningStopCount,
    routeTravelMin: evalRes.totalTravelMin,
    impactedVisitLabels,
    partnerAlreadyAssigned,
  };
}
