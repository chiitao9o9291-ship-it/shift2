import {
  DEFAULT_SETTINGS,
  HELPER_COLORS,
  type AppState,
  type BaseLocationMaster,
  type ClientMaster,
  type CompatibilityLevel,
  type DailyHelperShift,
  type DailyPlan,
  type DailyVisit,
  type Gender,
  type GenderPreference,
  type HelperMaster,
  type LatLng,
  type RequiredStaffCount,
  type RoutePlanResult,
  type RouteStop,
  type StopWarning,
  type StopWarningKind,
  type StopWarningSeverity,
  type TimeSlot,
  type TravelMode,
  type TravelSettings,
  type UnassignedVisit,
} from '../types/domain';
import { sanitizeSettings } from './distance';
import { getTodayDateKey, parseDateKey } from './date';
import { parseTimeToMin } from './time';

export const STORAGE_KEY = 'shift2_helper_route_planner_v1';

export function createEmptyState(todayKey: string = getTodayDateKey()): AppState {
  return {
    version: 3,
    selectedDate: parseDateKey(todayKey) ? todayKey : getTodayDateKey(),
    bases: [],
    helpers: [],
    clients: [],
    days: {},
    settings: {
      speedsKmh: { ...DEFAULT_SETTINGS.speedsKmh },
      detourFactor: DEFAULT_SETTINGS.detourFactor,
      prepBufferMin: DEFAULT_SETTINGS.prepBufferMin,
    },
  };
}

function isValidLatLng(val: unknown): val is LatLng {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.lat === 'number' &&
    Number.isFinite(obj.lat) &&
    obj.lat >= -90 &&
    obj.lat <= 90 &&
    typeof obj.lng === 'number' &&
    Number.isFinite(obj.lng) &&
    obj.lng >= -180 &&
    obj.lng <= 180
  );
}

function isTravelMode(val: unknown): val is TravelMode {
  return val === 'walk' || val === 'bicycle' || val === 'car';
}

function isCompatibilityLevel(val: unknown): val is CompatibilityLevel {
  return val === 'preferred' || val === 'normal' || val === 'avoid' || val === 'ng';
}

function sanitizeTimeSlots(
  rawSlots: unknown,
  fallbackStart: string,
  fallbackEnd: string
): TimeSlot[] {
  if (Array.isArray(rawSlots)) {
    const cleaned: TimeSlot[] = [];
    for (const item of rawSlots) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Record<string, unknown>;
      if (typeof s.start === 'string' && typeof s.end === 'string') {
        const sm = parseTimeToMin(s.start);
        const em = parseTimeToMin(s.end);
        if (sm !== null && em !== null && sm < em) {
          cleaned.push({ start: s.start, end: s.end });
        }
      }
    }
    if (cleaned.length > 0) {
      cleaned.sort(
        (a, b) => (parseTimeToMin(a.start) ?? 0) - (parseTimeToMin(b.start) ?? 0)
      );
      return cleaned;
    }
  }
  return [{ start: fallbackStart, end: fallbackEnd }];
}

function sanitizeBaseLocation(raw: unknown, idx: number): BaseLocationMaster | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  if (!isValidLatLng(obj.location)) return null;
  return {
    id: obj.id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `拠点${idx + 1}`,
    location: obj.location,
  };
}

function sanitizeCompatibilityMap(
  raw: unknown,
  validHelperIds: Set<string>,
  requiredHelperId: string | null
): Record<string, CompatibilityLevel> {
  const result: Record<string, CompatibilityLevel> = {};
  if (!raw || typeof raw !== 'object') return result;

  for (const [hId, lvl] of Object.entries(raw as Record<string, unknown>)) {
    if (!validHelperIds.has(hId)) continue;
    if (!isCompatibilityLevel(lvl) || lvl === 'normal') continue;
    if (lvl === 'ng' && hId === requiredHelperId) continue;
    result[hId] = lvl;
  }
  return result;
}

