import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type AppState,
  type Helper,
  type RoutePlanResult,
  type Visit,
} from '../src/types/domain';
import { computeRoutePlan } from '../src/lib/router';
import {
  assignUnassignedVisit,
  evaluateManualSequence,
  moveStopToHelper,
  previewStopPlacement,
  reorderStopInHelper,
  unassignStop,
} from '../src/lib/manualRoute';
import { computeWorkloadSummary } from '../src/lib/workload';
import { formatRouteForLine } from '../src/lib/lineFormat';
import { createEmptyState, parseAndMigrateRawState } from '../src/lib/storage';

const BASE_LOC = { lat: 35.7032, lng: 139.5798 };
const NEAR_A = { lat: 35.7042, lng: 139.5802 };
const NEAR_B = { lat: 35.7052, lng: 139.5806 };
// ~2.5km away from BASE_LOC
const FAR_LOC = { lat: 35.725, lng: 139.595 };

function makeHelper(overrides: Partial<Helper> = {}): Helper {
  return {
    id: 'h1',
    name: 'ヘルパーA',
    availableStart: '09:00',
    availableEnd: '17:00',
    timeSlots: [{ start: '09:00', end: '17:00' }],
    travelMode: 'bicycle',
    baseLocation: BASE_LOC,
    color: '#0F766E',
    working: true,
    ...overrides,
  };
}

function makeVisit(overrides: Partial<Visit> = {}): Visit {
  return {
    id: 'v1',
    clientLabel: '利用者A',
    memo: '鍵ボックス1234',
    location: NEAR_A,
    windowStart: '09:00',
    windowEnd: '12:00',
    durationMin: 60,
    requiredHelperId: null,
    ngHelperIds: [],
    compatibility: {},
    ...overrides,
  };
}

