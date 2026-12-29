import {
  getVisitCompatibility,
  type Helper,
  type HelperRoute,
  type RoutePlanResult,
  type RouteStop,
  type TravelSettings,
  type UnassignedVisit,
  type Visit,
} from '../types/domain';
import { estimateTravel, sanitizeSettings } from './distance';
import { formatMinToTime, parseTimeToMin } from './time';

const MAX_LOCAL_SEARCH_PASSES = 200;
const TIME_LIMIT_MS = 150;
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
 * working flag, available hours, travel time from base/previous visit, time windows,
 * required helper, and 4-level compatibility (× NG strictly blocked).
 */
export function evaluateHelperSequence(
  helper: Helper,
  visitIds: string[],
  visitMap: Map<string, Visit>,
  settings: TravelSettings
): SequenceEvaluation {
  if (helper.working === false) {
    return emptyFail(`「${helper.name}」はこの日お休み（非稼働）です。`);
  }

  const safeSettings = sanitizeSettings(settings);
  const availStart = parseTimeToMin(helper.availableStart);
  const availEnd = parseTimeToMin(helper.availableEnd);

  if (availStart === null || availEnd === null || availStart >= availEnd) {
    return emptyFail(`「${helper.name}」の稼働時間帯設定が無効です。`);
  }

  const stops: RouteStop[] = [];
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let totalCareMin = 0;
  let totalWaitMin = 0;
  let preferredCount = 0;
  let avoidCount = 0;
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

    if (visit.requiredHelperId && visit.requiredHelperId !== helper.id) {
      return emptyFail(
        `「${visit.clientLabel}」は別の必須ヘルパーが指定されています。`,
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

    let departPrevMin: number;
    let arrivalMin: number;
    let travelMin = 0;
    let distanceKm = 0;
    let fromBase = false;

    if (i === 0 || !prevStop || !prevVisit || !prevVisit.location) {
      fromBase = Boolean(helper.baseLocation);
      if (helper.baseLocation) {
        const est = estimateTravel(
          helper.baseLocation,
          visit.location,
          helper.travelMode,
          safeSettings
        );
        travelMin = est.minutes;
        distanceKm = est.distanceKm;
      }
      const earliestArrival = availStart + travelMin;
      const serviceStartMin = Math.max(earliestArrival, windowStart);
      departPrevMin = Math.max(availStart, serviceStartMin - travelMin);
      arrivalMin = departPrevMin + travelMin;
      const waitMin = Math.max(0, serviceStartMin - arrivalMin);
      const serviceEndMin = serviceStartMin + durationMin;

      if (departPrevMin < availStart || serviceEndMin > windowEnd || serviceEndMin > availEnd) {
        return emptyFail(
          fromBase
            ? `出発拠点からの移動（約${travelMin}分）を含めると希望時間または稼働時間に収まりません。`
            : '希望時間または稼働時間に収まりません。',
          visit.id
        );
      }

      const stop: RouteStop = {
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
      };
      stops.push(stop);
      totalTravelMin += travelMin;
      totalDistanceKm += distanceKm;
      totalCareMin += durationMin;
      totalWaitMin += waitMin;
      if (compat === 'preferred') preferredCount += 1;
      if (compat === 'avoid') avoidCount += 1;
      prevStop = stop;
      prevVisit = visit;
    } else {
      const est = estimateTravel(
        prevVisit.location,
        visit.location,
        helper.travelMode,
        safeSettings
      );
      travelMin = est.minutes;
      distanceKm = est.distanceKm;
      departPrevMin = prevStop.serviceEndMin;
      arrivalMin = departPrevMin + travelMin;
      const serviceStartMin = Math.max(arrivalMin, windowStart);
      const waitMin = Math.max(0, serviceStartMin - arrivalMin);
      const serviceEndMin = serviceStartMin + durationMin;

      if (serviceEndMin > windowEnd || serviceEndMin > availEnd) {
        return emptyFail(
          `「${prevVisit.clientLabel}」（〜${formatMinToTime(
            prevStop.serviceEndMin
          )}）および移動（約${travelMin}分）と時間が重複します。`,
          visit.id
        );
      }

      const stop: RouteStop = {
        visitId: visit.id,
        order: i + 1,
        departPrevMin,
        arrivalMin,
        serviceStartMin,
        serviceEndMin,
        travelFromPrevMin: travelMin,
        distanceFromPrevKm: distanceKm,
        waitMin,
        fromBase: false,
        compatibility: compat,
      };
      stops.push(stop);
      totalTravelMin += travelMin;
      totalDistanceKm += distanceKm;
      totalCareMin += durationMin;
      totalWaitMin += waitMin;
      if (compat === 'preferred') preferredCount += 1;
      if (compat === 'avoid') avoidCount += 1;
      prevStop = stop;
      prevVisit = visit;
    }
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
  // 1. Minimize △ (avoid) assignments first
  if (aAvoid !== bAvoid) return aAvoid < bAvoid;

  // 2. Balance ◎ (preferred) vs travel time
  const aWeighted = aTravel - PREFERRED_BONUS_MIN * aPref;
  const bWeighted = bTravel - PREFERRED_BONUS_MIN * bPref;
  if (aWeighted !== bWeighted) return aWeighted < bWeighted;

  // 3. Actual travel time
  if (aTravel !== bTravel) return aTravel < bTravel;

  // 4. Road distance
  if (Math.abs(aDist - bDist) > distEpsilon) return aDist < bDist;

  // 5. Wait time
  if (aWait !== bWait) return aWait < bWait;

  // 6. Tie breaker (position or load balance)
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
  baseEval: SequenceEvaluation
): InsertionResult | null {
  let bestPos = -1;
  let bestEval: SequenceEvaluation | null = null;
  let bestDeltaAvoid = Infinity;
  let bestDeltaPref = -Infinity;
  let bestDeltaTravel = Infinity;
  let bestDeltaDist = Infinity;

  for (let pos = 0; pos <= currentSeq.length; pos++) {
    const candidate = [...currentSeq.slice(0, pos), visitId, ...currentSeq.slice(pos)];
    const evalRes = evaluateHelperSequence(helper, candidate, visitMap, settings);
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
    }
  }

  return errors;
}

function getEligibleHelpers(visit: Visit, helpers: Helper[]): Helper[] {
  const vStart = parseTimeToMin(visit.windowStart);
  const vEnd = parseTimeToMin(visit.windowEnd);
  if (vStart === null || vEnd === null) return [];

  return helpers.filter((helper) => {
    if (helper.working === false) return false;
    if (visit.requiredHelperId && helper.id !== visit.requiredHelperId) return false;
    if (getVisitCompatibility(visit, helper.id) === 'ng') return false;

    const hStart = parseTimeToMin(helper.availableStart);
    const hEnd = parseTimeToMin(helper.availableEnd);
    if (hStart === null || hEnd === null || hStart >= hEnd) return false;

    const overlapStart = Math.max(hStart, vStart);
    const overlapEnd = Math.min(hEnd, vEnd);
    return overlapEnd - overlapStart >= visit.durationMin;
  });
}

function explainHelperConflict(
  helper: Helper,
  visit: Visit,
  stops: RouteStop[],
  visitMap: Map<string, Visit>,
  settings: TravelSettings,
  compact = false
): string {
  const vStart = parseTimeToMin(visit.windowStart)!;
  const vEnd = parseTimeToMin(visit.windowEnd)!;
  const hStart = parseTimeToMin(helper.availableStart);
  const hEnd = parseTimeToMin(helper.availableEnd);

  if (helper.working === false) {
    return compact
      ? `${helper.name}：お休み`
      : `「${helper.name}」：この日はお休み（非稼働）に設定されています。`;
  }
  if (visit.requiredHelperId && helper.id !== visit.requiredHelperId) {
    return compact
      ? `${helper.name}：別の必須担当指定`
      : `「${helper.name}」：別の必須ヘルパーが指定されています。`;
  }
  if (getVisitCompatibility(visit, helper.id) === 'ng') {
    return compact
      ? `${helper.name}：×NG指定`
      : `「${helper.name}」：NG担当（相性 × NG）に指定されています。`;
  }
  if (hStart === null || hEnd === null || hStart >= hEnd) {
    return compact
      ? `${helper.name}：稼働時間無効`
      : `「${helper.name}」：稼働時間帯の設定が無効です。`;
  }

  const overlapStart = Math.max(hStart, vStart);
  const overlapEnd = Math.min(hEnd, vEnd);
  if (overlapEnd - overlapStart < visit.durationMin) {
    return compact
      ? `${helper.name}：稼働時間外`
      : `「${helper.name}」：稼働時間外です（希望 ${visit.windowStart}〜${visit.windowEnd}・${visit.durationMin}分 に対し、稼働 ${helper.availableStart}〜${helper.availableEnd}）。`;
  }

  if (visit.location && helper.baseLocation) {
    const solo = estimateTravel(helper.baseLocation, visit.location, helper.travelMode, settings);
    const soloStart = Math.max(hStart + solo.minutes, vStart);
    if (soloStart + visit.durationMin > vEnd) {
      return compact
        ? `${helper.name}：拠点からの移動が間に合わず`
        : `「${helper.name}」：出発拠点からの移動時間（約${solo.minutes}分）を含めると希望時間（${visit.windowStart}〜${visit.windowEnd}）内に完了できません。`;
    }
    if (soloStart + visit.durationMin > hEnd) {
      return compact
        ? `${helper.name}：稼働終了に間に合わず`
        : `「${helper.name}」：出発拠点からの移動時間（約${solo.minutes}分）を含めると稼働終了（${helper.availableEnd}）に間に合いません。`;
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
    : `「${helper.name}」：他の訪問予定と移動時間を合わせると、希望時間内に組み込めませんでした。`;
}

function buildSuggestion(visit: Visit, helpers: Helper[], reasons: string[]): string {
  if (helpers.length === 0) {
    return '先に「ヘルパー」タブから担当者を登録してください。';
  }
  if (!visit.location) {
    return '「訪問先」タブでこの案件を開き、地図上で位置ピンを設定してください。';
  }
  const joined = reasons.join(' ');
  if (joined.includes('逆転') || joined.includes('短いです') || joined.includes('正しくありません')) {
    return '希望時間帯と所要時間を見直してください。';
  }
  if (joined.includes('NG担当') && joined.includes('必須')) {
    return '必須ヘルパーまたは相性「× NG」の指定を修正してください。';
  }
  if (joined.includes('お休み')) {
    return 'この日のヘルパー稼働を「出勤」に切り替えるか、別の稼働ヘルパーをご確認ください。';
  }
  if (joined.includes('稼働時間外')) {
    return 'ヘルパーの稼働時間を広げるか、希望時間帯を調整してください。';
  }
  if (joined.includes('重複')) {
    return '希望時間帯に少し幅を持たせるか、稼働可能なヘルパーを増やすと割り当てやすくなります。';
  }
  return '希望時間帯の幅を広げる、所要時間を調整する、またはヘルパーの追加・制約見直しをご検討ください。';
}

/**
 * Generates an optimized daily route plan completely in the browser,
 * respecting working shifts, time windows, required helper, and 4-level compatibility.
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

  helpers.forEach((h) => {
    if (h.working === false) return;
    const hStart = parseTimeToMin(h.availableStart);
    const hEnd = parseTimeToMin(h.availableEnd);
    if (hStart === null || hEnd === null || hStart >= hEnd) {
      warnings.push(`「${h.name}」の稼働時間帯が無効なため、ルート候補から除外しました。`);
    } else if (!h.baseLocation) {
      warnings.push(
        `「${h.name}」の出発拠点ピンが未設定のため、1件目までの移動時間は0分として計算しました。`
      );
    }
  });

  const unassignedMap = new Map<string, UnassignedVisit>();
  const routableVisits: Visit[] = [];
  const eligibleMap = new Map<string, Helper[]>();

  for (const visit of visits) {
    const basicErrors = validateVisitBasic(visit, helperMap);
    if (basicErrors.length > 0) {
      unassignedMap.set(visit.id, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons: basicErrors,
        suggestion: buildSuggestion(visit, helpers, basicErrors),
      });
      continue;
    }
    const eligible = getEligibleHelpers(visit, helpers);
    if (eligible.length === 0) {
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

  // Phase 2: Sort by strictness so constrained & avoid-sensitive visits get placed first
  routableVisits.sort((a, b) => {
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
    seqMap.set(h.id, []);
    evalMap.set(h.id, {
      feasible: h.working !== false,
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

  // Best insertion across eligible helpers
  for (const visit of routableVisits) {
    const eligible = eligibleMap.get(visit.id) || [];
    let bestHelper: Helper | null = null;
    let bestInsert: InsertionResult | null = null;

    for (const helper of eligible) {
      const seq = seqMap.get(helper.id)!;
      const baseEval = evalMap.get(helper.id)!;
      const ins = findBestInsertion(helper, seq, visit.id, visitMap, safeSettings, baseEval);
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

  // Helper: 1-move ejection rescue
  const tryEjectionRescue = () => {
    const stillUnassigned: string[] = [];

    for (const uId of pendingUnassignedIds) {
      if (Date.now() - startMs > TIME_LIMIT_MS) {
        stillUnassigned.push(uId);
        continue;
      }
      const uEligible = eligibleMap.get(uId) || [];
      let rescued = false;

      // Direct retry first (pick best helper respecting compatibility)
      let bestDirectHelper: Helper | null = null;
      let bestDirectIns: InsertionResult | null = null;
      for (const h of uEligible) {
        const seq = seqMap.get(h.id)!;
        const baseEval = evalMap.get(h.id)!;
        const direct = findBestInsertion(h, seq, uId, visitMap, safeSettings, baseEval);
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
          const bEligible = (eligibleMap.get(blockingId) || []).filter((h) => h.id !== hA.id);
          if (bEligible.length === 0) continue;

          const seqAWithoutB = [...seqA.slice(0, idx), ...seqA.slice(idx + 1)];
          const evalAWithoutB = evaluateHelperSequence(hA, seqAWithoutB, visitMap, safeSettings);
          if (!evalAWithoutB.feasible) continue;

          const insU = findBestInsertion(
            hA,
            seqAWithoutB,
            uId,
            visitMap,
            safeSettings,
            evalAWithoutB
          );
          if (!insU) continue;

          for (const hB of bEligible) {
            const seqB = seqMap.get(hB.id)!;
            const baseEvalB = evalMap.get(hB.id)!;
            const insB = findBestInsertion(hB, seqB, blockingId, visitMap, safeSettings, baseEvalB);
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

  // Phase 4: Local search (intra-route reorder, inter-route relocate, inter-route swap)
  let passes = 0;
  let improved = true;

  while (improved && passes < MAX_LOCAL_SEARCH_PASSES && Date.now() - startMs < TIME_LIMIT_MS) {
    improved = false;
    passes += 1;

    // 4a. Intra-route relocate
    for (const helper of helpers) {
      if (helper.working === false) continue;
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
          const candEval = evaluateHelperSequence(helper, cand, visitMap, safeSettings);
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

    // 4b. Inter-route relocate
    for (const hFrom of helpers) {
      if (hFrom.working === false) continue;
      if (Date.now() - startMs >= TIME_LIMIT_MS) break;
      const seqFrom = seqMap.get(hFrom.id)!;
      const evalFrom = evalMap.get(hFrom.id)!;

      for (let i = 0; i < seqFrom.length; i++) {
        const vId = seqFrom[i];
        const vElig = eligibleMap.get(vId) || [];
        const seqFromWithout = [...seqFrom.slice(0, i), ...seqFrom.slice(i + 1)];
        const evalFromWithout = evaluateHelperSequence(
          hFrom,
          seqFromWithout,
          visitMap,
          safeSettings
        );
        if (!evalFromWithout.feasible) continue;

        for (const hTo of vElig) {
          if (hTo.id === hFrom.id) continue;
          const seqTo = seqMap.get(hTo.id)!;
          const evalTo = evalMap.get(hTo.id)!;
          const ins = findBestInsertion(hTo, seqTo, vId, visitMap, safeSettings, evalTo);
          if (!ins) continue;

          const oldAvoid = evalFrom.avoidCount + evalTo.avoidCount;
          const newAvoid = evalFromWithout.avoidCount + ins.eval.avoidCount;
          const oldPref = evalFrom.preferredCount + evalTo.preferredCount;
          const newPref = evalFromWithout.preferredCount + ins.eval.preferredCount;
          const oldTravel = evalFrom.totalTravelMin + evalTo.totalTravelMin;
          const newTravel = evalFromWithout.totalTravelMin + ins.eval.totalTravelMin;
          const oldDist = evalFrom.totalDistanceKm + evalTo.totalDistanceKm;
          const newDist = evalFromWithout.totalDistanceKm + ins.eval.totalDistanceKm;

          if (
            isBetterMetric(
              newAvoid,
              newPref,
              newTravel,
              newDist,
              0,
              0,
              oldAvoid,
              oldPref,
              oldTravel,
              oldDist,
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

    // 4c. Inter-route swap (1-1)
    for (let a = 0; a < helpers.length; a++) {
      const hA = helpers[a];
      if (hA.working === false) continue;
      if (Date.now() - startMs >= TIME_LIMIT_MS) break;
      const seqA = seqMap.get(hA.id)!;
      const evalA = evalMap.get(hA.id)!;

      for (let b = a + 1; b < helpers.length; b++) {
        const hB = helpers[b];
        if (hB.working === false) continue;
        const seqB = seqMap.get(hB.id)!;
        const evalB = evalMap.get(hB.id)!;

        for (let i = 0; i < seqA.length; i++) {
          const vA = seqA[i];
          if (!(eligibleMap.get(vA) || []).some((h) => h.id === hB.id)) continue;

          for (let j = 0; j < seqB.length; j++) {
            const vB = seqB[j];
            if (!(eligibleMap.get(vB) || []).some((h) => h.id === hA.id)) continue;

            const candA = [...seqA];
            candA[i] = vB;
            const candB = [...seqB];
            candB[j] = vA;

            const resA = evaluateHelperSequence(hA, candA, visitMap, safeSettings);
            if (!resA.feasible) continue;
            const resB = evaluateHelperSequence(hB, candB, visitMap, safeSettings);
            if (!resB.feasible) continue;

            const oldAvoid = evalA.avoidCount + evalB.avoidCount;
            const newAvoid = resA.avoidCount + resB.avoidCount;
            const oldPref = evalA.preferredCount + evalB.preferredCount;
            const newPref = resA.preferredCount + resB.preferredCount;
            const oldTravel = evalA.totalTravelMin + evalB.totalTravelMin;
            const newTravel = resA.totalTravelMin + resB.totalTravelMin;
            const oldDist = evalA.totalDistanceKm + evalB.totalDistanceKm;
            const newDist = resA.totalDistanceKm + resB.totalDistanceKm;

            if (
              isBetterMetric(
                newAvoid,
                newPref,
                newTravel,
                newDist,
                0,
                0,
                oldAvoid,
                oldPref,
                oldTravel,
                oldDist,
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

  // Final rescue attempt if local search opened a gap
  if (pendingUnassignedIds.length > 0 && Date.now() - startMs < TIME_LIMIT_MS) {
    tryEjectionRescue();
  }

  // Phase 5: Explain remaining unassigned visits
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

  // Build final routes and attach explanation notes on △ (avoid) stops
  let avoidAssignedCount = 0;
  let preferredAssignedCount = 0;

  const routes: HelperRoute[] = helpers.map((helper) => {
    const evalRes = evalMap.get(helper.id)!;
    const stops: RouteStop[] = evalRes.stops.map((stop) => {
      if (stop.compatibility === 'preferred') preferredAssignedCount += 1;
      if (stop.compatibility === 'avoid') {
        avoidAssignedCount += 1;
        const visit = visitMap.get(stop.visitId);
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
        return { ...stop, compatibilityNote: note };
      }
      return stop;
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
  const assignedCount = routes.reduce((sum, r) => sum + r.stops.length, 0);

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