function sanitizeGender(val: unknown): Gender {
  return val === 'female' || val === 'male' ? val : 'unspecified';
}

function sanitizeGenderPreference(val: unknown): GenderPreference {
  return val === 'female' || val === 'male' ? val : 'any';
}

function sanitizeRequiredStaff(val: unknown): RequiredStaffCount {
  return val === 2 ? 2 : 1;
}

function sanitizeSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 30);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  return cleaned;
}

function sanitizeHelperMaster(
  raw: unknown,
  idx: number,
  validBaseIds: Set<string>
): HelperMaster | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;

  const fallbackStart =
    typeof obj.defaultAvailableStart === 'string'
      ? obj.defaultAvailableStart
      : typeof obj.availableStart === 'string'
      ? obj.availableStart
      : '09:00';
  const fallbackEnd =
    typeof obj.defaultAvailableEnd === 'string'
      ? obj.defaultAvailableEnd
      : typeof obj.availableEnd === 'string'
      ? obj.availableEnd
      : '17:00';

  const defaultTimeSlots = sanitizeTimeSlots(
    obj.defaultTimeSlots,
    fallbackStart,
    fallbackEnd
  );

  const basePresetId =
    typeof obj.basePresetId === 'string' && validBaseIds.has(obj.basePresetId)
      ? obj.basePresetId
      : null;

  return {
    id: obj.id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `ヘルパー${idx + 1}`,
    defaultAvailableStart: defaultTimeSlots[0].start,
    defaultAvailableEnd: defaultTimeSlots[defaultTimeSlots.length - 1].end,
    defaultTimeSlots,
    travelMode: isTravelMode(obj.travelMode) ? obj.travelMode : 'bicycle',
    basePresetId,
    baseLocation: isValidLatLng(obj.baseLocation) ? obj.baseLocation : null,
    baseLabel: typeof obj.baseLabel === 'string' ? obj.baseLabel : '',
    color:
      typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
        ? obj.color
        : HELPER_COLORS[idx % HELPER_COLORS.length],
    gender: sanitizeGender(obj.gender),
    skills: sanitizeSkills(obj.skills),
  };
}

function sanitizeClientMaster(
  raw: unknown,
  idx: number,
  validHelperIds: Set<string>
): ClientMaster | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;

  const requiredHelperId =
    typeof obj.requiredHelperId === 'string' && validHelperIds.has(obj.requiredHelperId)
      ? obj.requiredHelperId
      : null;

  const compatibility = sanitizeCompatibilityMap(obj.compatibility, validHelperIds, requiredHelperId);

  return {
    id: obj.id,
    clientLabel:
      typeof obj.clientLabel === 'string' && obj.clientLabel.trim()
        ? obj.clientLabel.trim()
        : `利用者${idx + 1}`,
    memo: typeof obj.memo === 'string' ? obj.memo : '',
    location: isValidLatLng(obj.location) ? obj.location : null,
    requiredHelperId,
    compatibility,
    preferredGender: sanitizeGenderPreference(obj.preferredGender),
    requiredSkills: sanitizeSkills(obj.requiredSkills),
    requiredStaff: sanitizeRequiredStaff(obj.requiredStaff),
  };
}

const VALID_STOP_WARNING_KINDS = new Set<StopWarningKind>([
  'time-overlap',
  'insufficient-travel',
  'break-overlap',
  'outside-shift',
  'window-overrun',
  'compatibility-ng',
  'compatibility-avoid',
  'required-helper-mismatch',
  'helper-off',
  'missing-pin',
  'gender-mismatch',
  'missing-skill',
  'two-person-shortage',
  'two-person-time-mismatch',
]);

function isStopWarningSeverity(val: unknown): val is StopWarningSeverity {
  return val === 'error' || val === 'warn';
}

