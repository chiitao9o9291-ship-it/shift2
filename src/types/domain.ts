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

export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * Resolved helper view for a specific date (used by router & map).
 */
export interface Helper {
  id: string;
  name: string;
  availableStart: string; // HH:MM
  availableEnd: string;   // HH:MM
  travelMode: TravelMode;
  baseLocation: LatLng | null;
  baseLabel?: string;
  color: string;
  working?: boolean;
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

/**
 * Shared helper master reused across all calendar dates.
 */
export interface HelperMaster {
  id: string;
  name: string;
  defaultAvailableStart: string; // HH:MM
  defaultAvailableEnd: string;   // HH:MM
  travelMode: TravelMode;
  baseLocation: LatLng | null;
  baseLabel?: string;
  color: string;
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
}

/**
 * Per-date helper shift override.
 */
export interface DailyHelperShift {
  helperId: string;
  working: boolean;
  availableStart: string; // HH:MM
  availableEnd: string;   // HH:MM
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
  version: 2;
  selectedDate: string;
  helpers: HelperMaster[];
  clients: ClientMaster[];
  days: Record<string, DailyPlan>;
  settings: TravelSettings;
}

export type PinPickTarget =
  | { kind: 'helper-base'; helperId?: string; label: string }
  | { kind: 'visit-location'; visitId?: string; clientId?: string; label: string }
  | null;

export type ActiveTab = 'helpers' | 'visits' | 'results';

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
