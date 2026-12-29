import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatWeekRangeLabel,
  getWeekDays,
  getWeekStartMonday,
  parseDateKey,
} from '../src/lib/date';
import { copyDayPlan, resolveDayHelpers, resolveDayVisits } from '../src/lib/schedule';
import { parseAndMigrateRawState } from '../src/lib/storage';
import { createDummyV2Data } from '../src/lib/dummyData';
import { DEFAULT_SETTINGS, type AppState } from '../src/types/domain';

describe('date utilities', () => {
  it('validates YYYY-MM-DD strictly and rejects invalid calendar dates', () => {
    expect(parseDateKey('2026-12-29')).not.toBeNull();
    expect(parseDateKey('2026-02-31')).toBeNull();
    expect(parseDateKey('2026-13-01')).toBeNull();
    expect(parseDateKey('not-a-date')).toBeNull();
  });

  it('computes Monday-Sunday weeks accurately across year boundary', () => {
    // 2026-12-29 is Tuesday -> Monday is 2026-12-28, Sunday is 2027-01-03
    expect(getWeekStartMonday('2026-12-29')).toBe('2026-12-28');
    expect(getWeekStartMonday('2027-01-03')).toBe('2026-12-28');
    expect(addDays('2026-12-29', 7)).toBe('2027-01-05');
    expect(addDays('2027-01-05', -7)).toBe('2026-12-29');

    const days = getWeekDays('2026-12-28');
    expect(days).toHaveLength(7);
    expect(days[0].dateKey).toBe('2026-12-28');
    expect(days[0].weekdayLabel).toBe('月');
    expect(days[6].dateKey).toBe('2027-01-03');
    expect(days[6].weekdayLabel).toBe('日');
    expect(formatWeekRangeLabel('2026-12-28')).toBe('2026年12月28日〜2027年1月3日');
  });
});

describe('v1 -> v2 automatic migration and corrupt recovery', () => {
  it('migrates legacy v1 single-day data into today with ngHelperIds converted to × NG', () => {
    const v1 = {
      version: 1,
      helpers: [
        {
          id: 'h1',
          name: 'ヘルパーA',
          availableStart: '08:30',
          availableEnd: '17:00',
          travelMode: 'bicycle',
          baseLocation: { lat: 35.703, lng: 139.58 },
          color: '#0F766E',
        },
        {
          id: 'h2',
          name: 'ヘルパーB',
          availableStart: '09:00',
          availableEnd: '16:00',
          travelMode: 'walk',
          baseLocation: { lat: 35.701, lng: 139.576 },
          color: '#2563EB',
        },
      ],
      visits: [
        {
          id: 'v1',
          clientLabel: '利用者A',
          memo: 'サンプルメモ',
          location: { lat: 35.706, lng: 139.582 },
          windowStart: '09:00',
          windowEnd: '10:00',
          durationMin: 45,
          requiredHelperId: 'h1',
          ngHelperIds: ['h2'],
        },
      ],
      settings: DEFAULT_SETTINGS,
      routeResult: {
        calculatedAt: '09:00',
        routes: [],
        unassigned: [],
        warnings: [],
        totalVisits: 1,
        assignedCount: 0,
        totalTravelMin: 0,
        totalDistanceKm: 0,
      },
    };

    const res = parseAndMigrateRawState(JSON.stringify(v1), '2026-12-29');
    expect(res.migratedFromV1).toBe(true);
    expect(res.recoveredFromCorrupt).toBe(false);
    expect(res.state.version).toBe(3);
    expect(res.state.bases).toEqual([]);
    expect(res.state.selectedDate).toBe('2026-12-29');
    expect(res.state.helpers).toHaveLength(2);
    expect(res.state.helpers[0].defaultTimeSlots).toEqual([{ start: '08:30', end: '17:00' }]);
    expect(res.state.clients).toHaveLength(1);
    expect(res.state.clients[0].compatibility.h2).toBe('ng');
    expect(res.state.clients[0].requiredHelperId).toBe('h1');

    const migratedDay = res.state.days['2026-12-29'];
    expect(migratedDay).toBeDefined();
    expect(migratedDay.helperShifts.h1.timeSlots).toEqual([{ start: '08:30', end: '17:00' }]);
    expect(migratedDay.visits).toHaveLength(1);
    expect(migratedDay.routeResult?.calculatedAt).toBe('09:00');

    const resolvedVisits = resolveDayVisits(res.state.clients, migratedDay);
    expect(resolvedVisits[0].ngHelperIds).toContain('h2');
  });

  it('recovers safely from corrupted JSON or unknown schema without throwing', () => {
    const corrupt = parseAndMigrateRawState('{bad json', '2026-12-29');
    expect(corrupt.recoveredFromCorrupt).toBe(true);
    expect(corrupt.state.version).toBe(3);
    expect(corrupt.state.helpers).toHaveLength(0);

    const unknown = parseAndMigrateRawState(JSON.stringify({ version: 99 }), '2026-12-29');
    expect(unknown.recoveredFromCorrupt).toBe(true);
    expect(unknown.state.version).toBe(3);
  });

  it('prunes dangling helper/client references and strips normal/conflicting compatibility entries on v2 load', () => {
    const v2 = {
      version: 2,
      selectedDate: '2026-12-29',
      helpers: [
        {
          id: 'h1',
          name: 'ヘルパーA',
          defaultAvailableStart: '09:00',
          defaultAvailableEnd: '17:00',
          travelMode: 'walk',
          baseLocation: null,
          color: '#0F766E',
        },
      ],
      clients: [
        {
          id: 'c1',
          clientLabel: '利用者1',
          memo: '',
          location: null,
          requiredHelperId: 'h1',
          compatibility: {
            h1: 'ng', // conflicts with requiredHelperId -> must be stripped
            ghost: 'preferred', // dangling helper -> must be stripped
          },
        },
      ],
      days: {
        '2026-12-29': {
          date: '2026-12-29',
          helperShifts: {},
          visits: [
            { id: 'v_ok', clientId: 'c1', windowStart: '09:00', windowEnd: '10:00', durationMin: 45 },
            { id: 'v_dangling', clientId: 'missing', windowStart: '11:00', windowEnd: '12:00', durationMin: 30 },
          ],
          routeResult: null,
        },
        'bad-key': { date: 'bad-key', helperShifts: {}, visits: [], routeResult: null },
      },
      settings: DEFAULT_SETTINGS,
    };

    const res = parseAndMigrateRawState(JSON.stringify(v2), '2026-12-29');
    expect(res.recoveredFromCorrupt).toBe(false);
    expect(res.state.version).toBe(3);
    expect(res.state.helpers[0].defaultTimeSlots).toEqual([{ start: '09:00', end: '17:00' }]);
    expect(res.state.clients[0].compatibility).toEqual({});
    expect(res.state.days['bad-key']).toBeUndefined();
    expect(res.state.days['2026-12-29'].visits).toHaveLength(1);
    expect(res.state.days['2026-12-29'].visits[0].id).toBe('v_ok');
  });
});

