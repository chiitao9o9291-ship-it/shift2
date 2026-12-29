import {
  GENDER_PREF_LABELS,
  getHelperTimeSlots,
  getMissingSkills,
  getVisitCompatibility,
  getVisitPreferredGender,
  getVisitRequiredSkills,
  getVisitRequiredStaff,
  matchesGenderRequirement,
  type Helper,
  type HelperRoute,
  type RoutePlanResult,
  type RouteStop,
  type TravelSettings,
  type UnassignedVisit,
  type Visit,
} from '../types/domain';
import { estimateTravel, sanitizeSettings } from './distance';
import {
  formatMinToTime,
  formatTimeSlotsSummary,
  parseTimeToMin,
  validateTimeSlots,
} from './time';

const MAX_LOCAL_SEARCH_PASSES = 200;
const TIME_LIMIT_MS = 250;
/**
 * ◎ 優先 (preferred) grants a 15-minute travel-time advantage over ○ 普通.
 * △ できれば避ける (avoid) is always minimized first before considering travel time.
 */
export const PREFERRED_BONUS_MIN = 15;

export interface SequenceEvaluation {
  feasible: boolean;
  stops: RouteStop[];
  totalTravelMin: number;
  totalDistanceKm: number;
  totalCareMin: number;
  totalWaitMin: number;
  preferredCount: number;
  avoidCount: number;
  failVisitId?: string;
  failReason?: string;
}

interface ParsedShiftSlot {
  start: string;
  end: string;
  startMin: number;
  endMin: number;
}

function getValidatedHelperSlots(helper: Helper): {
  valid: boolean;
  errors: string[];
  slots: ParsedShiftSlot[];
} {
  const check = validateTimeSlots(getHelperTimeSlots(helper));
  if (!check.valid) {
    return { valid: false, errors: check.errors, slots: [] };
  }
  const slots: ParsedShiftSlot[] = check.sorted.map((s) => ({
    start: s.start,
    end: s.end,
    startMin: parseTimeToMin(s.start)!,
    endMin: parseTimeToMin(s.end)!,
  }));
  return { valid: true, errors: [], slots };
}

function emptyFail(failReason: string, failVisitId?: string): SequenceEvaluation {
  return {
    feasible: false,
    stops: [],
    totalTravelMin: 0,
    totalDistanceKm: 0,
    totalCareMin: 0,
    totalWaitMin: 0,
    preferredCount: 0,
    avoidCount: 0,
    failVisitId,
    failReason,
  };
}

/**
 * Evaluates whether a helper can execute an ordered list of visits while respecting
 * working flag, multiple shift slots (strictly NO visits or travel crossing breaks),
 * travel time from base/previous visit, time windows, required helper, gender, skills,
 * 4-level compatibility, and optional fixed synchronized start times (for 2-person care).
 */
export function evaluateHelperSequence(
  helper: Helper,
  visitIds: string[],
  visitMap: Map<string, Visit>,
  settings: TravelSettings,
  fixedStartByVisitId?: ReadonlyMap<string, number>
): SequenceEvaluation {
  if (helper.working === false) {
    return emptyFail(`「${helper.name}」はこの日お休み（非稼働）です。`);
  }

  const slotInfo = getValidatedHelperSlots(helper);
  if (!slotInfo.valid) {
    return emptyFail(
      `「${helper.name}」の稼働時間帯設定が無効です（${slotInfo.errors.join(' ')}）。`
    );
  }
  const slots = slotInfo.slots;
  const safeSettings = sanitizeSettings(settings);

  const stops: RouteStop[] = [];
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let totalCareMin = 0;
  let totalWaitMin = 0;
  let preferredCount = 0;
  let avoidCount = 0;
  let currentSlotIdx = 0;
  let prevVisit: Visit | null = null;
  let prevStop: RouteStop | null = null;

  for (let i = 0; i < visitIds.length; i++) {
    const visit = visitMap.get(visitIds[i]);
    if (!visit) {
      return emptyFail('訪問先データが見つかりません。', visitIds[i]);
    }

    if (!visit.location) {
      return emptyFail(`「${visit.clientLabel}」の地図ピンが未設定です。`, visit.id);
    }

    const reqStaff = getVisitRequiredStaff(visit);
    if (reqStaff === 1 && visit.requiredHelperId && visit.requiredHelperId !== helper.id) {
      return emptyFail(
        `「${visit.clientLabel}」は別の必須ヘルパーが指定されています。`,
        visit.id
      );
    }

    if (!matchesGenderRequirement(helper, visit)) {
      const prefLabel = GENDER_PREF_LABELS[getVisitPreferredGender(visit)];
      return emptyFail(
        `「${helper.name}」は希望性別（${prefLabel}）の条件を満たしていません。`,
        visit.id
      );
    }

    const missingSkills = getMissingSkills(helper, visit);
    if (missingSkills.length > 0) {
      return emptyFail(
        `「${helper.name}」は必須資格・スキル（${missingSkills.join('・')}）を満たしていません。`,
        visit.id
      );
    }

    const compat = getVisitCompatibility(visit, helper.id);
    if (compat === 'ng') {
      return emptyFail(
        `「${helper.name}」はNG担当（相性 × NG）に指定されています。`,
        visit.id
      );
    }

    const windowStart = parseTimeToMin(visit.windowStart);
    const windowEnd = parseTimeToMin(visit.windowEnd);
    const durationMin = Math.round(visit.durationMin);

    if (
      windowStart === null ||
      windowEnd === null ||
      windowStart >= windowEnd ||
      durationMin < 1 ||
      windowEnd - windowStart < durationMin
    ) {
      return emptyFail(
        `「${visit.clientLabel}」の希望時間または所要時間の設定が無効です。`,
        visit.id
      );
    }

    const fixedStart: number | undefined = fixedStartByVisitId?.get(visit.id);
    const lastStop: RouteStop | null = prevStop;
    const lastVisit: Visit | null = prevVisit;
    let placedStop: RouteStop | null = null;
    let placedSlotIdx: number = currentSlotIdx;

    // Option 1: continue inside the current shift slot (when there is a previous stop)
    if (lastStop && lastVisit && lastVisit.location) {
      const slot = slots[currentSlotIdx];
      const est = estimateTravel(
        lastVisit.location,
        visit.location,
        helper.travelMode,
        safeSettings
      );
      const departPrevMin: number = lastStop.serviceEndMin;
      const arrivalMin: number = departPrevMin + est.minutes;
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
        serviceStartMin >= slot.startMin &&
        serviceEndMin <= slot.endMin &&
        serviceEndMin <= windowEnd
      ) {
        placedStop = {
          visitId: visit.id,
          order: i + 1,
          departPrevMin,
          arrivalMin,
          serviceStartMin,
          serviceEndMin,
          travelFromPrevMin: est.minutes,
          distanceFromPrevKm: est.distanceKm,
          waitMin,
          fromBase: false,
          compatibility: compat,
          slotIndex: currentSlotIdx,
          afterBreak: false,
        };
      }
    }

    // Option 2: start inside the first available shift slot (strictly no travel during breaks!)
    if (!placedStop) {
      const startK: number = lastStop === null ? 0 : currentSlotIdx + 1;
      for (let k: number = startK; k < slots.length; k++) {
        const slot = slots[k];
        let travelMin = 0;
        let distanceKm = 0;
        let fromBase = false;

        if (helper.baseLocation) {
          const est = estimateTravel(
            helper.baseLocation,
            visit.location,
            helper.travelMode,
            safeSettings
          );
          travelMin = est.minutes;
          distanceKm = est.distanceKm;
          fromBase = true;
        } else if (lastVisit && lastVisit.location) {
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
          placedStop = {
            visitId: visit.id,
            order: i + 1,
            departPrevMin,
            arrivalMin,
            serviceStartMin,
            serviceEndMin,
            travelFromPrevMin: travelMin,
            distanceFromPrevKm: distanceKm,
            waitMin,
            fromBase,
            compatibility: compat,
            slotIndex: k,
            afterBreak: isAfterBreak,
            breakStartMin: isAfterBreak ? slots[currentSlotIdx].endMin : undefined,
            breakEndMin: isAfterBreak ? slot.startMin : undefined,
          };
          placedSlotIdx = k;
          break;
        }
      }
    }

    if (!placedStop) {
      if (fixedStart !== undefined) {
        return emptyFail(
          `2人介助の同時時刻（${formatMinToTime(fixedStart)}〜${formatMinToTime(
            fixedStart + durationMin
          )}）に収まりません。`,
          visit.id
        );
      }
      if (prevStop && prevVisit) {
        return emptyFail(
          `「${prevVisit.clientLabel}」（〜${formatMinToTime(
            prevStop.serviceEndMin
          )}）との重複、または休憩・中抜け時間帯と重なるため収まりません。`,
          visit.id
        );
      }
      return emptyFail(
        slots.length > 1
          ? `稼働時間帯（${formatTimeSlotsSummary(slots)}）に収まりません（休憩・中抜け時間は移動・訪問不可）。`
          : '希望時間または稼働時間に収まりません。',
        visit.id
      );
    }

    stops.push(placedStop);
    totalTravelMin += placedStop.travelFromPrevMin;
    totalDistanceKm += placedStop.distanceFromPrevKm;
    totalCareMin += durationMin;
    totalWaitMin += placedStop.waitMin;
    if (compat === 'preferred') preferredCount += 1;
    if (compat === 'avoid') avoidCount += 1;
    currentSlotIdx = placedSlotIdx;
    prevStop = placedStop;
    prevVisit = visit;
  }

  return {
    feasible: true,
    stops,
    totalTravelMin,
    totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
    totalCareMin,
    totalWaitMin,
    preferredCount,
    avoidCount,
  };
}

