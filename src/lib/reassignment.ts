import {
  getMissingSkills,
  getVisitCompatibility,
  getVisitRequiredStaff,
  matchesGenderRequirement,
  type CompatibilityLevel,
  type Helper,
  type RoutePlanResult,
  type RouteStop,
  type TravelSettings,
  type UnassignedVisit,
  type Visit,
} from '../types/domain';
import { formatMinToTime, parseTimeToMin } from './time';
import {
  PREFERRED_BONUS_MIN,
  evaluateHelperSequence,
  explainHelperConflict,
} from './router';
import {
  evaluateManualSequence,
  recalculateManualRoutePlan,
} from './manualRoute';

export interface ReassignedVisitChange {
  visitId: string;
  clientLabel: string;
  fromHelperId: string;
  fromHelperName: string;
  fromStartMin: number;
  fromEndMin: number;
  toHelperId: string;
  toHelperName: string;
  toStartMin: number;
  toEndMin: number;
  travelDeltaMin: number;
  compatibility: CompatibilityLevel;
  isTwoPerson: boolean;
  partnerHelperName?: string;
}

export interface UnreassignedVisitItem {
  visitId: string;
  clientLabel: string;
  isTwoPerson: boolean;
  shortfallCount?: number;
  partnerHelperName?: string;
  reasons: string[];
  suggestion: string;
}

export interface AbsenceReassignmentPlan {
  absentHelperId: string;
  absentHelperName: string;
  affectedCount: number;
  reassigned: ReassignedVisitChange[];
  unreassigned: UnreassignedVisitItem[];
  nextRouteResult: RoutePlanResult;
}

function computeDisplacementMin(
  prevStartByVisit: Map<string, number>,
  nextStops: RouteStop[],
  insertedVisitId: string
): number {
  let displacement = 0;
  for (const s of nextStops) {
    if (s.visitId === insertedVisitId) continue;
    const prev = prevStartByVisit.get(s.visitId);
    if (prev !== undefined) {
      displacement += Math.abs(s.serviceStartMin - prev);
    }
  }
  return displacement;
}

interface CandidateInsertion {
  helper: Helper;
  pos: number;
  stops: RouteStop[];
  totalTravelMin: number;
  totalDistanceKm: number;
  deltaAvoid: number;
  deltaPref: number;
  deltaTravel: number;
  deltaDist: number;
  displacementMin: number;
  seqLen: number;
}

function isBetterReassignCandidate(a: CandidateInsertion, b: CandidateInsertion): boolean {
  if (a.deltaAvoid !== b.deltaAvoid) return a.deltaAvoid < b.deltaAvoid;

  const aWeighted = a.deltaTravel - PREFERRED_BONUS_MIN * a.deltaPref;
  const bWeighted = b.deltaTravel - PREFERRED_BONUS_MIN * b.deltaPref;
  if (aWeighted !== bWeighted) return aWeighted < bWeighted;

  if (a.displacementMin !== b.displacementMin) return a.displacementMin < b.displacementMin;
  if (a.deltaTravel !== b.deltaTravel) return a.deltaTravel < b.deltaTravel;
  if (Math.abs(a.deltaDist - b.deltaDist) > 0.001) return a.deltaDist < b.deltaDist;
  return a.seqLen < b.seqLen;
}

/**
 * Computes a minimal-disruption reassignment plan when a working helper takes a sudden absence.
 * - Preserves other helpers' existing assignments verbatim as much as possible.
 * - For 2-person care, replaces ONLY the missing 1 slot at the exact same synchronized start/end time.
 * - Never mutates inputs; returns a preview plan & nextRouteResult for explicit user confirmation.
 */