function sanitizeManualWarnings(raw: unknown): StopWarning[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: StopWarning[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const w = item as Record<string, unknown>;
    if (
      typeof w.kind === 'string' &&
      VALID_STOP_WARNING_KINDS.has(w.kind as StopWarningKind) &&
      isStopWarningSeverity(w.severity) &&
      typeof w.message === 'string'
    ) {
      cleaned.push({
        kind: w.kind as StopWarningKind,
        severity: w.severity,
        message: w.message,
      });
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizeRouteResult(raw: unknown): RoutePlanResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.routes) || !Array.isArray(obj.unassigned)) return null;

  const routes: RoutePlanResult['routes'] = [];
  for (const rawRoute of obj.routes) {
    if (!rawRoute || typeof rawRoute !== 'object') continue;
    const r = rawRoute as Record<string, unknown>;
    if (typeof r.helperId !== 'string' || !Array.isArray(r.stops)) continue;
    const stops: RouteStop[] = [];
    for (const rawStop of r.stops) {
      if (!rawStop || typeof rawStop !== 'object') continue;
      const s = rawStop as Record<string, unknown>;
      if (typeof s.visitId !== 'string') continue;
      const manualWarnings = sanitizeManualWarnings(s.manualWarnings);
      const stopCopy: RouteStop = { ...(s as unknown as RouteStop) };
      if (manualWarnings) {
        stopCopy.manualWarnings = manualWarnings;
      } else {
        delete stopCopy.manualWarnings;
      }
      if (s.requiredStaff === 2) {
        stopCopy.requiredStaff = 2;
      } else {
        delete stopCopy.requiredStaff;
      }
      if (Array.isArray(s.partnerHelperIds)) {
        const cleanedPartners = s.partnerHelperIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        );
        if (cleanedPartners.length > 0) {
          stopCopy.partnerHelperIds = cleanedPartners;
        } else {
          delete stopCopy.partnerHelperIds;
        }
      } else {
        delete stopCopy.partnerHelperIds;
      }
      stops.push(stopCopy);
    }
    routes.push({
      helperId: r.helperId,
      stops,
      totalTravelMin: typeof r.totalTravelMin === 'number' ? r.totalTravelMin : 0,
      totalDistanceKm: typeof r.totalDistanceKm === 'number' ? r.totalDistanceKm : 0,
      totalCareMin: typeof r.totalCareMin === 'number' ? r.totalCareMin : 0,
      totalWaitMin: typeof r.totalWaitMin === 'number' ? r.totalWaitMin : 0,
    });
  }

  const unassigned: UnassignedVisit[] = [];
  for (const rawU of obj.unassigned) {
    if (!rawU || typeof rawU !== 'object') continue;
    const u = rawU as Record<string, unknown>;
    if (typeof u.visitId !== 'string') continue;
    unassigned.push({
      visitId: u.visitId,
      clientLabel: typeof u.clientLabel === 'string' ? u.clientLabel : '利用者',
      reasons: Array.isArray(u.reasons)
        ? u.reasons.filter((item): item is string => typeof item === 'string')
        : [],
      suggestion: typeof u.suggestion === 'string' ? u.suggestion : '',
      shortfallCount:
        typeof u.shortfallCount === 'number' && Number.isFinite(u.shortfallCount)
          ? Math.max(0, Math.round(u.shortfallCount))
          : undefined,
      requiredStaff: u.requiredStaff === 2 ? 2 : undefined,
    });
  }

  return {
    calculatedAt: typeof obj.calculatedAt === 'string' ? obj.calculatedAt : '',
    routes,
    unassigned,
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings.filter((w): w is string => typeof w === 'string')
      : [],
    totalVisits: typeof obj.totalVisits === 'number' ? obj.totalVisits : 0,
    assignedCount: typeof obj.assignedCount === 'number' ? obj.assignedCount : 0,
    totalTravelMin: typeof obj.totalTravelMin === 'number' ? obj.totalTravelMin : 0,
    totalDistanceKm: typeof obj.totalDistanceKm === 'number' ? obj.totalDistanceKm : 0,
    avoidAssignedCount:
      typeof obj.avoidAssignedCount === 'number' ? obj.avoidAssignedCount : undefined,
    preferredAssignedCount:
      typeof obj.preferredAssignedCount === 'number' ? obj.preferredAssignedCount : undefined,
    manuallyEdited: typeof obj.manuallyEdited === 'boolean' ? obj.manuallyEdited : undefined,
    manualEditCount: typeof obj.manualEditCount === 'number' ? obj.manualEditCount : undefined,
    lastManualEditAt: typeof obj.lastManualEditAt === 'string' ? obj.lastManualEditAt : undefined,
    warningStopCount: typeof obj.warningStopCount === 'number' ? obj.warningStopCount : undefined,
    errorStopCount: typeof obj.errorStopCount === 'number' ? obj.errorStopCount : undefined,
  };
}