function isBetterMetric(
  aAvoid: number,
  aPref: number,
  aTravel: number,
  aDist: number,
  aWait: number,
  aCount: number,
  bAvoid: number,
  bPref: number,
  bTravel: number,
  bDist: number,
  bWait: number,
  bCount: number,
  distEpsilon = 0.001
): boolean {
  if (aAvoid !== bAvoid) return aAvoid < bAvoid;

  const aWeighted = aTravel - PREFERRED_BONUS_MIN * aPref;
  const bWeighted = bTravel - PREFERRED_BONUS_MIN * bPref;
  if (aWeighted !== bWeighted) return aWeighted < bWeighted;

  if (aTravel !== bTravel) return aTravel < bTravel;
  if (Math.abs(aDist - bDist) > distEpsilon) return aDist < bDist;
  if (aWait !== bWait) return aWait < bWait;
  return aCount < bCount;
}

interface InsertionResult {
  pos: number;
  eval: SequenceEvaluation;
  deltaAvoid: number;
  deltaPref: number;
  deltaTravel: number;
  deltaDist: number;
}

function findBestInsertion(
  helper: Helper,
  currentSeq: string[],
  visitId: string,
  visitMap: Map<string, Visit>,
  settings: TravelSettings,
  baseEval: SequenceEvaluation,
  fixedStartByVisitId?: ReadonlyMap<string, number>
): InsertionResult | null {
  let bestPos = -1;
  let bestEval: SequenceEvaluation | null = null;
  let bestDeltaAvoid = Infinity;
  let bestDeltaPref = -Infinity;
  let bestDeltaTravel = Infinity;
  let bestDeltaDist = Infinity;

  for (let pos = 0; pos <= currentSeq.length; pos++) {
    const candidate = [...currentSeq.slice(0, pos), visitId, ...currentSeq.slice(pos)];
    const evalRes = evaluateHelperSequence(
      helper,
      candidate,
      visitMap,
      settings,
      fixedStartByVisitId
    );
    if (!evalRes.feasible) continue;

    const deltaAvoid = evalRes.avoidCount - baseEval.avoidCount;
    const deltaPref = evalRes.preferredCount - baseEval.preferredCount;
    const deltaTravel = evalRes.totalTravelMin - baseEval.totalTravelMin;
    const deltaDist = evalRes.totalDistanceKm - baseEval.totalDistanceKm;

    if (
      bestEval === null ||
      isBetterMetric(
        deltaAvoid,
        deltaPref,
        deltaTravel,
        deltaDist,
        evalRes.totalWaitMin,
        pos,
        bestDeltaAvoid,
        bestDeltaPref,
        bestDeltaTravel,
        bestDeltaDist,
        bestEval.totalWaitMin,
        bestPos
      )
    ) {
      bestPos = pos;
      bestEval = evalRes;
      bestDeltaAvoid = deltaAvoid;
      bestDeltaPref = deltaPref;
      bestDeltaTravel = deltaTravel;
      bestDeltaDist = deltaDist;
    }
  }

  if (!bestEval) return null;
  return {
    pos: bestPos,
    eval: bestEval,
    deltaAvoid: bestDeltaAvoid,
    deltaPref: bestDeltaPref,
    deltaTravel: bestDeltaTravel,
    deltaDist: bestDeltaDist,
  };
}