describe('copyDayPlan and shared masters', () => {
  it('copies visits and optionally helper shifts without mutating source date and reuses shared clientId', () => {
    const dummy = createDummyV2Data('2026-12-29');
    const state: AppState = {
      version: 3,
      selectedDate: '2026-12-29',
      bases: dummy.bases,
      helpers: dummy.helpers,
      clients: dummy.clients,
      days: {
        '2026-12-29': {
          ...dummy.dayPlan,
          helperShifts: {
            ...dummy.dayPlan.helperShifts,
            dummy_helper_b: {
              helperId: 'dummy_helper_b',
              working: false,
              availableStart: '09:00',
              availableEnd: '16:00',
              timeSlots: [{ start: '09:00', end: '16:00' }],
            },
          },
          routeResult: {
            calculatedAt: '10:00',
            routes: [],
            unassigned: [],
            warnings: [],
            totalVisits: 5,
            assignedCount: 5,
            totalTravelMin: 20,
            totalDistanceKm: 2,
          },
        },
      },
      settings: DEFAULT_SETTINGS,
    };

    const copied = copyDayPlan(state, '2026-12-29', '2027-01-05', true);
    const src = copied.days['2026-12-29'];
    const dst = copied.days['2027-01-05'];

    expect(src.visits).toHaveLength(5);
    expect(src.routeResult).not.toBeNull();
    expect(dst.visits).toHaveLength(5);
    expect(dst.routeResult).toBeNull(); // cleared for recalculation
    expect(dst.visits[0].clientId).toBe(src.visits[0].clientId); // shared master reused
    expect(dst.visits[0].id).not.toBe(src.visits[0].id); // fresh visit ID

    const dstHelpers = resolveDayHelpers(copied.helpers, dst);
    expect(dstHelpers.find((h) => h.id === 'dummy_helper_b')?.working).toBe(false);

    // Without copying shifts -> helper defaults back to working: true
    const copiedVisitsOnly = copyDayPlan(state, '2026-12-29', '2027-01-06', false);
    const dstOnlyHelpers = resolveDayHelpers(
      copiedVisitsOnly.helpers,
      copiedVisitsOnly.days['2027-01-06']
    );
    expect(dstOnlyHelpers.find((h) => h.id === 'dummy_helper_b')?.working).toBe(true);
  });
});
