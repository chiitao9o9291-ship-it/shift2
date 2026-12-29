import { DEFAULT_SETTINGS, type LatLng, type TravelMode, type TravelSettings } from '../types/domain';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Calculates great-circle (straight-line) distance in kilometers between two coordinates.
 */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_KM * c;
}

function clampFinite(value: number, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function sanitizeSettings(settings: TravelSettings): TravelSettings {
  return {
    speedsKmh: {
      walk: clampFinite(settings?.speedsKmh?.walk, DEFAULT_SETTINGS.speedsKmh.walk, 0.5, 20),
      bicycle: clampFinite(settings?.speedsKmh?.bicycle, DEFAULT_SETTINGS.speedsKmh.bicycle, 1, 50),
      car: clampFinite(settings?.speedsKmh?.car, DEFAULT_SETTINGS.speedsKmh.car, 5, 120),
    },
    detourFactor: clampFinite(settings?.detourFactor, DEFAULT_SETTINGS.detourFactor, 1.0, 5.0),
    prepBufferMin: Math.round(
      clampFinite(settings?.prepBufferMin, DEFAULT_SETTINGS.prepBufferMin, 0, 120)
    ),
  };
}

export interface TravelEstimate {
  minutes: number;
  distanceKm: number;
  straightKm: number;
}

/**
 * Estimates road distance and travel duration from straight-line distance × detour factor ÷ speed.
 */
export function estimateTravel(
  a: LatLng,
  b: LatLng,
  mode: TravelMode,
  settings: TravelSettings
): TravelEstimate {
  const safe = sanitizeSettings(settings);
  const straightKm = haversineKm(a, b);
  if (!Number.isFinite(straightKm) || straightKm < 0.01) {
    return {
      minutes: safe.prepBufferMin,
      distanceKm: 0,
      straightKm: 0,
    };
  }

  const roadKm = straightKm * safe.detourFactor;
  const speedKmh = safe.speedsKmh[mode] || DEFAULT_SETTINGS.speedsKmh.walk;
  const moveMin = Math.max(1, Math.ceil((roadKm / speedKmh) * 60));

  return {
    minutes: moveMin + safe.prepBufferMin,
    distanceKm: Math.round(roadKm * 100) / 100,
    straightKm: Math.round(straightKm * 100) / 100,
  };
}
