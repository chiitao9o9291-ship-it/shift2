import {
  DEFAULT_SETTINGS,
  HELPER_COLORS,
  type AppState,
  type Helper,
  type LatLng,
  type RoutePlanResult,
  type TravelMode,
  type TravelSettings,
  type Visit,
} from '../types/domain';
import { sanitizeSettings } from './distance';

export const STORAGE_KEY = 'shift2_helper_route_planner_v1';

export function createEmptyState(): AppState {
  return {
    version: 1,
    helpers: [],
    visits: [],
    settings: {
      speedsKmh: { ...DEFAULT_SETTINGS.speedsKmh },
      detourFactor: DEFAULT_SETTINGS.detourFactor,
      prepBufferMin: DEFAULT_SETTINGS.prepBufferMin,
    },
    routeResult: null,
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

function sanitizeHelper(raw: unknown, idx: number): Helper | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  return {
    id: obj.id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `ヘルパー${idx + 1}`,
    availableStart: typeof obj.availableStart === 'string' ? obj.availableStart : '09:00',
    availableEnd: typeof obj.availableEnd === 'string' ? obj.availableEnd : '17:00',
    travelMode: isTravelMode(obj.travelMode) ? obj.travelMode : 'bicycle',
    baseLocation: isValidLatLng(obj.baseLocation) ? obj.baseLocation : null,
    baseLabel: typeof obj.baseLabel === 'string' ? obj.baseLabel : '',
    color:
      typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color)
        ? obj.color
        : HELPER_COLORS[idx % HELPER_COLORS.length],
  };
}

function sanitizeVisit(raw: unknown, idx: number, validHelperIds: Set<string>): Visit | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  const durationNum = Number(obj.durationMin);
  const requiredHelperId =
    typeof obj.requiredHelperId === 'string' && validHelperIds.has(obj.requiredHelperId)
      ? obj.requiredHelperId
      : null;
  const ngHelperIds = Array.isArray(obj.ngHelperIds)
    ? Array.from(
        new Set(
          obj.ngHelperIds.filter(
            (id): id is string =>
              typeof id === 'string' && validHelperIds.has(id) && id !== requiredHelperId
          )
        )
      )
    : [];

  return {
    id: obj.id,
    clientLabel:
      typeof obj.clientLabel === 'string' && obj.clientLabel.trim()
        ? obj.clientLabel.trim()
        : `利用者${idx + 1}`,
    memo: typeof obj.memo === 'string' ? obj.memo : '',
    location: isValidLatLng(obj.location) ? obj.location : null,
    windowStart: typeof obj.windowStart === 'string' ? obj.windowStart : '09:00',
    windowEnd: typeof obj.windowEnd === 'string' ? obj.windowEnd : '10:00',
    durationMin: Number.isFinite(durationNum) && durationNum >= 1 ? Math.round(durationNum) : 60,
    requiredHelperId,
    ngHelperIds,
  };
}

function sanitizeRouteResult(raw: unknown): RoutePlanResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.routes) || !Array.isArray(obj.unassigned)) return null;
  return {
    calculatedAt: typeof obj.calculatedAt === 'string' ? obj.calculatedAt : '',
    routes: obj.routes as RoutePlanResult['routes'],
    unassigned: obj.unassigned as RoutePlanResult['unassigned'],
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings.filter((w): w is string => typeof w === 'string')
      : [],
    totalVisits: typeof obj.totalVisits === 'number' ? obj.totalVisits : 0,
    assignedCount: typeof obj.assignedCount === 'number' ? obj.assignedCount : 0,
    totalTravelMin: typeof obj.totalTravelMin === 'number' ? obj.totalTravelMin : 0,
    totalDistanceKm: typeof obj.totalDistanceKm === 'number' ? obj.totalDistanceKm : 0,
  };
}

export interface LoadResult {
  state: AppState;
  storageError: string | null;
  recoveredFromCorrupt: boolean;
}

export function loadAppState(): LoadResult {
  try {
    const rawText = window.localStorage.getItem(STORAGE_KEY);
    if (!rawText) {
      return { state: createEmptyState(), storageError: null, recoveredFromCorrupt: false };
    }
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { state: createEmptyState(), storageError: null, recoveredFromCorrupt: true };
    }

    const rawHelpers = Array.isArray(parsed.helpers) ? parsed.helpers : [];
    const helpers = rawHelpers
      .map((h, i) => sanitizeHelper(h, i))
      .filter((h): h is Helper => h !== null);
    const helperIds = new Set(helpers.map((h) => h.id));

    const rawVisits = Array.isArray(parsed.visits) ? parsed.visits : [];
    const visits = rawVisits
      .map((v, i) => sanitizeVisit(v, i, helperIds))
      .filter((v): v is Visit => v !== null);

    const settings = sanitizeSettings(
      (parsed.settings as TravelSettings) || DEFAULT_SETTINGS
    );

    const routeResult = sanitizeRouteResult(parsed.routeResult);

    return {
      state: {
        version: 1,
        helpers,
        visits,
        settings,
        routeResult,
      },
      storageError: null,
      recoveredFromCorrupt: false,
    };
  } catch {
    return {
      state: createEmptyState(),
      storageError:
        '端末内データの読み込みに失敗したため、初期状態で起動しました（ブラウザの保存設定をご確認ください）。',
      recoveredFromCorrupt: true,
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