function validateVisitBasic(visit: Visit, helperMap: Map<string, Helper>): string[] {
  const errors: string[] = [];
  if (!visit.location) {
    errors.push('地図ピンが未設定です。');
  }

  const startMin = parseTimeToMin(visit.windowStart);
  const endMin = parseTimeToMin(visit.windowEnd);
  if (startMin === null || endMin === null) {
    errors.push('希望時間帯の形式が正しくありません。');
  } else if (startMin >= endMin) {
    errors.push(`希望時間帯が逆転しています（${visit.windowStart}〜${visit.windowEnd}）。`);
  } else if (!Number.isFinite(visit.durationMin) || visit.durationMin < 1) {
    errors.push('所要時間は1分以上に設定してください。');
  } else if (endMin - startMin < visit.durationMin) {
    errors.push(
      `希望時間帯の幅（${endMin - startMin}分）が所要時間（${visit.durationMin}分）より短いです。`
    );
  }

  if (visit.requiredHelperId) {
    const req = helperMap.get(visit.requiredHelperId);
    if (!req) {
      errors.push('必須ヘルパーとして指定された担当者が登録一覧に存在しません。');
    } else if (getVisitCompatibility(visit, visit.requiredHelperId) === 'ng') {
      errors.push(`必須ヘルパー「${req.name}」が同時にNG担当（相性 × NG）にも指定されています。`);
    } else if (!matchesGenderRequirement(req, visit)) {
      errors.push(
        `必須ヘルパー「${req.name}」が希望性別（${GENDER_PREF_LABELS[getVisitPreferredGender(visit)]}）と一致していません。`
      );
    } else {
      const missing = getMissingSkills(req, visit);
      if (missing.length > 0) {
        errors.push(
          `必須ヘルパー「${req.name}」が必須資格・スキル（${missing.join('・')}）を満たしていません。`
        );
      }
    }
  }

  return errors;
}

function getEligibleHelpers(visit: Visit, helpers: Helper[]): Helper[] {
  const vStart = parseTimeToMin(visit.windowStart);
  const vEnd = parseTimeToMin(visit.windowEnd);
  if (vStart === null || vEnd === null) return [];
  const reqStaff = getVisitRequiredStaff(visit);

  return helpers.filter((helper) => {
    if (helper.working === false) return false;
    if (reqStaff === 1 && visit.requiredHelperId && helper.id !== visit.requiredHelperId) {
      return false;
    }
    if (getVisitCompatibility(visit, helper.id) === 'ng') return false;
    if (!matchesGenderRequirement(helper, visit)) return false;
    if (getMissingSkills(helper, visit).length > 0) return false;

    const slotInfo = getValidatedHelperSlots(helper);
    if (!slotInfo.valid) return false;

    return slotInfo.slots.some((slot) => {
      const overlapStart = Math.max(slot.startMin, vStart);
      const overlapEnd = Math.min(slot.endMin, vEnd);
      return overlapEnd - overlapStart >= visit.durationMin;
    });
  });
}

export function explainHelperConflict(
  helper: Helper,
  visit: Visit,
  stops: RouteStop[],
  visitMap: Map<string, Visit>,
  settings: TravelSettings,
  compact = false
): string {
  const vStart = parseTimeToMin(visit.windowStart)!;
  const vEnd = parseTimeToMin(visit.windowEnd)!;
  const reqStaff = getVisitRequiredStaff(visit);

  if (helper.working === false) {
    return compact
      ? `${helper.name}：お休み`
      : `「${helper.name}」：この日はお休み（非稼働）に設定されています。`;
  }
  if (reqStaff === 1 && visit.requiredHelperId && helper.id !== visit.requiredHelperId) {
    return compact
      ? `${helper.name}：別の必須担当指定`
      : `「${helper.name}」：別の必須ヘルパーが指定されています。`;
  }
  if (getVisitCompatibility(visit, helper.id) === 'ng') {
    return compact
      ? `${helper.name}：×NG指定`
      : `「${helper.name}」：NG担当（相性 × NG）に指定されています。`;
  }
  if (!matchesGenderRequirement(helper, visit)) {
    const prefLabel = GENDER_PREF_LABELS[getVisitPreferredGender(visit)];
    return compact
      ? `${helper.name}：性別不一致（${prefLabel}）`
      : `「${helper.name}」：希望性別（${prefLabel}）を満たしていません。`;
  }
  const missingSkills = getMissingSkills(helper, visit);
  if (missingSkills.length > 0) {
    return compact
      ? `${helper.name}：資格不足（${missingSkills.join('・')}）`
      : `「${helper.name}」：必須資格・スキル（${missingSkills.join('・')}）が不足しています。`;
  }

  const slotInfo = getValidatedHelperSlots(helper);
  if (!slotInfo.valid) {
    return compact
      ? `${helper.name}：稼働時間無効`
      : `「${helper.name}」：稼働時間帯の設定が無効です（${slotInfo.errors.join(' ')}）。`;
  }

  const slots = slotInfo.slots;
  const slotsLabel = formatTimeSlotsSummary(slots);
  const fitsAnySlotRaw = slots.some((slot) => {
    const overlapStart = Math.max(slot.startMin, vStart);
    const overlapEnd = Math.min(slot.endMin, vEnd);
    return overlapEnd - overlapStart >= visit.durationMin;
  });

  if (!fitsAnySlotRaw) {
    return compact
      ? `${helper.name}：${slots.length > 1 ? '休憩・中抜けまたは稼働時間外' : '稼働時間外'}`
      : slots.length > 1
      ? `「${helper.name}」：休憩・中抜け時間帯と重なるか稼働時間外です（希望 ${visit.windowStart}〜${visit.windowEnd}・${visit.durationMin}分 に対し、稼働 ${slotsLabel}）。`
      : `「${helper.name}」：稼働時間外です（希望 ${visit.windowStart}〜${visit.windowEnd}・${visit.durationMin}分 に対し、稼働 ${slotsLabel}）。`;
  }

  if (visit.location && helper.baseLocation) {
    const solo = estimateTravel(helper.baseLocation, visit.location, helper.travelMode, settings);
    const fitsAnySlotWithTravel = slots.some((slot) => {
      const soloStart = Math.max(slot.startMin + solo.minutes, vStart);
      return soloStart + visit.durationMin <= vEnd && soloStart + visit.durationMin <= slot.endMin;
    });
    if (!fitsAnySlotWithTravel) {
      return compact
        ? `${helper.name}：移動を含めると枠内に収まらず`
        : `「${helper.name}」：出発拠点からの移動時間（約${solo.minutes}分）を含めると、希望時間（${visit.windowStart}〜${visit.windowEnd}）または稼働枠（${slotsLabel}）内に完了できません（休憩・中抜け中は移動不可）。`;
    }
  }

  if (visit.location) {
    for (const stop of stops) {
      const assigned = visitMap.get(stop.visitId);
      if (!assigned || !assigned.location) continue;
      const moveAfter = estimateTravel(
        assigned.location,
        visit.location,
        helper.travelMode,
        settings
      );
      const moveBefore = estimateTravel(
        visit.location,
        assigned.location,
        helper.travelMode,
        settings
      );

      const canGoBefore = vStart + visit.durationMin + moveBefore.minutes <= stop.serviceStartMin;
      const canGoAfter = stop.serviceEndMin + moveAfter.minutes + visit.durationMin <= vEnd;
      if (!canGoBefore && !canGoAfter) {
        return compact
          ? `${helper.name}：「${assigned.clientLabel}」と時間重複`
          : `「${helper.name}」：「${assigned.clientLabel}」（${formatMinToTime(
              stop.serviceStartMin
            )}〜${formatMinToTime(stop.serviceEndMin)}）および移動時間（約${Math.max(
              moveBefore.minutes,
              moveAfter.minutes
            )}分）と重複します。`;
      }
    }
  }

  return compact
    ? `${helper.name}：時間制約で割当不可`
    : `「${helper.name}」：他の訪問予定・移動時間・休憩枠を合わせると、希望時間内に組み込めませんでした。`;
}

