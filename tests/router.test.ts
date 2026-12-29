import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type Helper,
  type TravelSettings,
  type Visit,
} from '../src/types/domain';
import { estimateTravel, haversineKm } from '../src/lib/distance';
import { computeRoutePlan } from '../src/lib/router';
import { createDummyData } from '../src/lib/dummyData';

function makeHelper(overrides: Partial<Helper> & { id: string; name: string }): Helper {
  return {
    availableStart: '08:30',
    availableEnd: '18:00',
    travelMode: 'bicycle',
    baseLocation: { lat: 35.703, lng: 139.58 },
    color: '#0F766E',
    ...overrides,
  };
}

function makeVisit(overrides: Partial<Visit> & { id: string; clientLabel: string }): Visit {
  return {
    memo: '',
    location: { lat: 35.705, lng: 139.582 },
    windowStart: '09:00',
    windowEnd: '10:00',
    durationMin: 45,
    requiredHelperId: null,
    ngHelperIds: [],
    ...overrides,
  };
}

describe('distance estimation', () => {
  it('returns 0 distance and buffer minutes for identical coordinates', () => {
    const p = { lat: 35.703, lng: 139.58 };
    expect(haversineKm(p, p)).toBeCloseTo(0, 5);
    const est = estimateTravel(p, p, 'walk', { ...DEFAULT_SETTINGS, prepBufferMin: 3 });
    expect(est.distanceKm).toBe(0);
    expect(est.minutes).toBe(3);
  });

  it('scales travel time with detour factor and travel mode speeds', () => {
    const a = { lat: 35.700, lng: 139.580 };
    const b = { lat: 35.709, lng: 139.580 }; // ~1 km north
    const walk = estimateTravel(a, b, 'walk', DEFAULT_SETTINGS);
    const bike = estimateTravel(a, b, 'bicycle', DEFAULT_SETTINGS);
    const car = estimateTravel(a, b, 'car', DEFAULT_SETTINGS);

    expect(walk.minutes).toBeGreaterThan(bike.minutes);
    expect(bike.minutes).toBeGreaterThan(car.minutes);

    const highDetour: TravelSettings = { ...DEFAULT_SETTINGS, detourFactor: 2.0 };
    const walkDetour = estimateTravel(a, b, 'walk', highDetour);
    expect(walkDetour.minutes).toBeGreaterThan(walk.minutes);
    expect(walkDetour.distanceKm).toBeGreaterThan(walk.distanceKm);
  });

  it('handles invalid non-positive speeds or detour factor safely without NaN', () => {
    const a = { lat: 35.700, lng: 139.580 };
    const b = { lat: 35.710, lng: 139.580 };
    const bad: TravelSettings = {
      speedsKmh: { walk: 0, bicycle: -5, car: Number.NaN },
      detourFactor: 0,
      prepBufferMin: -10,
    };
    const est = estimateTravel(a, b, 'car', bad);
    expect(Number.isFinite(est.minutes)).toBe(true);
    expect(est.minutes).toBeGreaterThan(0);
  });
});