describe('manual route adjustment & constraint warnings', () => {
  it('recalculates clean manual move and reorder with zero warnings', () => {
    const h1 = makeHelper({ id: 'h1', name: 'ヘルパーA' });
    const h2 = makeHelper({ id: 'h2', name: 'ヘルパーB', travelMode: 'car' });
    const v1 = makeVisit({ id: 'v1', clientLabel: '利用者1', windowStart: '09:30', windowEnd: '11:00', durationMin: 30, location: NEAR_A });
    const v2 = makeVisit({ id: 'v2', clientLabel: '利用者2', windowStart: '11:00', windowEnd: '12:30', durationMin: 30, location: NEAR_B });

    const auto = computeRoutePlan([h1, h2], [v1, v2], DEFAULT_SETTINGS);
    const moved = moveStopToHelper(auto, 'v2', 'h1', 1, [h1, h2], [v1, v2], DEFAULT_SETTINGS);

    expect(moved.manuallyEdited).toBe(true);
    expect(moved.manualEditCount).toBe(1);
    expect(moved.errorStopCount).toBe(0);
    expect(moved.warningStopCount).toBe(0);
    expect(moved.assignedCount).toBe(2);

    const h1Route = moved.routes.find((r) => r.helperId === 'h1')!;
    expect(h1Route.stops.some((s) => s.visitId === 'v2')).toBe(true);

    // Move v2 ahead of v1 — wait or clean shift depends on time window
    const reordered = reorderStopInHelper(moved, 'h1', 'v1', 0, [h1, h2], [v1, v2], DEFAULT_SETTINGS);
    expect(reordered.manualEditCount).toBe(2);
    const h1After = reordered.routes.find((r) => r.helperId === 'h1')!;
    expect(h1After.stops[0].visitId).toBe('v1');
    expect(h1After.stops[0].order).toBe(1);
    expect(h1After.stops[1].order).toBe(2);
  });

  it('detects direct time-overlap and reversed order while keeping forced stops', () => {
    const h1 = makeHelper();
    const v1 = makeVisit({ id: 'v1', clientLabel: '利用者1', windowStart: '10:00', windowEnd: '11:00', durationMin: 60 });
    const v2 = makeVisit({ id: 'v2', clientLabel: '利用者2', windowStart: '10:00', windowEnd: '11:00', durationMin: 60, location: NEAR_B });

    const visitMap = new Map([v1, v2].map((v) => [v.id, v]));
    const helperMap = new Map([[h1.id, h1]]);

    const evalOverlap = evaluateManualSequence(h1, ['v1', 'v2'], visitMap, helperMap, DEFAULT_SETTINGS);
    expect(evalOverlap.stops).toHaveLength(2);
    expect(evalOverlap.stops[1].manualWarnings?.some((w) => w.kind === 'time-overlap')).toBe(true);
    expect(evalOverlap.errorStopCount).toBe(1);

    // Reversed chronological order
    const vEarly = makeVisit({ id: 've', clientLabel: '早め', windowStart: '09:00', windowEnd: '10:00', durationMin: 45 });
    const vLate = makeVisit({ id: 'vl', clientLabel: '遅め', windowStart: '11:00', windowEnd: '12:00', durationMin: 45 });
    const evalRev = evaluateManualSequence(
      h1,
      ['vl', 've'],
      new Map([vEarly, vLate].map((v) => [v.id, v])),
      helperMap,
      DEFAULT_SETTINGS
    );
    const revWarn = evalRev.stops[1].manualWarnings?.find((w) => w.kind === 'time-overlap');
    expect(revWarn).toBeDefined();
    expect(revWarn?.message).toContain('前後');
  });

  it('detects insufficient-travel when previous visit ends before start but travel pushes past window', () => {
    const h1 = makeHelper({ travelMode: 'walk', baseLocation: BASE_LOC });
    const v1 = makeVisit({ id: 'v1', clientLabel: '利用者1', location: BASE_LOC, windowStart: '09:00', windowEnd: '10:00', durationMin: 60 });
    // Ends at 10:00, v2 is ~2.5km away (~48min walk), window 10:10-11:10 (60m) -> latestValidStart is 10:10
    const v2 = makeVisit({ id: 'v2', clientLabel: '遠方利用者', location: FAR_LOC, windowStart: '10:10', windowEnd: '11:10', durationMin: 60 });

    const res = evaluateManualSequence(
      h1,
      ['v1', 'v2'],
      new Map([v1, v2].map((v) => [v.id, v])),
      new Map([[h1.id, h1]]),
      DEFAULT_SETTINGS
    );
    expect(res.stops[1].manualWarnings?.some((w) => w.kind === 'insufficient-travel')).toBe(true);
  });

  it('detects break-overlap and outside-shift warnings', () => {
    const hBreak = makeHelper({
      availableStart: '08:30',
      availableEnd: '17:00',
      timeSlots: [
        { start: '08:30', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ],
    });
    const vInBreak = makeVisit({ id: 'vb', clientLabel: '休憩中', windowStart: '12:00', windowEnd: '13:00', durationMin: 45 });
    const vEarly = makeVisit({ id: 've', clientLabel: '早朝', windowStart: '07:00', windowEnd: '08:00', durationMin: 45 });

    const evalBreak = evaluateManualSequence(
      hBreak,
      ['vb'],
      new Map([[vInBreak.id, vInBreak]]),
      new Map([[hBreak.id, hBreak]]),
      DEFAULT_SETTINGS
    );
    expect(evalBreak.stops[0].manualWarnings?.some((w) => w.kind === 'break-overlap')).toBe(true);

    const evalOutside = evaluateManualSequence(
      hBreak,
      ['ve'],
      new Map([[vEarly.id, vEarly]]),
      new Map([[hBreak.id, hBreak]]),
      DEFAULT_SETTINGS
    );
    expect(evalOutside.stops[0].manualWarnings?.some((w) => w.kind === 'outside-shift')).toBe(true);
  });

  it('detects helper-off, compatibility-ng, compatibility-avoid, and required-helper-mismatch', () => {
    const hOff = makeHelper({ id: 'h1', name: 'ヘルパーA', working: false });
    const hOther = makeHelper({ id: 'h2', name: 'ヘルパーB', working: true });
    const vNg = makeVisit({
      id: 'vng',
      clientLabel: 'NG先',
      requiredHelperId: 'h2',
      ngHelperIds: ['h1'],
      compatibility: { h1: 'ng' },
    });
    const vAvoid = makeVisit({
      id: 'vav',
      clientLabel: '回避先',
      compatibility: { h2: 'avoid' },
    });

    const helperMap = new Map([hOff, hOther].map((h) => [h.id, h]));

    const resNg = evaluateManualSequence(hOff, ['vng'], new Map([[vNg.id, vNg]]), helperMap, DEFAULT_SETTINGS);
    const ngKinds = resNg.stops[0].manualWarnings?.map((w) => w.kind) ?? [];
    expect(ngKinds).toContain('helper-off');
    expect(ngKinds).toContain('required-helper-mismatch');
    expect(ngKinds).toContain('compatibility-ng');

    const resAvoid = evaluateManualSequence(hOther, ['vav'], new Map([[vAvoid.id, vAvoid]]), helperMap, DEFAULT_SETTINGS);
    expect(resAvoid.stops[0].manualWarnings?.some((w) => w.kind === 'compatibility-avoid' && w.severity === 'warn')).toBe(true);
    expect(resAvoid.errorStopCount).toBe(0);
    expect(resAvoid.warningStopCount).toBe(1);
  });

  it('supports unassignStop, assignUnassignedVisit, and previewStopPlacement round-trip', () => {
    const h1 = makeHelper({ id: 'h1', name: 'ヘルパーA' });
    const v1 = makeVisit({ id: 'v1', clientLabel: '利用者1', windowStart: '09:30', windowEnd: '11:00', durationMin: 45 });
    const auto = computeRoutePlan([h1], [v1], DEFAULT_SETTINGS);

    const unassigned = unassignStop(auto, 'v1', [h1], [v1], DEFAULT_SETTINGS);
    expect(unassigned.assignedCount).toBe(0);
    expect(unassigned.unassigned).toHaveLength(1);
    expect(unassigned.unassigned[0].visitId).toBe('v1');
    expect(unassigned.manuallyEdited).toBe(true);

    const preview = previewStopPlacement(unassigned, 'v1', 'h1', 0, [h1], [v1], DEFAULT_SETTINGS);
    expect(preview).not.toBeNull();
    expect(preview!.warnings).toHaveLength(0);

    const reassigned = assignUnassignedVisit(unassigned, 'v1', 'h1', 0, [h1], [v1], DEFAULT_SETTINGS);
    expect(reassigned.assignedCount).toBe(1);
    expect(reassigned.unassigned).toHaveLength(0);
    expect(reassigned.manualEditCount).toBe(2);
  });
});

describe('workload balance summary', () => {
  it('detects high-load, high-travel, has-room, and overall imbalance flags', () => {
    const hBusy = makeHelper({
      id: 'h1',
      name: 'ヘルパーA',
      timeSlots: [{ start: '09:00', end: '12:00' }], // 180m
    });
    const hFree = makeHelper({
      id: 'h2',
      name: 'ヘルパーB',
      timeSlots: [{ start: '09:00', end: '12:00' }], // 180m
    });

    const routeResult: RoutePlanResult = {
      calculatedAt: '09:00',
      routes: [
        {
          helperId: 'h1',
          stops: [
            { visitId: 'v1', order: 1, departPrevMin: 540, arrivalMin: 565, serviceStartMin: 565, serviceEndMin: 625, travelFromPrevMin: 25, distanceFromPrevKm: 3, waitMin: 0, fromBase: true },
            { visitId: 'v2', order: 2, departPrevMin: 625, arrivalMin: 650, serviceStartMin: 650, serviceEndMin: 710, travelFromPrevMin: 25, distanceFromPrevKm: 3, waitMin: 0, fromBase: false },
          ],
          totalCareMin: 110,
          totalTravelMin: 50, // active 160 / 180 = 89%, travel ratio = 31%
          totalDistanceKm: 6,
          totalWaitMin: 0,
        },
        {
          helperId: 'h2',
          stops: [],
          totalCareMin: 0,
          totalTravelMin: 0,
          totalDistanceKm: 0,
          totalWaitMin: 0,
        },
      ],
      unassigned: [],
      warnings: [],
      totalVisits: 2,
      assignedCount: 2,
      totalTravelMin: 50,
      totalDistanceKm: 6,
    };

    const summary = computeWorkloadSummary([hBusy, hFree], routeResult);
    expect(summary.hasImbalance).toBe(true);

    const busyItem = summary.items.find((i) => i.helperId === 'h1')!;
    expect(busyItem.utilizationPct).toBe(89);
    expect(busyItem.travelRatioPct).toBe(31);
    expect(busyItem.flags.some((f) => f.kind === 'high-load')).toBe(true);
    expect(busyItem.flags.some((f) => f.kind === 'high-travel')).toBe(true);

    const freeItem = summary.items.find((i) => i.helperId === 'h2')!;
    expect(freeItem.flags.some((f) => f.kind === 'has-room')).toBe(true);
  });
});

describe('LINE copy formatter & storage persistence', () => {
  it('omits memos by default and reflects manual edits immediately', () => {
    const h1 = makeHelper({ id: 'h1', name: 'ヘルパーA' });
    const h2 = makeHelper({ id: 'h2', name: 'ヘルパーB' });
    const v1 = makeVisit({
      id: 'v1',
      clientLabel: '利用者X',
      memo: '絶対に出してはいけない住所1-2-3',
      compatibility: { h2: 'ng' },
    });

    const auto = computeRoutePlan([h1, h2], [v1], DEFAULT_SETTINGS);
    const forced = moveStopToHelper(auto, 'v1', 'h2', 0, [h1, h2], [v1], DEFAULT_SETTINGS);

    const defaultText = formatRouteForLine('2026-12-29', [h1, h2], [v1], forced);
    expect(defaultText).toContain('手動調整あり');
    expect(defaultText).toContain('ヘルパーB');
    expect(defaultText).toContain('利用者X');
    expect(defaultText).toContain('⚠要確認');
    expect(defaultText).not.toContain('絶対に出してはいけない住所1-2-3');

    const withMemo = formatRouteForLine('2026-12-29', [h1, h2], [v1], forced, {
      includeMemo: true,
    });
    expect(withMemo).toContain('絶対に出してはいけない住所1-2-3');
  });

  it('preserves manuallyEdited metadata and manualWarnings across storage reload', () => {
    const state: AppState = createEmptyState('2026-12-29');
    state.days['2026-12-29'] = {
      date: '2026-12-29',
      helperShifts: {},
      visits: [],
      routeResult: {
        calculatedAt: '09:00',
        routes: [
          {
            helperId: 'h1',
            stops: [
              {
                visitId: 'v1',
                order: 1,
                departPrevMin: 540,
                arrivalMin: 550,
                serviceStartMin: 550,
                serviceEndMin: 600,
                travelFromPrevMin: 10,
                distanceFromPrevKm: 1,
                waitMin: 0,
                fromBase: true,
                manualWarnings: [
                  {
                    kind: 'compatibility-ng',
                    severity: 'error',
                    message: 'NG担当です。',
                  },
                ],
              },
            ],
            totalCareMin: 50,
            totalTravelMin: 10,
            totalDistanceKm: 1,
            totalWaitMin: 0,
          },
        ],
        unassigned: [],
        warnings: [],
        totalVisits: 1,
        assignedCount: 1,
        totalTravelMin: 10,
        totalDistanceKm: 1,
        manuallyEdited: true,
        manualEditCount: 3,
        lastManualEditAt: '09:15',
        warningStopCount: 1,
        errorStopCount: 1,
      },
    };

    const loaded = parseAndMigrateRawState(JSON.stringify(state), '2026-12-29');
    const saved = loaded.state.days['2026-12-29'].routeResult!;
    expect(saved.manuallyEdited).toBe(true);
    expect(saved.manualEditCount).toBe(3);
    expect(saved.lastManualEditAt).toBe('09:15');
    expect(saved.errorStopCount).toBe(1);
    expect(saved.routes[0].stops[0].manualWarnings?.[0].kind).toBe('compatibility-ng');
  });
});