function buildSuggestion(visit: Visit, helpers: Helper[], reasons: string[]): string {
  if (helpers.length === 0) {
    return '先に「ヘルパー」タブから担当者を登録してください。';
  }
  if (!visit.location) {
    return '「訪問先」タブでこの案件を開き、地図上で位置ピンを設定してください。';
  }
  const joined = reasons.join(' ');
  if (joined.includes('2人介助')) {
    return '条件を満たす稼働ヘルパーを2名以上確保する、希望時間に幅を持たせる、または必要に応じて手動で調整してください。';
  }
  if (joined.includes('希望性別')) {
    return 'ヘルパーの性別設定を確認するか、希望性別の指定を見直してください。';
  }
  if (joined.includes('必須資格・スキル')) {
    const reqSkills = getVisitRequiredSkills(visit);
    return `必須資格・スキル（${reqSkills.join('・')}）を持つヘルパーを出勤にするか、スキル設定を見直してください。`;
  }
  if (joined.includes('逆転') || joined.includes('短いです') || joined.includes('正しくありません')) {
    return '希望時間帯と所要時間を見直してください。';
  }
  if (joined.includes('NG担当') && joined.includes('必須')) {
    return '必須ヘルパーまたは相性「× NG」の指定を修正してください。';
  }
  if (joined.includes('お休み')) {
    return 'この日のヘルパー稼働を「出勤」に切り替えるか、別の稼働ヘルパーをご確認ください。';
  }
  if (joined.includes('休憩・中抜け')) {
    return '休憩・中抜け時間を避けた希望時間帯に調整するか、稼働枠を変更してください。';
  }
  if (joined.includes('稼働時間外')) {
    return 'ヘルパーの稼働時間を広げるか、希望時間帯を調整してください。';
  }
  if (joined.includes('重複')) {
    return '希望時間帯に少し幅を持たせるか、稼働可能なヘルパーを増やすと割り当てやすくなります。';
  }
  return '希望時間帯の幅を広げる、所要時間を調整する、またはヘルパーの追加・制約見直しをご検討ください。';
}

interface PairPlanResult {
  hA: Helper;
  insA: InsertionResult;
  hB: Helper;
  insB: InsertionResult;
  startMin: number;
}

/**
 * Finds the best synchronized pair of distinct eligible helpers for a 2-person care visit.
 * Precomputes each helper's feasible earliest start before testing pair combinations for speed.
 */
function findBestPairInsertion(
  visit: Visit,
  eligible: Helper[],
  seqMap: Map<string, string[]>,
  evalMap: Map<string, SequenceEvaluation>,
  visitMap: Map<string, Visit>,
  settings: TravelSettings,
  fixedStartByVisitId: ReadonlyMap<string, number>,
  startMs: number
): { plan: PairPlanResult | null; soloCapableCount: number } {
  const vStart = parseTimeToMin(visit.windowStart) ?? 0;
  const vEnd = parseTimeToMin(visit.windowEnd) ?? 0;
  const durationMin = Math.round(visit.durationMin);
  const latestStart = vEnd - durationMin;

  const soloBestByHelper = new Map<string, InsertionResult>();
  const helperSlotStarts: number[] = [];

  for (const h of eligible) {
    const seq = seqMap.get(h.id) ?? [];
    const baseEval = evalMap.get(h.id)!;
    const solo = findBestInsertion(h, seq, visit.id, visitMap, settings, baseEval, fixedStartByVisitId);
    if (solo) {
      soloBestByHelper.set(h.id, solo);
    }
    const slotInfo = getValidatedHelperSlots(h);
    if (slotInfo.valid) {
      for (const s of slotInfo.slots) {
        if (s.startMin >= vStart && s.startMin <= latestStart) {
          helperSlotStarts.push(s.startMin);
        }
      }
    }
  }

  const soloCapableHelpers = eligible.filter((h) => soloBestByHelper.has(h.id));
  if (soloCapableHelpers.length < 2) {
    return { plan: null, soloCapableCount: soloCapableHelpers.length };
  }

  let bestPlan: PairPlanResult | null = null;
  let bestDeltaAvoid = Infinity;
  let bestDeltaPref = -Infinity;
  let bestDeltaTravel = Infinity;
  let bestDeltaDist = Infinity;
  let bestWait = Infinity;
  let bestSeqSum = Infinity;

  const tempFixed = new Map<string, number>(fixedStartByVisitId);

  for (let i = 0; i < soloCapableHelpers.length; i++) {
    if (Date.now() - startMs > TIME_LIMIT_MS) break;
    const hA = soloCapableHelpers[i];
    const seqA = seqMap.get(hA.id) ?? [];
    const baseA = evalMap.get(hA.id)!;
    const soloA = soloBestByHelper.get(hA.id)!;
    const stopA = soloA.eval.stops.find((s) => s.visitId === visit.id);
    if (!stopA) continue;

    for (let j = i + 1; j < soloCapableHelpers.length; j++) {
      if (Date.now() - startMs > TIME_LIMIT_MS) break;
      const hB = soloCapableHelpers[j];
      if (
        visit.requiredHelperId &&
        hA.id !== visit.requiredHelperId &&
        hB.id !== visit.requiredHelperId
      ) {
        continue;
      }

      const seqB = seqMap.get(hB.id) ?? [];
      const baseB = evalMap.get(hB.id)!;
      const soloB = soloBestByHelper.get(hB.id)!;
      const stopB = soloB.eval.stops.find((s) => s.visitId === visit.id);
      if (!stopB) continue;

      // Candidate synchronized start times (bounded for mobile speed)
      const candSet = new Set<number>();
      const t0 = Math.max(stopA.serviceStartMin, stopB.serviceStartMin);
      if (t0 >= vStart && t0 <= latestStart) candSet.add(t0);
      if (stopA.serviceStartMin >= vStart && stopA.serviceStartMin <= latestStart) {
        candSet.add(stopA.serviceStartMin);
      }
      if (stopB.serviceStartMin >= vStart && stopB.serviceStartMin <= latestStart) {
        candSet.add(stopB.serviceStartMin);
      }
      for (const sMin of helperSlotStarts) {
        if (sMin >= vStart && sMin <= latestStart) candSet.add(sMin);
      }
      for (let t = Math.max(vStart, Math.ceil(vStart / 15) * 15); t <= latestStart && candSet.size < 12; t += 15) {
        candSet.add(t);
      }

      const candidateStarts = Array.from(candSet).sort((a, b) => a - b);

      for (const startMin of candidateStarts) {
        tempFixed.set(visit.id, startMin);
        const insA = findBestInsertion(hA, seqA, visit.id, visitMap, settings, baseA, tempFixed);
        if (!insA) continue;
        const insB = findBestInsertion(hB, seqB, visit.id, visitMap, settings, baseB, tempFixed);
        if (!insB) continue;

        const deltaAvoid = insA.deltaAvoid + insB.deltaAvoid;
        const deltaPref = insA.deltaPref + insB.deltaPref;
        const deltaTravel = insA.deltaTravel + insB.deltaTravel;
        const deltaDist = insA.deltaDist + insB.deltaDist;
        const totalWait = insA.eval.totalWaitMin + insB.eval.totalWaitMin;
        const seqSum = seqA.length + seqB.length;

        if (
          !bestPlan ||
          isBetterMetric(
            deltaAvoid,
            deltaPref,
            deltaTravel,
            deltaDist,
            totalWait,
            seqSum,
            bestDeltaAvoid,
            bestDeltaPref,
            bestDeltaTravel,
            bestDeltaDist,
            bestWait,
            bestSeqSum
          )
        ) {
          bestPlan = { hA, insA, hB, insB, startMin };
          bestDeltaAvoid = deltaAvoid;
          bestDeltaPref = deltaPref;
          bestDeltaTravel = deltaTravel;
          bestDeltaDist = deltaDist;
          bestWait = totalWait;
          bestSeqSum = seqSum;
          break; // Earliest valid synchronized start for this pair is already found
        }
      }
    }
  }

  tempFixed.delete(visit.id);
  return { plan: bestPlan, soloCapableCount: soloCapableHelpers.length };
}