function sanitizeDayPlan(
  dateKey: string,
  raw: unknown,
  helperMap: Map<string, HelperMaster>,
  validClientIds: Set<string>
): DailyPlan | null {
  if (!parseDateKey(dateKey)) return null;
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const helperShifts: Record<string, DailyHelperShift> = {};
  if (obj.helperShifts && typeof obj.helperShifts === 'object') {
    for (const [hId, rawShift] of Object.entries(obj.helperShifts as Record<string, unknown>)) {
      const helper = helperMap.get(hId);
      if (!helper || !rawShift || typeof rawShift !== 'object') continue;
      const s = rawShift as Record<string, unknown>;
      const fallbackStart =
        typeof s.availableStart === 'string' ? s.availableStart : helper.defaultAvailableStart;
      const fallbackEnd =
        typeof s.availableEnd === 'string' ? s.availableEnd : helper.defaultAvailableEnd;
      const timeSlots = sanitizeTimeSlots(s.timeSlots, fallbackStart, fallbackEnd);

      helperShifts[hId] = {
        helperId: hId,
        working: typeof s.working === 'boolean' ? s.working : true,
        availableStart: timeSlots[0].start,
        availableEnd: timeSlots[timeSlots.length - 1].end,
        timeSlots,
      };
    }
  }

  const visits: DailyVisit[] = [];
  if (Array.isArray(obj.visits)) {
    for (const rawVisit of obj.visits) {
      if (!rawVisit || typeof rawVisit !== 'object') continue;
      const v = rawVisit as Record<string, unknown>;
      if (typeof v.id !== 'string' || !v.id.trim()) continue;
      if (typeof v.clientId !== 'string' || !validClientIds.has(v.clientId)) continue;
      const durationNum = Number(v.durationMin);
      visits.push({
        id: v.id,
        clientId: v.clientId,
        windowStart: typeof v.windowStart === 'string' ? v.windowStart : '09:00',
        windowEnd: typeof v.windowEnd === 'string' ? v.windowEnd : '10:00',
        durationMin: Number.isFinite(durationNum) && durationNum >= 1 ? Math.round(durationNum) : 60,
        dayMemo: typeof v.dayMemo === 'string' && v.dayMemo.trim() ? v.dayMemo.trim() : undefined,
        requiredStaff: v.requiredStaff === 2 ? 2 : v.requiredStaff === 1 ? 1 : undefined,
      });
    }
  }

  return {
    date: dateKey,
    helperShifts,
    visits,
    routeResult: sanitizeRouteResult(obj.routeResult),
  };
}

export interface LoadResult {
  state: AppState;
  storageError: string | null;
  recoveredFromCorrupt: boolean;
  migratedFromV1: boolean;
}

/**
 * Pure parser & v1/v2->v3 migrator (safe in both browser and Node unit tests).
 */