describe('computeRoutePlan', () => {
  it('routes all 5 dummy visits with zero overlaps, NG compliance, and required compliance', () => {
    const { helpers, visits } = createDummyData();
    const visitMap = new Map(visits.map((v) => [v.id, v]));
    const result = computeRoutePlan(helpers, visits, DEFAULT_SETTINGS);

    expect(result.totalVisits).toBe(5);
    expect(result.assignedCount).toBe(5);
    expect(result.unassigned).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);

    for (const route of result.routes) {
      let prevEnd = -1;
      for (const stop of route.stops) {
        const v = visitMap.get(stop.visitId)!;
        // Required helper respected
        if (v.requiredHelperId) {
          expect(route.helperId).toBe(v.requiredHelperId);
        }
        // NG helper never assigned
        expect(v.ngHelperIds).not.toContain(route.helperId);
        // No overlap including travel
        expect(stop.arrivalMin).toBeGreaterThanOrEqual(prevEnd);
        expect(stop.serviceStartMin).toBeGreaterThanOrEqual(stop.arrivalMin);
        prevEnd = stop.serviceEndMin;
      }
    }
  });

  it('reports clear Japanese unassigned reasons for missing pin, invalid window, and required/NG conflicts', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA', availableStart: '09:00', availableEnd: '17:00' });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB', availableStart: '09:00', availableEnd: '17:00' });

    const visits: Visit[] = [
      makeVisit({ id: 'v_nopin', clientLabel: '利用者1', location: null }),
      makeVisit({
        id: 'v_short',
        clientLabel: '利用者2',
        windowStart: '09:00',
        windowEnd: '09:30',
        durationMin: 60,
      }),
      makeVisit({
        id: 'v_rev',
        clientLabel: '利用者3',
        windowStart: '11:00',
        windowEnd: '10:00',
        durationMin: 30,
      }),
      makeVisit({
        id: 'v_conflict',
        clientLabel: '利用者4',
        requiredHelperId: 'hA',
        ngHelperIds: ['hA'],
      }),
      makeVisit({
        id: 'v_allng',
        clientLabel: '利用者5',
        ngHelperIds: ['hA', 'hB'],
      }),
      makeVisit({
        id: 'v_missing_req',
        clientLabel: '利用者6',
        requiredHelperId: 'nonexistent',
      }),
    ];

    const result = computeRoutePlan([hA, hB], visits, DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.unassigned).toHaveLength(6);

    const byId = new Map(result.unassigned.map((u) => [u.visitId, u.reasons.join(' ')]));
    expect(byId.get('v_nopin')).toContain('地図ピンが未設定');
    expect(byId.get('v_short')).toContain('短いです');
    expect(byId.get('v_rev')).toContain('逆転');
    expect(byId.get('v_conflict')).toContain('NG担当');
    expect(byId.get('v_allng')).toContain('NG担当');
    expect(byId.get('v_missing_req')).toContain('存在しません');
  });

  it('detects time-overlap including travel time and explains conflicting visit', () => {
    const hA = makeHelper({
      id: 'hA',
      name: 'ヘルパーA',
      travelMode: 'walk',
      baseLocation: { lat: 35.700, lng: 139.580 },
      availableStart: '09:00',
      availableEnd: '12:00',
    });

    const visits: Visit[] = [
      makeVisit({
        id: 'v1',
        clientLabel: '利用者X',
        location: { lat: 35.701, lng: 139.580 },
        windowStart: '09:10',
        windowEnd: '10:00',
        durationMin: 45,
      }),
      makeVisit({
        id: 'v2',
        clientLabel: '利用者Y',
        location: { lat: 35.715, lng: 139.580 }, // far away (~1.5km north)
        windowStart: '09:40',
        windowEnd: '10:30',
        durationMin: 45,
      }),
    ];

    const result = computeRoutePlan([hA], visits, DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(1);
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].reasons.join(' ')).toMatch(/重複|間に合|完了できません/);
  });

  it('rescues a constrained visit via 1-move ejection when a flexible visit blocks the only eligible helper', () => {
    const hA = makeHelper({
      id: 'hA',
      name: 'ヘルパーA',
      baseLocation: { lat: 35.700, lng: 139.580 },
      availableStart: '09:00',
      availableEnd: '12:00',
    });
    const hB = makeHelper({
      id: 'hB',
      name: 'ヘルパーB',
      baseLocation: { lat: 35.700, lng: 139.580 },
      availableStart: '09:00',
      availableEnd: '12:00',
    });

    // Flexible visit near hA and hB
    const vFlex = makeVisit({
      id: 'v_flex',
      clientLabel: '利用者Flex',
      location: { lat: 35.701, lng: 139.580 },
      windowStart: '09:05',
      windowEnd: '10:05',
      durationMin: 55,
    });
    // Constrained visit that can only be done by hA
    const vReq = makeVisit({
      id: 'v_req',
      clientLabel: '利用者Req',
      location: { lat: 35.702, lng: 139.581 },
      windowStart: '09:10',
      windowEnd: '10:10',
      durationMin: 50,
      requiredHelperId: 'hA',
    });

    const result = computeRoutePlan([hA, hB], [vFlex, vReq], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(2);
    expect(result.unassigned).toHaveLength(0);
    const routeA = result.routes.find((r) => r.helperId === 'hA')!;
    const routeB = result.routes.find((r) => r.helperId === 'hB')!;
    expect(routeA.stops.map((s) => s.visitId)).toContain('v_req');
    expect(routeB.stops.map((s) => s.visitId)).toContain('v_flex');
  });

  it('orders visits to avoid unnecessary backtracking and reduce travel time', () => {
    const h = makeHelper({
      id: 'h1',
      name: 'ヘルパー1',
      travelMode: 'walk',
      baseLocation: { lat: 35.700, lng: 139.580 },
      availableStart: '09:00',
      availableEnd: '14:00',
    });

    const visits: Visit[] = [
      makeVisit({
        id: 'far',
        clientLabel: '遠方',
        location: { lat: 35.712, lng: 139.580 },
        windowStart: '09:00',
        windowEnd: '13:00',
        durationMin: 30,
      }),
      makeVisit({
        id: 'near',
        clientLabel: '近場',
        location: { lat: 35.702, lng: 139.580 },
        windowStart: '09:00',
        windowEnd: '13:00',
        durationMin: 30,
      }),
      makeVisit({
        id: 'mid',
        clientLabel: '中間',
        location: { lat: 35.707, lng: 139.580 },
        windowStart: '09:00',
        windowEnd: '13:00',
        durationMin: 30,
      }),
    ];

    const result = computeRoutePlan([h], visits, DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(3);
    const order = result.routes[0].stops.map((s) => s.visitId);
    expect(order).toEqual(['near', 'mid', 'far']);
  });

  it('completes 40 visits across 6 helpers quickly without hanging', () => {
    const helpers: Helper[] = Array.from({ length: 6 }, (_, i) =>
      makeHelper({
        id: `h_${i}`,
        name: `ヘルパー${i + 1}`,
        availableStart: '08:00',
        availableEnd: '19:00',
        baseLocation: { lat: 35.70 + (i % 3) * 0.004, lng: 139.575 + Math.floor(i / 3) * 0.008 },
      })
    );
    const visits: Visit[] = Array.from({ length: 40 }, (_, i) => {
      const startHour = 8 + Math.floor(i / 5);
      return makeVisit({
        id: `v_${i}`,
        clientLabel: `利用者${i + 1}`,
        location: {
          lat: 35.698 + ((i * 7) % 15) * 0.0012,
          lng: 139.572 + ((i * 11) % 15) * 0.0012,
        },
        windowStart: `${String(startHour).padStart(2, '0')}:00`,
        windowEnd: `${String(Math.min(18, startHour + 2)).padStart(2, '0')}:30`,
        durationMin: 40,
      });
    });

    const t0 = Date.now();
    const result = computeRoutePlan(helpers, visits, DEFAULT_SETTINGS);
    const elapsed = Date.now() - t0;

    expect(elapsed).toBeLessThan(1000);
    expect(result.totalVisits).toBe(40);
    expect(result.assignedCount + result.unassigned.length).toBe(40);
  });

  it('warns when helper base location is missing and still routes cleanly', () => {
    const h = makeHelper({ id: 'h1', name: 'ヘルパーA', baseLocation: null });
    const v = makeVisit({ id: 'v1', clientLabel: '利用者A' });
    const result = computeRoutePlan([h], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(1);
    expect(result.warnings.join(' ')).toContain('出発拠点ピンが未設定');
  });
});

describe('4-level compatibility and daily shifts', () => {
  it('strictly excludes × NG from compatibility map and reports Japanese reason', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA' });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB' });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者1',
      compatibility: { hA: 'ng', hB: 'ng' },
    });

    const result = computeRoutePlan([hA, hB], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.unassigned).toHaveLength(1);
    expect(result.unassigned[0].reasons.join(' ')).toContain('NG担当');
  });

  it('prefers ◎ (preferred) over ○ (normal) when travel difference is within 15 minutes', () => {
    // hNormal is right next to visit (~0.1km), hPref is ~1.2km away (~8 min by bike < 15 min bonus)
    const hNormal = makeHelper({
      id: 'hNormal',
      name: 'ヘルパー普通',
      baseLocation: { lat: 35.705, lng: 139.582 },
    });
    const hPref = makeHelper({
      id: 'hPref',
      name: 'ヘルパー優先',
      baseLocation: { lat: 35.716, lng: 139.582 },
    });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者◎',
      location: { lat: 35.705, lng: 139.582 },
      compatibility: { hPref: 'preferred' },
    });

    const result = computeRoutePlan([hNormal, hPref], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(1);
    expect(result.preferredAssignedCount).toBe(1);
    const prefRoute = result.routes.find((r) => r.helperId === 'hPref')!;
    expect(prefRoute.stops).toHaveLength(1);
    expect(prefRoute.stops[0].compatibility).toBe('preferred');
  });

  it('yields ◎ (preferred) to ○ (normal) when ◎ causes excessive travel (> 15 min penalty)', () => {
    // Walk 4km/h with 1.3 detour: ~2.0km straight => ~2.6km road => ~39 min!
    const hNormal = makeHelper({
      id: 'hNormal',
      name: 'ヘルパー近場',
      travelMode: 'walk',
      baseLocation: { lat: 35.700, lng: 139.580 },
    });
    const hPref = makeHelper({
      id: 'hPref',
      name: 'ヘルパー遠方◎',
      travelMode: 'walk',
      baseLocation: { lat: 35.718, lng: 139.580 },
    });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者バランス',
      location: { lat: 35.700, lng: 139.580 },
      windowStart: '09:00',
      windowEnd: '11:30',
      durationMin: 45,
      compatibility: { hPref: 'preferred' },
    });

    const result = computeRoutePlan([hNormal, hPref], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(1);
    const normalRoute = result.routes.find((r) => r.helperId === 'hNormal')!;
    expect(normalRoute.stops).toHaveLength(1);
    expect(normalRoute.stops[0].compatibility).toBe('normal');
  });

  it('strictly avoids △ (avoid) when another eligible helper can handle the visit', () => {
    const hAvoid = makeHelper({
      id: 'hAvoid',
      name: 'ヘルパー△',
      baseLocation: { lat: 35.705, lng: 139.582 },
    });
    const hOther = makeHelper({
      id: 'hOther',
      name: 'ヘルパー○',
      baseLocation: { lat: 35.725, lng: 139.582 }, // much farther away, still feasible
    });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者△',
      location: { lat: 35.705, lng: 139.582 },
      windowStart: '09:00',
      windowEnd: '12:00',
      durationMin: 45,
      compatibility: { hAvoid: 'avoid' },
    });

    const result = computeRoutePlan([hAvoid, hOther], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(1);
    expect(result.avoidAssignedCount).toBe(0);
    const otherRoute = result.routes.find((r) => r.helperId === 'hOther')!;
    expect(otherRoute.stops).toHaveLength(1);
  });

  it('falls back to △ (avoid) only when no other helper is available and attaches Japanese reason', () => {
    const hAvoid = makeHelper({
      id: 'hAvoid',
      name: 'ヘルパーA',
      working: true,
    });
    const hOff = makeHelper({
      id: 'hOff',
      name: 'ヘルパーB',
      working: false,
    });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者Fallback',
      compatibility: { hAvoid: 'avoid' },
    });

    const result = computeRoutePlan([hAvoid, hOff], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(1);
    expect(result.avoidAssignedCount).toBe(1);
    const routeA = result.routes.find((r) => r.helperId === 'hAvoid')!;
    expect(routeA.stops[0].compatibility).toBe('avoid');
    expect(routeA.stops[0].compatibilityNote).toContain('ヘルパーB');
    expect(routeA.stops[0].compatibilityNote).toContain('お休み');
  });

  it('excludes non-working helper and reports clear Japanese reason when required', () => {
    const hOff = makeHelper({
      id: 'hOff',
      name: 'ヘルパー休み',
      working: false,
    });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者必須',
      requiredHelperId: 'hOff',
    });

    const result = computeRoutePlan([hOff], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.unassigned[0].reasons.join(' ')).toContain('お休み');
  });
});

