export type TravelMode = 'walk' | 'bicycle' | 'car';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Helper {
  id: string;
  name: string;
  availableStart: string; // HH:MM
  availableEnd: string;   // HH:MM
  travelMode: TravelMode;
  baseLocation: LatLng | null;
  baseLabel?: string;
  color: string;
}

export interface Visit {
  id: string;
  clientLabel: string;
  memo: string;
  location: LatLng | null;
  windowStart: string; // HH:MM
  windowEnd: string;   // HH:MM
  durationMin: number;
  requiredHelperId: string | null;
  ngHelperIds: string[];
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
  version: 1;
  helpers: Helper[];
  visits: Visit[];
  settings: TravelSettings;
  routeResult: RoutePlanResult | null;
}

export type PinPickTarget =
  | { kind: 'helper-base'; helperId?: string; label: string }
  | { kind: 'visit-location'; visitId?: string; label: string }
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
