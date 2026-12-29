export type TravelMode = 'walk' | 'bicycle' | 'car';

export type CompatibilityLevel = 'preferred' | 'normal' | 'avoid' | 'ng';

export const COMPATIBILITY_ORDER: readonly CompatibilityLevel[] = [
  'preferred',
  'normal',
  'avoid',
  'ng',
] as const;

export const COMPATIBILITY_META: Record<
  CompatibilityLevel,
  { symbol: string; label: string; shortLabel: string }
> = {
  preferred: { symbol: '◎', label: '優先', shortLabel: '◎優先' },
  normal: { symbol: '○', label: '普通', shortLabel: '○普通' },
  avoid: { symbol: '△', label: 'できれば避ける', shortLabel: '△回避' },
  ng: { symbol: '×', label: 'NG', shortLabel: '×NG' },
};

export type Gender = 'unspecified' | 'female' | 'male';

export type GenderPreference = 'any' | 'female' | 'male';

export type RequiredStaffCount = 1 | 2;

export const GENDER_LABELS: Record<Gender, string> = {
  unspecified: '指定なし',
  female: '女性',
  male: '男性',
};

export const GENDER_PREF_LABELS: Record<GenderPreference, string> = {
  any: '指定なし',
  female: '女性限定',
  male: '男性限定',
};

export const PRESET_SKILLS: readonly string[] = [
  '喀痰吸引',
  '経管栄養',
  '重度訪問',
  '認知症ケア',
  '入浴介助',
  '移動・移乗介助',
] as const;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TimeSlot {
  start: string; // HH:MM
  end: string;   // HH:MM
}

/**
 * Reusable saved departure base preset ("よく使う拠点リスト").
 */
export interface BaseLocationMaster {
  id: string;
  name: string;
  location: LatLng;
}

/**
 * Resolved helper view for a specific date (used by router & map).
 */
export interface Helper {
  id: string;
  name: string;
  availableStart: string; // HH:MM (first slot start)
  availableEnd: string;   // HH:MM (last slot end)
  timeSlots?: TimeSlot[]; // multi-slot shift windows (e.g. morning + afternoon)
  travelMode: TravelMode;
  basePresetId?: string | null;
  baseLocation: LatLng | null;
  baseLabel?: string;
  color: string;
  working?: boolean;
  gender?: Gender;
  skills?: string[];
}

export function getHelperGender(helper: Pick<Helper, 'gender'>): Gender {
  return helper.gender === 'female' || helper.gender === 'male' ? helper.gender : 'unspecified';
}

export function getHelperSkills(helper: Pick<Helper, 'skills'>): string[] {
  return Array.isArray(helper.skills) ? helper.skills : [];
}

export function getHelperTimeSlots(
  helper: Pick<Helper, 'timeSlots' | 'availableStart' | 'availableEnd'>
): TimeSlot[] {
  if (Array.isArray(helper.timeSlots) && helper.timeSlots.length > 0) {
    return helper.timeSlots;
  }
  return [{ start: helper.availableStart, end: helper.availableEnd }];
}

/**
 * Resolved visit view for a specific date (used by router & map).
 */
export interface Visit {
  id: string;
  clientId?: string;
  clientLabel: string;
  memo: string;
  location: LatLng | null;
  windowStart: string; // HH:MM
  windowEnd: string;   // HH:MM
  durationMin: number;
  requiredHelperId: string | null;
  ngHelperIds: string[];
  compatibility?: Record<string, CompatibilityLevel>;
  preferredGender?: GenderPreference;
  requiredSkills?: string[];
  requiredStaff?: RequiredStaffCount;
}

export function getVisitCompatibility(
  visit: Pick<Visit, 'compatibility' | 'ngHelperIds'>,
  helperId: string
): CompatibilityLevel {
  if (visit.compatibility?.[helperId] === 'ng' || visit.ngHelperIds.includes(helperId)) {
    return 'ng';
  }
  return visit.compatibility?.[helperId] ?? 'normal';
}

export function getVisitRequiredStaff(
  visit: Pick<Visit, 'requiredStaff'>
): RequiredStaffCount {
  return visit.requiredStaff === 2 ? 2 : 1;
}

export function getVisitPreferredGender(
  visit: Pick<Visit, 'preferredGender'>
): GenderPreference {
  return visit.preferredGender === 'female' || visit.preferredGender === 'male'
    ? visit.preferredGender
    : 'any';
}

export function getVisitRequiredSkills(visit: Pick<Visit, 'requiredSkills'>): string[] {
  return Array.isArray(visit.requiredSkills) ? visit.requiredSkills : [];
}

export function matchesGenderRequirement(
  helper: Pick<Helper, 'gender'>,
  visit: Pick<Visit, 'preferredGender'>
): boolean {
  const pref = getVisitPreferredGender(visit);
  if (pref === 'any') return true;
  return getHelperGender(helper) === pref;
}

export function getMissingSkills(
  helper: Pick<Helper, 'skills'>,
  visit: Pick<Visit, 'requiredSkills'>
): string[] {
  const required = getVisitRequiredSkills(visit);
  if (required.length === 0) return [];
  const owned = new Set(getHelperSkills(helper).map((s) => s.trim()));
  return required.filter((s) => s.trim() && !owned.has(s.trim()));
}

/**
 * Shared helper master reused across all calendar dates.
 */