export function planAbsenceReassignment(
  absentHelperId: string,
  helpers: Helper[],
  visits: Visit[],
  currentResult: RoutePlanResult,
  settings: TravelSettings
): AbsenceReassignmentPlan {
  const absentMaster = helpers.find((h) => h.id === absentHelperId);
  const absentHelperName = absentMaster?.name ?? 'ヘルパー';

  const updatedHelpers: Helper[] = helpers.map((h) =>
    h.id === absentHelperId ? { ...h, working: false } : { ...h }
  );
  const helperMap = new Map<string, Helper>(updatedHelpers.map((h) => [h.id, h]));
  const visitMap = new Map<string, Visit>(visits.map((v) => [v.id, v]));

  const absentRoute = currentResult.routes.find((r) => r.helperId === absentHelperId);
  const affectedStops: RouteStop[] = absentRoute ? [...absentRoute.stops] : [];

  // Preserve every other helper's existing sequence verbatim
  const nextSeqMap = new Map<string, string[]>();
  const baseStopsByHelper = new Map<string, RouteStop[]>();
  const prevStartByHelper = new Map<string, Map<string, number>>();

  for (const h of updatedHelpers) {
    if (h.id === absentHelperId) {
      nextSeqMap.set(h.id, []);
      baseStopsByHelper.set(h.id, []);
      prevStartByHelper.set(h.id, new Map());
      continue;
    }
    const r = currentResult.routes.find((rt) => rt.helperId === h.id);
    const stops = r?.stops ?? [];
    nextSeqMap.set(
      h.id,
      stops.map((s) => s.visitId)
    );
    baseStopsByHelper.set(h.id, stops);
    prevStartByHelper.set(h.id, new Map(stops.map((s) => [s.visitId, s.serviceStartMin])));
  }

  // Lock synchronized start times for 2-person visits whose partner is NOT absent
  const fixedStartByVisitId = new Map<string, number>();
  const partnerByVisitId = new Map<string, { helperId: string; helperName: string; startMin: number }>();

  for (const stop of affectedStops) {
    const visit = visitMap.get(stop.visitId);
    if (!visit || getVisitRequiredStaff(visit) !== 2) continue;
    for (const r of currentResult.routes) {
      if (r.helperId === absentHelperId) continue;
      const partnerStop = r.stops.find((s) => s.visitId === stop.visitId);
      if (partnerStop) {
        fixedStartByVisitId.set(stop.visitId, partnerStop.serviceStartMin);
        partnerByVisitId.set(stop.visitId, {
          helperId: r.helperId,
          helperName: helperMap.get(r.helperId)?.name ?? 'ペア相手',
          startMin: partnerStop.serviceStartMin,
        });
        break;
      }
    }
  }

  const candidateHelpers = updatedHelpers.filter(
    (h) => h.id !== absentHelperId && h.working !== false
  );

  // Check if a helper is eligible for a visit under hard non-timing rules
  const isCandidateEligible = (helper: Helper, visit: Visit): boolean => {
    const seq = nextSeqMap.get(helper.id) ?? [];
    const reqStaff = getVisitRequiredStaff(visit);
    if (reqStaff === 2 && seq.includes(visit.id)) return false;
    if (reqStaff === 1 && visit.requiredHelperId && visit.requiredHelperId !== helper.id) {
      return false;
    }
    if (reqStaff === 2 && visit.requiredHelperId) {
      const partner = partnerByVisitId.get(visit.id);
      const partnerIsReq = partner?.helperId === visit.requiredHelperId;
      if (!partnerIsReq && helper.id !== visit.requiredHelperId) return false;
    }
    if (getVisitCompatibility(visit, helper.id) === 'ng') return false;
    if (!matchesGenderRequirement(helper, visit)) return false;
    if (getMissingSkills(helper, visit).length > 0) return false;
    return true;
  };

  // Sort affected stops: 2-person first, then fewest eligible replacements, then tighter slack
  const sortedAffected = [...affectedStops].sort((a, b) => {
    const vA = visitMap.get(a.visitId);
    const vB = visitMap.get(b.visitId);
    if (!vA || !vB) return 0;

    const aTwo = getVisitRequiredStaff(vA) === 2 ? 0 : 1;
    const bTwo = getVisitRequiredStaff(vB) === 2 ? 0 : 1;
    if (aTwo !== bTwo) return aTwo - bTwo;

    const aEligCount = candidateHelpers.filter((h) => isCandidateEligible(h, vA)).length;
    const bEligCount = candidateHelpers.filter((h) => isCandidateEligible(h, vB)).length;
    if (aEligCount !== bEligCount) return aEligCount - bEligCount;

    const aSlack =
      (parseTimeToMin(vA.windowEnd) ?? 0) - (parseTimeToMin(vA.windowStart) ?? 0) - vA.durationMin;
    const bSlack =
      (parseTimeToMin(vB.windowEnd) ?? 0) - (parseTimeToMin(vB.windowStart) ?? 0) - vB.durationMin;
    if (aSlack !== bSlack) return aSlack - bSlack;

    return a.serviceStartMin - b.serviceStartMin;
  });

  const reassigned: ReassignedVisitChange[] = [];
  const unreassigned: UnreassignedVisitItem[] = [];
  const manualUnassignedReasons = new Map<string, UnassignedVisit>();

  for (const origStop of sortedAffected) {
    const visit = visitMap.get(origStop.visitId);
    if (!visit) continue;

    const isTwoPerson = getVisitRequiredStaff(visit) === 2;
    const partnerInfo = partnerByVisitId.get(visit.id);
    const eligible = candidateHelpers.filter((h) => isCandidateEligible(h, visit));

    let best: CandidateInsertion | null = null;

    for (const helper of eligible) {
      const seq = nextSeqMap.get(helper.id) ?? [];
      const prevStarts = prevStartByHelper.get(helper.id) ?? new Map<string, number>();

      // Evaluate base sequence using clean auto-router if feasible, else manual fallback
      const baseAuto = evaluateHelperSequence(helper, seq, visitMap, settings, fixedStartByVisitId);
      const useAuto = baseAuto.feasible;
      const baseManual = useAuto
        ? null
        : evaluateManualSequence(helper, seq, visitMap, helperMap, settings, fixedStartByVisitId);

      const baseTravel = useAuto ? baseAuto.totalTravelMin : baseManual!.totalTravelMin;
      const baseDist = useAuto ? baseAuto.totalDistanceKm : baseManual!.totalDistanceKm;
      const baseAvoid = useAuto ? baseAuto.avoidCount : baseManual!.avoidCount;
      const basePref = useAuto ? baseAuto.preferredCount : baseManual!.preferredCount;
      const baseErrorCount = useAuto ? 0 : baseManual!.errorStopCount;

      for (let pos = 0; pos <= seq.length; pos++) {
        const candSeq = [...seq.slice(0, pos), visit.id, ...seq.slice(pos)];

        if (useAuto) {
          const evalRes = evaluateHelperSequence(
            helper,
            candSeq,
            visitMap,
            settings,
            fixedStartByVisitId
          );
          if (!evalRes.feasible) continue;

          const cand: CandidateInsertion = {
            helper,
            pos,
            stops: evalRes.stops,
            totalTravelMin: evalRes.totalTravelMin,
            totalDistanceKm: evalRes.totalDistanceKm,
            deltaAvoid: evalRes.avoidCount - baseAvoid,
            deltaPref: evalRes.preferredCount - basePref,
            deltaTravel: evalRes.totalTravelMin - baseTravel,
            deltaDist: evalRes.totalDistanceKm - baseDist,
            displacementMin: computeDisplacementMin(prevStarts, evalRes.stops, visit.id),
            seqLen: seq.length,
          };
          if (!best || isBetterReassignCandidate(cand, best)) {
            best = cand;
          }
        } else {
          // Helper already had a manually forced warning: allow insertion only if NO new errors are added
          const evalRes = evaluateManualSequence(
            helper,
            candSeq,
            visitMap,
            helperMap,
            settings,
            fixedStartByVisitId
          );
          const insertedStop = evalRes.stops.find((s) => s.visitId === visit.id);
          const insertedHasError =
            insertedStop?.manualWarnings?.some((w) => w.severity === 'error') ?? false;
          if (insertedHasError || evalRes.errorStopCount > baseErrorCount) continue;

          const cand: CandidateInsertion = {
            helper,
            pos,
            stops: evalRes.stops,
            totalTravelMin: evalRes.totalTravelMin,
            totalDistanceKm: evalRes.totalDistanceKm,
            deltaAvoid: evalRes.avoidCount - baseAvoid,
            deltaPref: evalRes.preferredCount - basePref,
            deltaTravel: evalRes.totalTravelMin - baseTravel,
            deltaDist: evalRes.totalDistanceKm - baseDist,
            displacementMin: computeDisplacementMin(prevStarts, evalRes.stops, visit.id),
            seqLen: seq.length,
          };
          if (!best || isBetterReassignCandidate(cand, best)) {
            best = cand;
          }
        }
      }
    }

    if (best) {
      const seq = nextSeqMap.get(best.helper.id) ?? [];
      nextSeqMap.set(best.helper.id, [
        ...seq.slice(0, best.pos),
        visit.id,
        ...seq.slice(best.pos),
      ]);
      baseStopsByHelper.set(best.helper.id, best.stops);

      const newStop = best.stops.find((s) => s.visitId === visit.id);
      if (newStop) {
        reassigned.push({
          visitId: visit.id,
          clientLabel: visit.clientLabel,
          fromHelperId: absentHelperId,
          fromHelperName: absentHelperName,
          fromStartMin: origStop.serviceStartMin,
          fromEndMin: origStop.serviceEndMin,
          toHelperId: best.helper.id,
          toHelperName: best.helper.name,
          toStartMin: newStop.serviceStartMin,
          toEndMin: newStop.serviceEndMin,
          travelDeltaMin: best.deltaTravel,
          compatibility: getVisitCompatibility(visit, best.helper.id),
          isTwoPerson,
          partnerHelperName: partnerInfo?.helperName,
        });
      }
    } else {
      const reasons: string[] = [];
      if (isTwoPerson && partnerInfo) {
        reasons.push(
          `2人介助：あと1名不足しています（「${partnerInfo.helperName}」の ${formatMinToTime(
            partnerInfo.startMin
          )}〜 に同時配置できる代替ヘルパーがいません）。`
        );
      } else if (isTwoPerson) {
        reasons.push('2人介助：代替できるヘルパーが確保できませんでした。');
      } else {
        reasons.push(`「${absentHelperName}」の欠勤に伴い、自動で引き継げる空きヘルパーが見つかりませんでした。`);
      }

      if (candidateHelpers.length === 0) {
        reasons.push('他に稼働（出勤）設定のヘルパーがいません。');
      } else {
        for (const h of candidateHelpers) {
          if (isTwoPerson && partnerInfo && h.id === partnerInfo.helperId) {
            reasons.push(`「${h.name}」：すでにペアのもう1名として配置済みです。`);
            continue;
          }
          if (isTwoPerson && visit.requiredHelperId && partnerInfo?.helperId !== visit.requiredHelperId && h.id !== visit.requiredHelperId) {
            const reqName = helperMap.get(visit.requiredHelperId)?.name ?? '別のヘルパー';
            reasons.push(`「${h.name}」：必須ヘルパー「${reqName}」が不足しています。`);
            continue;
          }
          reasons.push(
            explainHelperConflict(
              h,
              visit,
              baseStopsByHelper.get(h.id) ?? [],
              visitMap,
              settings
            )
          );
        }
      }

      const suggestion = isTwoPerson
        ? '別のヘルパーを出勤にするか、手動微調整でペア相手と時間枠の調整をご検討ください。'
        : '別のヘルパーを出勤にするか、手動微調整で時間の変更・担当割り当てをご検討ください。';

      const shortfallCount = isTwoPerson ? (partnerInfo ? 1 : 2) : undefined;
      unreassigned.push({
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        isTwoPerson,
        shortfallCount,
        partnerHelperName: partnerInfo?.helperName,
        reasons,
        suggestion,
      });

      manualUnassignedReasons.set(visit.id, {
        visitId: visit.id,
        clientLabel: visit.clientLabel,
        reasons,
        suggestion,
        requiredStaff: isTwoPerson ? 2 : undefined,
        shortfallCount,
      });
    }
  }

  const nextRouteResult = recalculateManualRoutePlan(
    currentResult,
    nextSeqMap,
    updatedHelpers,
    visits,
    settings,
    manualUnassignedReasons,
    fixedStartByVisitId
  );

  return {
    absentHelperId,
    absentHelperName,
    affectedCount: affectedStops.length,
    reassigned,
    unreassigned,
    nextRouteResult,
  };
}