describe('multi-slot shifts (mid-day breaks)', () => {
  it('rejects a visit strictly inside the mid-day break window', () => {
    const h = makeHelper({
      id: 'h_split',
      name: 'ヘルパー中抜け',
      timeSlots: [
        { start: '08:30', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ],
    });
    const v = makeVisit({
      id: 'v_break',
      clientLabel: '休憩中訪問',
      windowStart: '12:10',
      windowEnd: '12:50',
      durationMin: 30,
    });

    const result = computeRoutePlan([h], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.unassigned[0].reasons.join(' ')).toContain('休憩・中抜け');
  });

  it('rejects a visit straddling the break boundary', () => {
    const h = makeHelper({
      id: 'h_split',
      name: 'ヘルパー中抜け',
      timeSlots: [
        { start: '08:30', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ],
    });
    const v = makeVisit({
      id: 'v_straddle',
      clientLabel: 'またぎ訪問',
      windowStart: '11:30',
      windowEnd: '12:30',
      durationMin: 60,
    });

    const result = computeRoutePlan([h], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.unassigned).toHaveLength(1);
  });

  it('does not allow travel to occur during the break before the afternoon slot starts', () => {
    const h = makeHelper({
      id: 'h_split',
      name: 'ヘルパー中抜け',
      travelMode: 'walk',
      baseLocation: { lat: 35.700, lng: 139.580 },
      timeSlots: [
        { start: '08:30', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ],
    });
    // ~1km away by walk -> ~20 min travel from base; afternoon starts 13:00 so earliest serviceStart is ~13:20 -> ends 14:20 > 14:00
    const v = makeVisit({
      id: 'v_tight_pm',
      clientLabel: '午後ギリギリ',
      location: { lat: 35.709, lng: 139.580 },
      windowStart: '13:00',
      windowEnd: '14:00',
      durationMin: 60,
    });

    const result = computeRoutePlan([h], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.unassigned).toHaveLength(1);
  });

  it('assigns morning and afternoon visits around break and sets afterBreak metadata', () => {
    const h = makeHelper({
      id: 'h_split',
      name: 'ヘルパー中抜け',
      baseLocation: { lat: 35.703, lng: 139.580 },
      timeSlots: [
        { start: '08:30', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ],
    });
    const vAm = makeVisit({
      id: 'v_am',
      clientLabel: '午前訪問',
      location: { lat: 35.705, lng: 139.581 },
      windowStart: '09:00',
      windowEnd: '10:30',
      durationMin: 60,
    });
    const vPm = makeVisit({
      id: 'v_pm',
      clientLabel: '午後訪問',
      location: { lat: 35.704, lng: 139.578 },
      windowStart: '13:30',
      windowEnd: '15:00',
      durationMin: 60,
    });

    const result = computeRoutePlan([h], [vAm, vPm], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(2);
    const stops = result.routes[0].stops;
    expect(stops[0].visitId).toBe('v_am');
    expect(stops[0].slotIndex).toBe(0);
    expect(stops[1].visitId).toBe('v_pm');
    expect(stops[1].slotIndex).toBe(1);
    expect(stops[1].afterBreak).toBe(true);
    expect(stops[1].breakStartMin).toBe(12 * 60);
    expect(stops[1].breakEndMin).toBe(13 * 60);
    expect(stops[1].departPrevMin).toBeGreaterThanOrEqual(13 * 60);
  });

  it('warns and excludes helper when shift slots overlap', () => {
    const h = makeHelper({
      id: 'h_overlap',
      name: 'ヘルパー重複',
      timeSlots: [
        { start: '09:00', end: '13:00' },
        { start: '12:00', end: '17:00' },
      ],
    });
    const v = makeVisit({ id: 'v1', clientLabel: '利用者1' });

    const result = computeRoutePlan([h], [v], DEFAULT_SETTINGS);
    expect(result.assignedCount).toBe(0);
    expect(result.warnings.join(' ')).toContain('重複');
  });
});