export interface HelperMaster {
  id: string;
  name: string;
  defaultAvailableStart: string; // HH:MM
  defaultAvailableEnd: string;   // HH:MM
  defaultTimeSlots: TimeSlot[];
  travelMode: TravelMode;
  basePresetId?: string | null;
  baseLocation: LatLng | null;
  baseLabel?: string;
  color: string;
  gender?: Gender;
  skills?: string[];
}

/**
 * Shared client master reused across all calendar dates.
 */
export interface ClientMaster {
  id: string;
  clientLabel: string;
  memo: string;
  location: LatLng | null;
  requiredHelperId: string | null;
  compatibility: Record<string, CompatibilityLevel>;
  preferredGender?: GenderPreference;
  requiredSkills?: string[];
  requiredStaff?: RequiredStaffCount;
}

/**
 * Per-date helper shift override (supports multiple slots for breaks/split shifts).
 */
export interface DailyHelperShift {
  helperId: string;
  working: boolean;
  availableStart: string; // HH:MM (first slot start)
  availableEnd: string;   // HH:MM (last slot end)
  timeSlots: TimeSlot[];
}

/**
 * Per-date visit entry referencing ClientMaster.
 */
export interface DailyVisit {
  id: string;
  clientId: string;
  windowStart: string; // HH:MM
  windowEnd: string;   // HH:MM
  durationMin: number;
  dayMemo?: string;
  requiredStaff?: RequiredStaffCount;
}

/**
 * Stored plan for a single calendar date (YYYY-MM-DD).
 */
export interface DailyPlan {
  date: string;
  helperShifts: Record<string, DailyHelperShift>;
  visits: DailyVisit[];
  routeResult: RoutePlanResult | null;
}

export interface TravelSettings {
  speedsKmh: {
    walk: number;
    bicycle: number;
    car: number;
  };
  detourFactor: number;
  prepBufferMin: number;
}

export type StopWarningSeverity = 'error' | 'warn';

export type StopWarningKind =
  | 'time-overlap'
  | 'insufficient-travel'
  | 'break-overlap'
  | 'outside-shift'
  | 'window-overrun'
  | 'compatibility-ng'
  | 'compatibility-avoid'
  | 'required-helper-mismatch'
  | 'helper-off'
  | 'missing-pin'
  | 'gender-mismatch'
  | 'missing-skill'
  | 'two-person-shortage'
  | 'two-person-time-mismatch';

export interface StopWarning {
  kind: StopWarningKind;
  severity: StopWarningSeverity;
  message: string;
}

export type ResultViewMode = 'list' | 'timeline';

export interface RouteStop {
  visitId: string;
  order: number; // 1-indexed
  departPrevMin: number;
  arrivalMin: number;
  serviceStartMin: number;
  serviceEndMin: number;
  travelFromPrevMin: number;
  distanceFromPrevKm: number;
  waitMin: number;
  fromBase: boolean;
  compatibility?: CompatibilityLevel;
  compatibilityNote?: string;
  slotIndex?: number;
  afterBreak?: boolean;
  breakStartMin?: number;
  breakEndMin?: number;
  manualWarnings?: StopWarning[];
  requiredStaff?: RequiredStaffCount;
  partnerHelperIds?: string[];
}

export interface HelperRoute {
  helperId: string;
  stops: RouteStop[];
  totalTravelMin: number;
  totalDistanceKm: number;
  totalCareMin: number;
  totalWaitMin: number;
}

export interface UnassignedVisit {
  visitId: string;
  clientLabel: string;
  reasons: string[];
  suggestion: string;
  shortfallCount?: number;
  requiredStaff?: RequiredStaffCount;
}

export interface RoutePlanResult {
  calculatedAt: string;
  routes: HelperRoute[];
  unassigned: UnassignedVisit[];
  warnings: string[];
  totalVisits: number;
  assignedCount: number;
  totalTravelMin: number;
  totalDistanceKm: number;
  avoidAssignedCount?: number;
  preferredAssignedCount?: number;
  manuallyEdited?: boolean;
  manualEditCount?: number;
  lastManualEditAt?: string;
  warningStopCount?: number;
  errorStopCount?: number;
}

export interface ParsedVisitDraft {
  id: string;
  lineNumber: number;
  rawLine: string;
  included: boolean;
  clientLabel: string;
  windowStart: string;
  windowEnd: string;
  durationMin: number;
  memo: string;
  errors: string[];
  warnings: string[];
}

export interface AppState {
  version: 3;
  selectedDate: string;
  bases: BaseLocationMaster[];
  helpers: HelperMaster[];
  clients: ClientMaster[];
  days: Record<string, DailyPlan>;
  settings: TravelSettings;
}

export type PinPickTarget =
  | { kind: 'helper-base'; helperId?: string; label: string }
  | { kind: 'visit-location'; visitId?: string; clientId?: string; label: string }
  | { kind: 'base-preset'; baseId?: string; label: string }
  | null;

export type ActiveTab = 'helpers' | 'visits' | 'results' | 'map';

export const DEFAULT_SETTINGS: TravelSettings = {
  speedsKmh: {
    walk: 4,
    bicycle: 12,
    car: 25,
  },
  detourFactor: 1.3,
  prepBufferMin: 0,
};

export const HELPER_COLORS = [
  '#0F766E',
  '#2563EB',
  '#D97706',
  '#7C3AED',
  '#E11D48',
  '#059669',
  '#0284C7',
  '#C2410C',
] as const;

export const TRAVEL_MODE_LABELS: Record<TravelMode, string> = {
  walk: '徒歩',
  bicycle: '自転車',
  car: '車',
};

export const DEFAULT_MAP_CENTER: LatLng = {
  lat: 35.7031,
  lng: 139.5798,
};