/**
 * Generates an optimized daily route plan completely in the browser,
 * respecting multi-slot shifts (mid-day breaks), time windows, required helper,
 * gender preferences, required skills, synchronized 2-person care, and 4-level compatibility.
 */
export function computeRoutePlan(
  helpers: Helper[],
  visits: Visit[],
  settings: TravelSettings
): RoutePlanResult {
  const safeSettings = sanitizeSettings(settings);
  const startMs = Date.now();
  const warnings: string[] = [];

  const helperMap = new Map<string, Helper>(helpers.map((h) => [h.id, h]));
  const visitMap = new Map<string, Visit>(visits.map((v) => [v.id, v]));
  const fixedStartByVisitId = new Map<string, number>();

  helpers.forEach((h) => {
    if (h.working === false) return;
    const slotInfo = getValidatedHelperSlots(h);
    if (!slotInfo.valid) {
      warnings.push(
        `「${h.name}」の稼働時間帯が無効なため、ルート候補から除外しました（${slotInfo.errors.join(' ')}）。`
      );
    } else if (!h.baseLocation) {
      warnings.push(
        `「${h.name}」の出発拠点ピンが未設定のため、1件目（および休憩後1件目）までの移動時間は0分として計算しました。`
      );
    }
  });

  const unassignedMap = new Map<string, UnassignedVisit>();
  const routableVisits: Visit[] = [];
  const eligibleMap = new Map<string, Helper[]>();

  for (const visit of visits) {
    const reqStaff = getVisitRequiredStaff(visit);
    const basicErrors = validateVisitBasic(visit, helperMap);
    if (basicErrors.length > 0) {
      unassignedMap.set(visit.id, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons: basicErrors,
        suggestion: buildSuggestion(visit, helpers, basicErrors),
        requiredStaff: reqStaff === 2 ? 2 : undefined,
        shortfallCount: reqStaff === 2 ? 2 : undefined,
      });
      continue;
    }

    const eligible = getEligibleHelpers(visit, helpers);

    if (reqStaff === 2) {
      const missingReqForPair =
        Boolean(visit.requiredHelperId) &&
        !eligible.some((h) => h.id === visit.requiredHelperId);

      if (eligible.length < 2 || missingReqForPair) {
        const shortfallCount = eligible.length === 1 && !missingReqForPair ? 1 : 2;
        const header =
          eligible.length === 1 && !missingReqForPair
            ? `2人介助：あと1名不足しています（条件を満たす稼働候補は「${eligible[0].name}」の1名のみ）。`
            : missingReqForPair
            ? '2人介助：必須ヘルパーが稼働・性別・資格・相性条件を満たしていません。'
            : '2人介助：条件を満たす稼働ヘルパーを2名確保できませんでした。';
        const perHelperReasons =
          helpers.length === 0
            ? []
            : helpers.map((h) => explainHelperConflict(h, visit, [], visitMap, safeSettings));
        const reasons = [header, ...perHelperReasons];
        unassignedMap.set(visit.id, {
          visitId: visit.id,
          clientLabel: visit.clientLabel,
          reasons,
          suggestion: buildSuggestion(visit, helpers, reasons),
          requiredStaff: 2,
          shortfallCount,
        });
        continue;
      }
    } else if (eligible.length === 0) {
      const reasons =
        helpers.length === 0
          ? ['ヘルパーが登録されていません。']
          : helpers.map((h) => explainHelperConflict(h, visit, [], visitMap, safeSettings));
      unassignedMap.set(visit.id, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons,
        suggestion: buildSuggestion(visit, helpers, reasons),
      });
      continue;
    }

    eligibleMap.set(visit.id, eligible);
    routableVisits.push(visit);
  }

  routableVisits.sort((a, b) => {
    const aTwo = getVisitRequiredStaff(a) === 2 ? 0 : 1;
    const bTwo = getVisitRequiredStaff(b) === 2 ? 0 : 1;
    if (aTwo !== bTwo) return aTwo - bTwo;

    const aReq = a.requiredHelperId ? 0 : 1;
    const bReq = b.requiredHelperId ? 0 : 1;
    if (aReq !== bReq) return aReq - bReq;

    const aEligList = eligibleMap.get(a.id) ?? [];
    const bEligList = eligibleMap.get(b.id) ?? [];

    const aNonAvoid = aEligList.filter((h) => getVisitCompatibility(a, h.id) !== 'avoid').length;
    const bNonAvoid = bEligList.filter((h) => getVisitCompatibility(b, h.id) !== 'avoid').length;
    if (aNonAvoid !== bNonAvoid) return aNonAvoid - bNonAvoid;

    if (aEligList.length !== bEligList.length) return aEligList.length - bEligList.length;

    const aStart = parseTimeToMin(a.windowStart) ?? 0;
    const aEnd = parseTimeToMin(a.windowEnd) ?? 0;
    const bStart = parseTimeToMin(b.windowStart) ?? 0;
    const bEnd = parseTimeToMin(b.windowEnd) ?? 0;
    const aSlack = aEnd - aStart - a.durationMin;
    const bSlack = bEnd - bStart - b.durationMin;
    if (aSlack !== bSlack) return aSlack - bSlack;

    if (aStart !== bStart) return aStart - bStart;
    return b.durationMin - a.durationMin;
  });

  const seqMap = new Map<string, string[]>();
  const evalMap = new Map<string, SequenceEvaluation>();

  helpers.forEach((h) => {
    const validShift = h.working !== false && getValidatedHelperSlots(h).valid;
    seqMap.set(h.id, []);
    evalMap.set(h.id, {
      feasible: validShift,
      stops: [],
      totalTravelMin: 0,
      totalDistanceKm: 0,
      totalCareMin: 0,
      totalWaitMin: 0,
      preferredCount: 0,
      avoidCount: 0,
    });
  });

  let pendingUnassignedIds: string[] = [];

  for (const visit of routableVisits) {
    const eligible = eligibleMap.get(visit.id) || [];

    if (getVisitRequiredStaff(visit) === 2) {
      const { plan, soloCapableCount } = findBestPairInsertion(
        visit,
        eligible,
        seqMap,
        evalMap,
        visitMap,
        safeSettings,
        fixedStartByVisitId,
        startMs
      );
      if (plan) {
        const seqA = seqMap.get(plan.hA.id)!;
        const seqB = seqMap.get(plan.hB.id)!;
        seqMap.set(plan.hA.id, [
          ...seqA.slice(0, plan.insA.pos),
          visit.id,
          ...seqA.slice(plan.insA.pos),
        ]);
        evalMap.set(plan.hA.id, plan.insA.eval);
        seqMap.set(plan.hB.id, [
          ...seqB.slice(0, plan.insB.pos),
          visit.id,
          ...seqB.slice(plan.insB.pos),
        ]);
        evalMap.set(plan.hB.id, plan.insB.eval);
        fixedStartByVisitId.set(visit.id, plan.startMin);
      } else {
        const shortfall = soloCapableCount >= 1 ? 1 : 2;
        const header =
          shortfall === 1
            ? '2人介助：あと1名不足しています（同時刻に2名そろって配置できる組み合わせがありません）。'
            : '2人介助：2名とも確保できませんでした（同時刻に配置できる組み合わせがありません）。';
        const reasons = [
          header,
          ...eligible.map((helper) =>
            explainHelperConflict(
              helper,
              visit,
              evalMap.get(helper.id)?.stops || [],
              visitMap,
              safeSettings
            )
          ),
        ];
        unassignedMap.set(visit.id, {
          visitId: visit.id,
          clientLabel: visit.clientLabel,
          reasons,
          suggestion: buildSuggestion(visit, helpers, reasons),
          requiredStaff: 2,
          shortfallCount: shortfall,
        });
      }
      continue;
    }

    let bestHelper: Helper | null = null;
    let bestInsert: InsertionResult | null = null;

    for (const helper of eligible) {
      const seq = seqMap.get(helper.id)!;
      const baseEval = evalMap.get(helper.id)!;
      const ins = findBestInsertion(
        helper,
        seq,
        visit.id,
        visitMap,
        safeSettings,
        baseEval,
        fixedStartByVisitId
      );
      if (!ins) continue;

      const bestSeqLen = bestHelper ? seqMap.get(bestHelper.id)!.length : Infinity;
      if (
        bestInsert === null ||
        isBetterMetric(
          ins.deltaAvoid,
          ins.deltaPref,
          ins.deltaTravel,
          ins.deltaDist,
          ins.eval.totalWaitMin,
          seq.length,
          bestInsert.deltaAvoid,
          bestInsert.deltaPref,
          bestInsert.deltaTravel,
          bestInsert.deltaDist,
          bestInsert.eval.totalWaitMin,
          bestSeqLen
        )
      ) {
        bestHelper = helper;
        bestInsert = ins;
      }
    }

    if (bestHelper && bestInsert) {
      const seq = seqMap.get(bestHelper.id)!;
      seqMap.set(bestHelper.id, [
        ...seq.slice(0, bestInsert.pos),
        visit.id,
        ...seq.slice(bestInsert.pos),
      ]);
      evalMap.set(bestHelper.id, bestInsert.eval);
    } else {
      pendingUnassignedIds.push(visit.id);
    }
  }

  const tryEjectionRescue = () => {
    const stillUnassigned: string[] = [];

    for (const uId of pendingUnassignedIds) {
      if (Date.now() - startMs > TIME_LIMIT_MS) {
        stillUnassigned.push(uId);
        continue;
      }
      const uEligible = eligibleMap.get(uId) || [];
      let rescued = false;

      let bestDirectHelper: Helper | null = null;
      let bestDirectIns: InsertionResult | null = null;
      for (const h of uEligible) {
        const seq = seqMap.get(h.id)!;
        const baseEval = evalMap.get(h.id)!;
        const direct = findBestInsertion(
          h,
          seq,
          uId,
          visitMap,
          safeSettings,
          baseEval,
          fixedStartByVisitId
        );
        if (!direct) continue;
        const bestLen = bestDirectHelper ? seqMap.get(bestDirectHelper.id)!.length : Infinity;
        if (
          !bestDirectIns ||
          isBetterMetric(
            direct.deltaAvoid,
            direct.deltaPref,
            direct.deltaTravel,
            direct.deltaDist,
            direct.eval.totalWaitMin,
            seq.length,
            bestDirectIns.deltaAvoid,
            bestDirectIns.deltaPref,
            bestDirectIns.deltaTravel,
            bestDirectIns.deltaDist,
            bestDirectIns.eval.totalWaitMin,
            bestLen
          )
        ) {
          bestDirectHelper = h;
          bestDirectIns = direct;
        }
      }
      if (bestDirectHelper && bestDirectIns) {
        const seq = seqMap.get(bestDirectHelper.id)!;
        seqMap.set(bestDirectHelper.id, [
          ...seq.slice(0, bestDirectIns.pos),
          uId,
          ...seq.slice(bestDirectIns.pos),
        ]);
        evalMap.set(bestDirectHelper.id, bestDirectIns.eval);
        rescued = true;
      }
      if (rescued) continue;

      let bestPlan: {
        hA: Helper;
        newSeqA: string[];
        evalA: SequenceEvaluation;
        hB: Helper;
        newSeqB: string[];
        evalB: SequenceEvaluation;
        deltaAvoid: number;
        deltaPref: number;
        deltaTravel: number;
        deltaDist: number;
      } | null = null;

      for (const hA of uEligible) {
        if (Date.now() - startMs > TIME_LIMIT_MS) break;
        const seqA = seqMap.get(hA.id)!;
        const baseEvalA = evalMap.get(hA.id)!;

        for (let idx = 0; idx < seqA.length; idx++) {
          const blockingId = seqA[idx];
          const blockingVisit = visitMap.get(blockingId);
          // Never eject 2-person synchronized visits during single-visit rescue
          if (!blockingVisit || getVisitRequiredStaff(blockingVisit) === 2) continue;

          const bEligible = (eligibleMap.get(blockingId) || []).filter((h) => h.id !== hA.id);
          if (bEligible.length === 0) continue;

          const seqAWithoutB = [...seqA.slice(0, idx), ...seqA.slice(idx + 1)];
          const evalAWithoutB = evaluateHelperSequence(
            hA,
            seqAWithoutB,
            visitMap,
            safeSettings,
            fixedStartByVisitId
          );
          if (!evalAWithoutB.feasible) continue;

          const insU = findBestInsertion(
            hA,
            seqAWithoutB,
            uId,
            visitMap,
            safeSettings,
            evalAWithoutB,
            fixedStartByVisitId
          );
          if (!insU) continue;

          for (const hB of bEligible) {
            const seqB = seqMap.get(hB.id)!;
            const baseEvalB = evalMap.get(hB.id)!;
            const insB = findBestInsertion(
              hB,
              seqB,
              blockingId,
              visitMap,
              safeSettings,
              baseEvalB,
              fixedStartByVisitId
            );
            if (!insB) continue;

            const deltaAvoid =
              insU.eval.avoidCount +
              insB.eval.avoidCount -
              (baseEvalA.avoidCount + baseEvalB.avoidCount);
            const deltaPref =
              insU.eval.preferredCount +
              insB.eval.preferredCount -
              (baseEvalA.preferredCount + baseEvalB.preferredCount);
            const deltaTravel =
              insU.eval.totalTravelMin +
              insB.eval.totalTravelMin -
              (baseEvalA.totalTravelMin + baseEvalB.totalTravelMin);
            const deltaDist =
              insU.eval.totalDistanceKm +
              insB.eval.totalDistanceKm -
              (baseEvalA.totalDistanceKm + baseEvalB.totalDistanceKm);

            if (
              !bestPlan ||
              isBetterMetric(
                deltaAvoid,
                deltaPref,
                deltaTravel,
                deltaDist,
                0,
                0,
                bestPlan.deltaAvoid,
                bestPlan.deltaPref,
                bestPlan.deltaTravel,
                bestPlan.deltaDist,
                0,
                0
              )
            ) {
              bestPlan = {
                hA,
                newSeqA: [
                  ...seqAWithoutB.slice(0, insU.pos),
                  uId,
                  ...seqAWithoutB.slice(insU.pos),
                ],
                evalA: insU.eval,
                hB,
                newSeqB: [...seqB.slice(0, insB.pos), blockingId, ...seqB.slice(insB.pos)],
                evalB: insB.eval,
                deltaAvoid,
                deltaPref,
                deltaTravel,
                deltaDist,
              };
            }
          }
        }
      }

      if (bestPlan) {
        seqMap.set(bestPlan.hA.id, bestPlan.newSeqA);
        evalMap.set(bestPlan.hA.id, bestPlan.evalA);
        seqMap.set(bestPlan.hB.id, bestPlan.newSeqB);
        evalMap.set(bestPlan.hB.id, bestPlan.evalB);
      } else {
        stillUnassigned.push(uId);
      }
    }

    pendingUnassignedIds = stillUnassigned;
  };

  tryEjectionRescue();

  let passes = 0;
  let improved = true;

  while (improved && passes < MAX_LOCAL_SEARCH_PASSES && Date.now() - startMs < TIME_LIMIT_MS) {
    improved = false;
    passes += 1;

    // 4a. Intra-route relocate
    for (const helper of helpers) {
      if (!evalMap.get(helper.id)?.feasible) continue;
      if (Date.now() - startMs >= TIME_LIMIT_MS) break;
      const seq = seqMap.get(helper.id)!;
      if (seq.length < 2) continue;
      let curEval = evalMap.get(helper.id)!;

      for (let i = 0; i < seq.length; i++) {
        const vId = seq[i];
        const without = [...seq.slice(0, i), ...seq.slice(i + 1)];
        for (let j = 0; j <= without.length; j++) {
          if (j === i) continue;
          const cand = [...without.slice(0, j), vId, ...without.slice(j)];
          const candEval = evaluateHelperSequence(
            helper,
            cand,
            visitMap,
            safeSettings,
            fixedStartByVisitId
          );
          if (
            candEval.feasible &&
            isBetterMetric(
              candEval.avoidCount,
              candEval.preferredCount,
              candEval.totalTravelMin,
              candEval.totalDistanceKm,
              candEval.totalWaitMin,
              0,
              curEval.avoidCount,
              curEval.preferredCount,
              curEval.totalTravelMin,
              curEval.totalDistanceKm,
              curEval.totalWaitMin,
              0,
              0.01
            )
          ) {
            seqMap.set(helper.id, cand);
            evalMap.set(helper.id, candEval);
            curEval = candEval;
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
      if (improved) break;
    }
    if (improved) continue;

    // 4b. Inter-route relocate (single-person visits only to preserve 2-person synchronization)
    for (const hFrom of helpers) {
      if (!evalMap.get(hFrom.id)?.feasible) continue;
      if (Date.now() - startMs >= TIME_LIMIT_MS) break;
      const seqFrom = seqMap.get(hFrom.id)!;
      const evalFrom = evalMap.get(hFrom.id)!;

      for (let i = 0; i < seqFrom.length; i++) {
        const vId = seqFrom[i];
        const visitObj = visitMap.get(vId);
        if (!visitObj || getVisitRequiredStaff(visitObj) === 2) continue;

        const vElig = eligibleMap.get(vId) || [];
        const seqFromWithout = [...seqFrom.slice(0, i), ...seqFrom.slice(i + 1)];
        const evalFromWithout = evaluateHelperSequence(
          hFrom,
          seqFromWithout,
          visitMap,
          safeSettings,
          fixedStartByVisitId
        );
        if (!evalFromWithout.feasible) continue;

        for (const hTo of vElig) {
          if (hTo.id === hFrom.id) continue;
          const seqTo = seqMap.get(hTo.id)!;
          const evalTo = evalMap.get(hTo.id)!;
          const ins = findBestInsertion(
            hTo,
            seqTo,
            vId,
            visitMap,
            safeSettings,
            evalTo,
            fixedStartByVisitId
          );
          if (!ins) continue;

          if (
            isBetterMetric(
              evalFromWithout.avoidCount + ins.eval.avoidCount,
              evalFromWithout.preferredCount + ins.eval.preferredCount,
              evalFromWithout.totalTravelMin + ins.eval.totalTravelMin,
              evalFromWithout.totalDistanceKm + ins.eval.totalDistanceKm,
              0,
              0,
              evalFrom.avoidCount + evalTo.avoidCount,
              evalFrom.preferredCount + evalTo.preferredCount,
              evalFrom.totalTravelMin + evalTo.totalTravelMin,
              evalFrom.totalDistanceKm + evalTo.totalDistanceKm,
              0,
              0,
              0.01
            )
          ) {
            seqMap.set(hFrom.id, seqFromWithout);
            evalMap.set(hFrom.id, evalFromWithout);
            seqMap.set(hTo.id, [...seqTo.slice(0, ins.pos), vId, ...seqTo.slice(ins.pos)]);
            evalMap.set(hTo.id, ins.eval);
            improved = true;
            break;
          }
        }
        if (improved) break;
      }
      if (improved) break;
    }
    if (improved) continue;

    // 4c. Inter-route swap (1-1, single-person visits only)
    for (let a = 0; a < helpers.length; a++) {
      const hA = helpers[a];
      if (!evalMap.get(hA.id)?.feasible) continue;
      if (Date.now() - startMs >= TIME_LIMIT_MS) break;
      const seqA = seqMap.get(hA.id)!;
      const evalA = evalMap.get(hA.id)!;

      for (let b = a + 1; b < helpers.length; b++) {
        const hB = helpers[b];
        if (!evalMap.get(hB.id)?.feasible) continue;
        const seqB = seqMap.get(hB.id)!;
        const evalB = evalMap.get(hB.id)!;

        for (let i = 0; i < seqA.length; i++) {
          const vA = seqA[i];
          const vAObj = visitMap.get(vA);
          if (!vAObj || getVisitRequiredStaff(vAObj) === 2) continue;
          if (!(eligibleMap.get(vA) || []).some((h) => h.id === hB.id)) continue;

          for (let j = 0; j < seqB.length; j++) {
            const vB = seqB[j];
            const vBObj = visitMap.get(vB);
            if (!vBObj || getVisitRequiredStaff(vBObj) === 2) continue;
            if (!(eligibleMap.get(vB) || []).some((h) => h.id === hA.id)) continue;

            const candA = [...seqA];
            candA[i] = vB;
            const candB = [...seqB];
            candB[j] = vA;

            const resA = evaluateHelperSequence(
              hA,
              candA,
              visitMap,
              safeSettings,
              fixedStartByVisitId
            );
            if (!resA.feasible) continue;
            const resB = evaluateHelperSequence(
              hB,
              candB,
              visitMap,
              safeSettings,
              fixedStartByVisitId
            );
            if (!resB.feasible) continue;

            if (
              isBetterMetric(
                resA.avoidCount + resB.avoidCount,
                resA.preferredCount + resB.preferredCount,
                resA.totalTravelMin + resB.totalTravelMin,
                resA.totalDistanceKm + resB.totalDistanceKm,
                0,
                0,
                evalA.avoidCount + evalB.avoidCount,
                evalA.preferredCount + evalB.preferredCount,
                evalA.totalTravelMin + evalB.totalTravelMin,
                evalA.totalDistanceKm + evalB.totalDistanceKm,
                0,
                0,
                0.01
              )
            ) {
              seqMap.set(hA.id, candA);
              evalMap.set(hA.id, resA);
              seqMap.set(hB.id, candB);
              evalMap.set(hB.id, resB);
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
        if (improved) break;
      }
      if (improved) break;
    }
  }

  if (pendingUnassignedIds.length > 0 && Date.now() - startMs < TIME_LIMIT_MS) {
    tryEjectionRescue();
  }

  for (const uId of pendingUnassignedIds) {
    const visit = visitMap.get(uId);
    if (!visit) continue;
    const eligible = eligibleMap.get(uId) || [];
    const reasons = eligible.map((helper) =>
      explainHelperConflict(
        helper,
        visit,
        evalMap.get(helper.id)?.stops || [],
        visitMap,
        safeSettings
      )
    );
    unassignedMap.set(uId, {
      visitId: visit.id,
      clientLabel: visit.clientLabel,
      reasons: reasons.length > 0 ? reasons : ['条件を満たすヘルパーが見つかりませんでした。'],
      suggestion: buildSuggestion(visit, helpers, reasons),
    });
  }

  // Map visitId -> assigned helperIds (for 2-person pairing & unique assignedCount)
  const visitHelpersMap = new Map<string, string[]>();
  for (const helper of helpers) {
    const evalRes = evalMap.get(helper.id)!;
    for (const stop of evalRes.stops) {
      const list = visitHelpersMap.get(stop.visitId) ?? [];
      if (!list.includes(helper.id)) list.push(helper.id);
      visitHelpersMap.set(stop.visitId, list);
    }
  }

  let avoidAssignedCount = 0;
  let preferredAssignedCount = 0;

  const routes: HelperRoute[] = helpers.map((helper) => {
    const evalRes = evalMap.get(helper.id)!;
    const stops: RouteStop[] = evalRes.stops.map((stop) => {
      if (stop.compatibility === 'preferred') preferredAssignedCount += 1;
      let nextStop: RouteStop = stop;

      const visit = visitMap.get(stop.visitId);
      if (visit && getVisitRequiredStaff(visit) === 2) {
        const partnerIds = (visitHelpersMap.get(stop.visitId) ?? []).filter(
          (id) => id !== helper.id
        );
        nextStop = {
          ...nextStop,
          requiredStaff: 2,
          partnerHelperIds: partnerIds,
        };
      }

      if (stop.compatibility === 'avoid') {
        avoidAssignedCount += 1;
        let note = '他候補が対応不可のため割り当てました。';
        if (visit) {
          const others = helpers.filter((h) => h.id !== helper.id);
          if (others.length === 0) {
            note = '他に登録されているヘルパーがいないため割り当てました。';
          } else {
            const detail = others.map((other) =>
              explainHelperConflict(
                other,
                visit,
                evalMap.get(other.id)?.stops || [],
                visitMap,
                safeSettings,
                true
              )
            );
            note = `他候補が対応不可のため割当（${detail.join('／')}）`;
          }
        }
        nextStop = { ...nextStop, compatibilityNote: note };
      }

      return nextStop;
    });

    return {
      helperId: helper.id,
      stops,
      totalTravelMin: evalRes.totalTravelMin,
      totalDistanceKm: Math.round(evalRes.totalDistanceKm * 100) / 100,
      totalCareMin: evalRes.totalCareMin,
      totalWaitMin: evalRes.totalWaitMin,
    };
  });

  const totalTravelMin = routes.reduce((sum, r) => sum + r.totalTravelMin, 0);
  const totalDistanceKm =
    Math.round(routes.reduce((sum, r) => sum + r.totalDistanceKm, 0) * 100) / 100;

  let assignedCount = 0;
  for (const visit of visits) {
    const count = (visitHelpersMap.get(visit.id) ?? []).length;
    if (count >= getVisitRequiredStaff(visit)) {
      assignedCount += 1;
    }
  }

  const now = new Date();
  const calculatedAt = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  return {
    calculatedAt,
    routes,
    unassigned: Array.from(unassignedMap.values()),
    warnings,
    totalVisits: visits.length,
    assignedCount,
    totalTravelMin,
    totalDistanceKm,
    avoidAssignedCount,
    preferredAssignedCount,
  };
}
