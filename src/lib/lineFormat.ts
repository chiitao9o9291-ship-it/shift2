import {
  TRAVEL_MODE_LABELS,
  getVisitRequiredStaff,
  type Helper,
  type RoutePlanResult,
  type Visit,
} from '../types/domain';
import { formatJapaneseDate } from './date';
import { STOP_WARNING_BADGE_LABELS } from './manualRoute';
import { formatMinToTime } from './time';

export interface LineFormatOptions {
  /** Privacy default is strictly false — memos are never included unless explicitly enabled. */
  includeMemo?: boolean;
  /** Optional helper ID to export only one helper's schedule. */
  helperId?: string | null;
}

/**
 * Formats the current route plan (including manual edits, breaks, 2-person pairs, and warnings)
 * as readable plain text ready to paste into LINE or chat apps.
 */
export function formatRouteForLine(
  selectedDate: string,
  helpers: Helper[],
  visits: Visit[],
  routeResult: RoutePlanResult,
  options: LineFormatOptions = {}
): string {
  const includeMemo = options.includeMemo === true;
  const targetHelperId = options.helperId ?? null;

  const visitMap = new Map(visits.map((v) => [v.id, v]));
  const helperMap = new Map(helpers.map((h) => [h.id, h]));
  const dateLabel = formatJapaneseDate(selectedDate);

  const lines: string[] = [];
  const headerSuffix = routeResult.manuallyEdited ? '（手動調整あり）' : '';
  lines.push(`【訪問ルート案】${dateLabel}${headerSuffix}`);

  const routesToFormat = routeResult.routes.filter(
    (r) => !targetHelperId || r.helperId === targetHelperId
  );

  for (const route of routesToFormat) {
    const helper = helperMap.get(route.helperId);
    if (!helper) continue;

    lines.push('');
    const modeLabel = TRAVEL_MODE_LABELS[helper.travelMode];
    if (helper.working === false && route.stops.length === 0) {
      lines.push(`■ ${helper.name}（${modeLabel}）：お休み`);
      continue;
    }

    lines.push(
      `■ ${helper.name}（${modeLabel} / ${route.stops.length}件・移動計 約${route.totalTravelMin}分）`
    );

    if (route.stops.length === 0) {
      lines.push('  ※訪問予定なし');
      continue;
    }

    for (const stop of route.stops) {
      const visit = visitMap.get(stop.visitId);
      if (!visit) continue;

      if (
        stop.afterBreak &&
        stop.breakStartMin !== undefined &&
        stop.breakEndMin !== undefined
      ) {
        lines.push(
          `  --- 休憩（${formatMinToTime(stop.breakStartMin)}〜${formatMinToTime(
            stop.breakEndMin
          )}）---`
        );
      }

      const badges: string[] = [];
      const isTwoPerson = stop.requiredStaff === 2 || getVisitRequiredStaff(visit) === 2;
      if (isTwoPerson) {
        const partnerNames = (stop.partnerHelperIds ?? [])
          .map((id) => helperMap.get(id)?.name)
          .filter((n): n is string => Boolean(n));
        if (partnerNames.length > 0) {
          badges.push(`2人介助・ペア：${partnerNames.join('・')}`);
        } else {
          badges.push('2人介助・あと1名不足');
        }
      }

      if (stop.compatibility === 'preferred') badges.push('◎');
      if (stop.compatibility === 'avoid') badges.push('△回避');

      const warnings = stop.manualWarnings ?? [];
      if (warnings.length > 0) {
        const warnLabels = warnings
          .filter(
            (w) =>
              w.kind !== 'compatibility-avoid' &&
              !(isTwoPerson && w.kind === 'two-person-shortage')
          )
          .map((w) => STOP_WARNING_BADGE_LABELS[w.kind]);
        if (warnLabels.length > 0) {
          badges.push(`⚠要確認:${Array.from(new Set(warnLabels)).join('・')}`);
        }
      }

      const badgeText = badges.length > 0 ? ` [${badges.join(' ')}]` : '';
      const moveText =
        stop.travelFromPrevMin > 0
          ? `（移動約${stop.travelFromPrevMin}分）`
          : stop.fromBase
          ? '（移動0分）'
          : '';

      lines.push(
        `  ${stop.order}. ${formatMinToTime(stop.serviceStartMin)}〜${formatMinToTime(
          stop.serviceEndMin
        )} ${visit.clientLabel}${badgeText}${moveText}`
      );

      if (includeMemo && visit.memo.trim()) {
        lines.push(`     メモ：${visit.memo.trim()}`);
      }
    }
  }

  if (!targetHelperId && routeResult.unassigned.length > 0) {
    lines.push('');
    lines.push(`※未割当・不足：${routeResult.unassigned.length}件`);
    for (const u of routeResult.unassigned) {
      const shortageText =
        u.requiredStaff === 2
          ? `（2人介助：あと${u.shortfallCount ?? 2}名不足）`
          : '';
      lines.push(`  ・${u.clientLabel}${shortageText}`);
    }
  }

  return lines.join('\n');
}