export function parseAndMigrateRawState(
  rawText: string | null,
  todayKey: string = getTodayDateKey()
): LoadResult {
  const safeToday = parseDateKey(todayKey) ? todayKey : getTodayDateKey();
  if (!rawText) {
    return {
      state: createEmptyState(safeToday),
      storageError: null,
      recoveredFromCorrupt: false,
      migratedFromV1: false,
    };
  }

  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        state: createEmptyState(safeToday),
        storageError: null,
        recoveredFromCorrupt: true,
        migratedFromV1: false,
      };
    }

    const settings = sanitizeSettings((parsed.settings as TravelSettings) || DEFAULT_SETTINGS);

    // v2 or v3 structured calendar format
    if (
      (parsed.version === 3 || parsed.version === 2) &&
      parsed.days &&
      typeof parsed.days === 'object' &&
      !Array.isArray(parsed.days)
    ) {
      const rawBases = Array.isArray(parsed.bases) ? parsed.bases : [];
      const bases = rawBases
        .map((b, i) => sanitizeBaseLocation(b, i))
        .filter((b): b is BaseLocationMaster => b !== null);
      const validBaseIds = new Set(bases.map((b) => b.id));

      const rawHelpers = Array.isArray(parsed.helpers) ? parsed.helpers : [];
      const helpers = rawHelpers
        .map((h, i) => sanitizeHelperMaster(h, i, validBaseIds))
        .filter((h): h is HelperMaster => h !== null);
      const helperMap = new Map<string, HelperMaster>(helpers.map((h) => [h.id, h]));
      const validHelperIds = new Set(helperMap.keys());

      const rawClients = Array.isArray(parsed.clients) ? parsed.clients : [];
      const clients = rawClients
        .map((c, i) => sanitizeClientMaster(c, i, validHelperIds))
        .filter((c): c is ClientMaster => c !== null);
      const validClientIds = new Set(clients.map((c) => c.id));

      const days: Record<string, DailyPlan> = {};
      for (const [dateKey, rawDay] of Object.entries(parsed.days as Record<string, unknown>)) {
        const sanitized = sanitizeDayPlan(dateKey, rawDay, helperMap, validClientIds);
        if (sanitized) {
          days[dateKey] = sanitized;
        }
      }

      const selectedDate =
        typeof parsed.selectedDate === 'string' && parseDateKey(parsed.selectedDate)
          ? parsed.selectedDate
          : safeToday;

      return {
        state: {
          version: 3,
          selectedDate,
          bases,
          helpers,
          clients,
          days,
          settings,
        },
        storageError: null,
        recoveredFromCorrupt: false,
        migratedFromV1: false,
      };
    }

    // Legacy v1 single-day format migration -> migrate onto safeToday as v3
    const looksLikeV1 =
      parsed.version === 1 || (Array.isArray(parsed.visits) && !('days' in parsed));

    if (looksLikeV1) {
      const emptyBaseIds = new Set<string>();
      const rawHelpers = Array.isArray(parsed.helpers) ? parsed.helpers : [];
      const helpers = rawHelpers
        .map((h, i) => sanitizeHelperMaster(h, i, emptyBaseIds))
        .filter((h): h is HelperMaster => h !== null);
      const validHelperIds = new Set(helpers.map((h) => h.id));

      const helperShifts: Record<string, DailyHelperShift> = {};
      helpers.forEach((h) => {
        helperShifts[h.id] = {
          helperId: h.id,
          working: true,
          availableStart: h.defaultAvailableStart,
          availableEnd: h.defaultAvailableEnd,
          timeSlots: h.defaultTimeSlots.map((s) => ({ ...s })),
        };
      });

      const clients: ClientMaster[] = [];
      const clientByLabel = new Map<string, ClientMaster>();
      const dailyVisits: DailyVisit[] = [];

      const rawVisits = Array.isArray(parsed.visits) ? parsed.visits : [];
      rawVisits.forEach((rawV, idx) => {
        if (!rawV || typeof rawV !== 'object') return;
        const obj = rawV as Record<string, unknown>;
        if (typeof obj.id !== 'string' || !obj.id.trim()) return;

        const label =
          typeof obj.clientLabel === 'string' && obj.clientLabel.trim()
            ? obj.clientLabel.trim()
            : `利用者${idx + 1}`;
        const requiredHelperId =
          typeof obj.requiredHelperId === 'string' && validHelperIds.has(obj.requiredHelperId)
            ? obj.requiredHelperId
            : null;

        const compat: Record<string, CompatibilityLevel> = {};
        if (Array.isArray(obj.ngHelperIds)) {
          obj.ngHelperIds.forEach((ngId) => {
            if (typeof ngId === 'string' && validHelperIds.has(ngId) && ngId !== requiredHelperId) {
              compat[ngId] = 'ng';
            }
          });
        }

        let client = clientByLabel.get(label);
        if (!client) {
          client = {
            id: `client_mig_${obj.id}`,
            clientLabel: label,
            memo: typeof obj.memo === 'string' ? obj.memo : '',
            location: isValidLatLng(obj.location) ? obj.location : null,
            requiredHelperId,
            compatibility: compat,
            preferredGender: 'any',
            requiredSkills: [],
            requiredStaff: 1,
          };
          clients.push(client);
          clientByLabel.set(label, client);
        } else {
          if (!client.location && isValidLatLng(obj.location)) {
            client.location = obj.location;
          }
          if (!client.memo && typeof obj.memo === 'string' && obj.memo) {
            client.memo = obj.memo;
          }
          if (!client.requiredHelperId && requiredHelperId) {
            client.requiredHelperId = requiredHelperId;
          }
          for (const [hId, lvl] of Object.entries(compat)) {
            if (hId !== client.requiredHelperId) {
              client.compatibility[hId] = lvl;
            }
          }
        }

        const durationNum = Number(obj.durationMin);
        dailyVisits.push({
          id: obj.id,
          clientId: client.id,
          windowStart: typeof obj.windowStart === 'string' ? obj.windowStart : '09:00',
          windowEnd: typeof obj.windowEnd === 'string' ? obj.windowEnd : '10:00',
          durationMin:
            Number.isFinite(durationNum) && durationNum >= 1 ? Math.round(durationNum) : 60,
        });
      });

      const days: Record<string, DailyPlan> = {};
      if (helpers.length > 0 || dailyVisits.length > 0 || parsed.routeResult) {
        days[safeToday] = {
          date: safeToday,
          helperShifts,
          visits: dailyVisits,
          routeResult: sanitizeRouteResult(parsed.routeResult),
        };
      }

      return {
        state: {
          version: 3,
          selectedDate: safeToday,
          bases: [],
          helpers,
          clients,
          days,
          settings,
        },
        storageError: null,
        recoveredFromCorrupt: false,
        migratedFromV1: true,
      };
    }

    return {
      state: createEmptyState(safeToday),
      storageError:
        '保存データの形式が想定と異なっていたため、安全な初期状態で起動しました。',
      recoveredFromCorrupt: true,
      migratedFromV1: false,
    };
  } catch {
    return {
      state: createEmptyState(safeToday),
      storageError:
        '端末内データの読み込みに失敗したため、初期状態で起動しました（ブラウザの保存設定をご確認ください）。',
      recoveredFromCorrupt: true,
      migratedFromV1: false,
    };
  }
}

export function loadAppState(): LoadResult {
  try {
    const rawText = window.localStorage.getItem(STORAGE_KEY);
    return parseAndMigrateRawState(rawText, getTodayDateKey());
  } catch {
    return {
      state: createEmptyState(),
      storageError:
        '端末内データの読み込みに失敗したため、初期状態で起動しました（ブラウザの保存設定をご確認ください）。',
      recoveredFromCorrupt: true,
      migratedFromV1: false,
    };
  }
}

export function saveAppState(state: AppState): string | null {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return null;
  } catch {
    return '端末内への保存に失敗しました。空き容量不足、またはプライベートブラウズ設定の可能性があります。';
  }
}

export function clearAllAppData(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.clear();
  } catch {
    // Ignore storage denial errors during wipe
  }
  try {
    window.sessionStorage.clear();
  } catch {
    // Ignore storage denial errors during wipe
  }
}
