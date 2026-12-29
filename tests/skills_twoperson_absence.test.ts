import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  type AppState,
  type Helper,
  type Visit,
} from '../src/types/domain';
import { computeRoutePlan } from '../src/lib/router';
import {
  assignUnassignedVisit,
  evaluateManualSequence,
  moveStopToHelper,
  recalculateManualRoutePlan,
  unassignStop,
} from '../src/lib/manualRoute';
import { planAbsenceReassignment } from '../src/lib/reassignment';
import { formatRouteForLine } from '../src/lib/lineFormat';
import { computeWorkloadSummary } from '../src/lib/workload';
import { decryptAppState, encryptAppState } from '../src/lib/backup';
import { parseAndMigrateRawState } from '../src/lib/storage';
import { createDummyV3Data } from '../src/lib/dummyData';

const BASE_LOC = { lat: 35.7032, lng: 139.5798 };
const LOC_A = { lat: 35.7042, lng: 139.5802 };
const LOC_B = { lat: 35.7052, lng: 139.5806 };
const LOC_C = { lat: 35.7062, lng: 139.5812 };

function makeHelper(overrides: Partial<Helper> & { id: string; name: string }): Helper {
  return {
    availableStart: '09:00',
    availableEnd: '17:00',
    timeSlots: [{ start: '09:00', end: '17:00' }],
    travelMode: 'bicycle',
    baseLocation: BASE_LOC,
    color: '#0F766E',
    working: true,
    gender: 'unspecified',
    skills: [],
    ...overrides,
  };
}

function makeVisit(overrides: Partial<Visit> & { id: string; clientLabel: string }): Visit {
  return {
    memo: '秘匿メモ123',
    location: LOC_A,
    windowStart: '09:00',
    windowEnd: '12:00',
    durationMin: 60,
    requiredHelperId: null,
    ngHelperIds: [],
    compatibility: {},
    preferredGender: 'any',
    requiredSkills: [],
    requiredStaff: 1,
    ...overrides,
  };
}

describe('gender and required skills filtering', () => {
  it('assigns only helpers satisfying preferredGender and ALL requiredSkills (preset + custom)', () => {
    const hMale = makeHelper({
      id: 'hM',
      name: '男性ヘルパー',
      gender: 'male',
      skills: ['喀痰吸引', 'カスタム手技'],
    });
    const hFemaleMissing = makeHelper({
      id: 'hF1',
      name: '女性ヘルパー1',
      gender: 'female',
      skills: ['喀痰吸引'],
    });
    const hFemaleOk = makeHelper({
      id: 'hF2',
      name: '女性ヘルパー2',
      gender: 'female',
      skills: ['喀痰吸引', 'カスタム手技'],
    });

    const vStrict = makeVisit({
      id: 'v1',
      clientLabel: '利用者S',
      preferredGender: 'female',
      requiredSkills: ['喀痰吸引', 'カスタム手技'],
    });

    const res = computeRoutePlan([hMale, hFemaleMissing, hFemaleOk], [vStrict], DEFAULT_SETTINGS);
    expect(res.assignedCount).toBe(1);
    expect(res.unassigned).toHaveLength(0);

    const assignedRoute = res.routes.find((r) => r.stops.length > 0)!;
    expect(assignedRoute.helperId).toBe('hF2');

    // When the only matching helper is off-duty -> unassigned with clear Japanese reasons
    const resFail = computeRoutePlan(
      [hMale, hFemaleMissing, { ...hFemaleOk, working: false }],
      [vStrict],
      DEFAULT_SETTINGS
    );
    expect(resFail.assignedCount).toBe(0);
    expect(resFail.unassigned).toHaveLength(1);
    expect(resFail.unassigned[0].reasons.join(' ')).toContain('女性限定');
    expect(resFail.unassigned[0].reasons.join(' ')).toContain('カスタム手技');
  });
});

describe('2-person care routing, LINE copy, workload, and shortfall detection', () => {
  it('places 2 distinct helpers at the exact same start/end time, counts unique visits, and prints pair in LINE copy', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA', color: '#0F766E' });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB', color: '#2563EB' });
    const vPair = makeVisit({
      id: 'vp',
      clientLabel: '利用者P',
      windowStart: '13:30',
      windowEnd: '15:00',
      durationMin: 60,
      requiredStaff: 2,
      memo: '絶対に標準で出さないメモ',
    });

    const res = computeRoutePlan([hA, hB], [vPair], DEFAULT_SETTINGS);
    expect(res.totalVisits).toBe(1);
    expect(res.assignedCount).toBe(1); // unique visit count, NOT 2!
    expect(res.unassigned).toHaveLength(0);

    const stopA = res.routes.find((r) => r.helperId === 'hA')!.stops[0];
    const stopB = res.routes.find((r) => r.helperId === 'hB')!.stops[0];
    expect(stopA.visitId).toBe('vp');
    expect(stopB.visitId).toBe('vp');
    expect(stopA.serviceStartMin).toBe(stopB.serviceStartMin);
    expect(stopA.serviceEndMin).toBe(stopB.serviceEndMin);
    expect(stopA.partnerHelperIds).toEqual(['hB']);
    expect(stopB.partnerHelperIds).toEqual(['hA']);

    // Workload accurately reflects each helper's 60 min care time without loss or double-counting
    const wl = computeWorkloadSummary([hA, hB], res);
    expect(wl.items.find((i) => i.helperId === 'hA')!.careMin).toBe(60);
    expect(wl.items.find((i) => i.helperId === 'hB')!.careMin).toBe(60);
    expect(wl.items.find((i) => i.helperId === 'hA')!.twoPersonCount).toBe(1);

    // LINE copy includes 2人介助 + partner name and keeps memo OFF by default
    const lineText = formatRouteForLine('2026-12-29', [hA, hB], [vPair], res);
    expect(lineText).toContain('2人介助・ペア：ヘルパーB');
    expect(lineText).toContain('2人介助・ペア：ヘルパーA');
    expect(lineText).not.toContain('絶対に標準で出さないメモ');
  });

  it('reports 1-person shortfall cleanly instead of marking a 2-person visit complete', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA', skills: ['喀痰吸引'] });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB', skills: [] }); // missing skill
    const vPair = makeVisit({
      id: 'vp',
      clientLabel: '利用者2名枠',
      requiredStaff: 2,
      requiredSkills: ['喀痰吸引'],
    });

    const res = computeRoutePlan([hA, hB], [vPair], DEFAULT_SETTINGS);
    expect(res.assignedCount).toBe(0);
    expect(res.routes.every((r) => r.stops.length === 0)).toBe(true);
    expect(res.unassigned).toHaveLength(1);
    expect(res.unassigned[0].requiredStaff).toBe(2);
    expect(res.unassigned[0].shortfallCount).toBe(1);
    expect(res.unassigned[0].reasons[0]).toContain('あと1名不足');
  });
});

describe('manual adjustment warnings for gender, skills, and 2-person care', () => {
  it('flags gender-mismatch and missing-skill when manually forced', () => {
    const hM = makeHelper({ id: 'hM', name: '男性', gender: 'male', skills: [] });
    const v = makeVisit({
      id: 'v1',
      clientLabel: '利用者G',
      preferredGender: 'female',
      requiredSkills: ['経管栄養'],
    });

    const ev = evaluateManualSequence(
      hM,
      ['v1'],
      new Map([[v.id, v]]),
      new Map([[hM.id, hM]]),
      DEFAULT_SETTINGS
    );
    const kinds = ev.stops[0].manualWarnings?.map((w) => w.kind) ?? [];
    expect(kinds).toContain('gender-mismatch');
    expect(kinds).toContain('missing-skill');
    expect(ev.errorStopCount).toBe(1);
  });

  it('preserves partner on unassignStop with sourceHelperId, flags shortage, and restores sync on reassign', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA' });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB' });
    const hC = makeHelper({ id: 'hC', name: 'ヘルパーC' });
    const vPair = makeVisit({
      id: 'vp',
      clientLabel: '利用者P',
      windowStart: '13:00',
      windowEnd: '15:00',
      durationMin: 60,
      requiredStaff: 2,
    });

    const auto = computeRoutePlan([hA, hB, hC], [vPair], DEFAULT_SETTINGS);
    const removedOne = unassignStop(auto, 'vp', [hA, hB, hC], [vPair], DEFAULT_SETTINGS, 'hA');
    expect(removedOne.assignedCount).toBe(0);

    const hBRoute = removedOne.routes.find((r) => r.helperId === 'hB')!;
    expect(hBRoute.stops).toHaveLength(1);
    expect(
      hBRoute.stops[0].manualWarnings?.some((w) => w.kind === 'two-person-shortage')
    ).toBe(true);
    expect(removedOne.unassigned[0].shortfallCount).toBe(1);

    // Prevent placing duplicate on hB
    const dupAttempt = assignUnassignedVisit(removedOne, 'vp', 'hB', 0, [hA, hB, hC], [vPair], DEFAULT_SETTINGS);
    expect(dupAttempt.assignedCount).toBe(0);

    // Assign missing slot to hC -> synchronized with hB!
    const restored = assignUnassignedVisit(removedOne, 'vp', 'hC', 0, [hA, hB, hC], [vPair], DEFAULT_SETTINGS);
    expect(restored.assignedCount).toBe(1);
    expect(restored.unassigned).toHaveLength(0);
    const stopB = restored.routes.find((r) => r.helperId === 'hB')!.stops[0];
    const stopC = restored.routes.find((r) => r.helperId === 'hC')!.stops[0];
    expect(stopB.serviceStartMin).toBe(stopC.serviceStartMin);
    expect(stopB.partnerHelperIds).toEqual(['hC']);
    expect(stopC.partnerHelperIds).toEqual(['hB']);
    expect(restored.errorStopCount).toBe(0);
  });

  it('detects two-person-time-mismatch when partner schedules drift apart', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA' });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB' });
    const vEarly = makeVisit({
      id: 've',
      clientLabel: '先約',
      windowStart: '12:30',
      windowEnd: '13:30',
      durationMin: 60,
      location: LOC_B,
    });
    const vPair = makeVisit({
      id: 'vp',
      clientLabel: 'ペア先',
      windowStart: '13:00',
      windowEnd: '15:00',
      durationMin: 60,
      requiredStaff: 2,
      location: LOC_C,
    });

    const base = computeRoutePlan([hA, hB], [vPair], DEFAULT_SETTINGS);
    // Force hA to have vEarly before vPair so hA starts vPair later than hB
    const seqMap = new Map<string, string[]>([
      ['hA', ['ve', 'vp']],
      ['hB', ['vp']],
    ]);
    const mismatched = recalculateManualRoutePlan(base, seqMap, [hA, hB], [vEarly, vPair], DEFAULT_SETTINGS);
    const stopA = mismatched.routes.find((r) => r.helperId === 'hA')!.stops.find((s) => s.visitId === 'vp')!;
    const stopB = mismatched.routes.find((r) => r.helperId === 'hB')!.stops.find((s) => s.visitId === 'vp')!;
    expect(stopA.serviceStartMin).not.toBe(stopB.serviceStartMin);
    expect(stopA.manualWarnings?.some((w) => w.kind === 'two-person-time-mismatch')).toBe(true);
    expect(stopB.manualWarnings?.some((w) => w.kind === 'two-person-time-mismatch')).toBe(true);
  });
});

describe('sudden absence auto-reassignment', () => {
  it('reassigns normal and 2-person single-slot stops without disturbing other helpers', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA', gender: 'female', skills: ['喀痰吸引'] });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB', gender: 'male', skills: [] });
    const hC = makeHelper({ id: 'hC', name: 'ヘルパーC', gender: 'female', skills: ['喀痰吸引'] });

    const v1 = makeVisit({
      id: 'v1',
      clientLabel: '利用者1',
      location: LOC_A,
      windowStart: '09:30',
      windowEnd: '10:30',
      durationMin: 45,
      preferredGender: 'female',
      requiredSkills: ['喀痰吸引'],
    });
    const vPair = makeVisit({
      id: 'vp',
      clientLabel: '2人介助先',
      location: LOC_B,
      windowStart: '13:30',
      windowEnd: '15:00',
      durationMin: 60,
      requiredStaff: 2,
    });
    const vBKeep = makeVisit({
      id: 'vb',
      clientLabel: 'ヘルパーB既存',
      location: LOC_C,
      windowStart: '10:00',
      windowEnd: '11:00',
      durationMin: 45,
    });

    const initial = computeRoutePlan([hA, hB, hC], [v1, vPair, vBKeep], DEFAULT_SETTINGS);
    const hAOrigRoute = initial.routes.find((r) => r.helperId === 'hA')!;
    // Ensure hA is absent and has at least v1 assigned (move v1 to hA if needed for deterministic test)
    const deterministic = hAOrigRoute.stops.some((s) => s.visitId === 'v1')
      ? initial
      : moveStopToHelper(initial, 'v1', 'hA', 0, [hA, hB, hC], [v1, vPair, vBKeep], DEFAULT_SETTINGS);

    // Ensure vPair is held by hA and hB
    const pairStopOnA = deterministic.routes.find((r) => r.helperId === 'hA')!.stops.find((s) => s.visitId === 'vp');
    const prep = pairStopOnA
      ? deterministic
      : moveStopToHelper(
          deterministic,
          'vp',
          'hA',
          deterministic.routes.find((r) => r.helperId === 'hA')!.stops.length,
          [hA, hB, hC],
          [v1, vPair, vBKeep],
          DEFAULT_SETTINGS,
          deterministic.routes.find((r) => r.helperId !== 'hB' && r.stops.some((s) => s.visitId === 'vp'))?.helperId
        );

    const bKeepBefore = prep.routes
      .find((r) => r.helperId === 'hB')!
      .stops.find((s) => s.visitId === 'vb')?.serviceStartMin;

    const plan = planAbsenceReassignment(
      'hA',
      [hA, hB, hC],
      [v1, vPair, vBKeep],
      prep,
      DEFAULT_SETTINGS
    );

    expect(plan.unreassigned).toHaveLength(0);
    expect(plan.reassigned.length).toBeGreaterThanOrEqual(1);
    expect(plan.nextRouteResult.routes.find((r) => r.helperId === 'hA')!.stops).toHaveLength(0);

    // hB's existing single-person stop should remain untouched
    const bKeepAfter = plan.nextRouteResult.routes
      .find((r) => r.helperId === 'hB')!
      .stops.find((s) => s.visitId === 'vb')?.serviceStartMin;
    if (bKeepBefore !== undefined) {
      expect(bKeepAfter).toBe(bKeepBefore);
    }

    // Replaced 2-person visit must stay synchronized
    const nextPairStops = plan.nextRouteResult.routes.flatMap((r) =>
      r.stops.filter((s) => s.visitId === 'vp').map((s) => ({ helperId: r.helperId, stop: s }))
    );
    expect(nextPairStops).toHaveLength(2);
    expect(nextPairStops[0].stop.serviceStartMin).toBe(nextPairStops[1].stop.serviceStartMin);
    expect(nextPairStops[0].helperId).not.toBe('hA');
    expect(nextPairStops[1].helperId).not.toBe('hA');
  });

  it('reports unreassigned items clearly when no working replacement meets constraints', () => {
    const hA = makeHelper({ id: 'hA', name: 'ヘルパーA', gender: 'female', skills: ['喀痰吸引'] });
    const hB = makeHelper({ id: 'hB', name: 'ヘルパーB', gender: 'male', skills: [] });
    const vOnlyFemale = makeVisit({
      id: 'vf',
      clientLabel: '女性吸引先',
      preferredGender: 'female',
      requiredSkills: ['喀痰吸引'],
    });
    const vPair = makeVisit({
      id: 'vp',
      clientLabel: '2人介助先',
      windowStart: '13:00',
      windowEnd: '15:00',
      durationMin: 60,
      requiredStaff: 2,
    });

    const initial = computeRoutePlan([hA, hB], [vOnlyFemale, vPair], DEFAULT_SETTINGS);
    const plan = planAbsenceReassignment(
      'hA',
      [hA, hB],
      [vOnlyFemale, vPair],
      initial,
      DEFAULT_SETTINGS
    );

    expect(plan.reassigned).toHaveLength(0);
    expect(plan.unreassigned).toHaveLength(2);
    const pairFail = plan.unreassigned.find((u) => u.visitId === 'vp')!;
    expect(pairFail.isTwoPerson).toBe(true);
    expect(pairFail.shortfallCount).toBe(1);
    expect(pairFail.reasons[0]).toContain('あと1名不足');
  });
});

describe('encrypted backup round-trip and legacy backfill for Phase 3-C fields', () => {
  it('round-trips gender, skills, preferredGender, requiredSkills, and requiredStaff cleanly', async () => {
    const dummy = createDummyV3Data('2026-12-29');
    dummy.helpers[0].skills = ['喀痰吸引', 'カスタムケア'];
    dummy.clients[0].preferredGender = 'female';
    dummy.clients[0].requiredSkills = ['喀痰吸引', 'カスタムケア'];

    const state: AppState = {
      version: 3,
      selectedDate: '2026-12-29',
      bases: dummy.bases,
      helpers: dummy.helpers,
      clients: dummy.clients,
      days: { '2026-12-29': dummy.dayPlan },
      settings: DEFAULT_SETTINGS,
    };

    const encrypted = await encryptAppState(state, 'phase3c-pass');
    expect(encrypted).not.toContain('カスタムケア');
    expect(encrypted).not.toContain('喀痰吸引');

    const restored = await decryptAppState(encrypted, 'phase3c-pass', '2026-12-29');
    expect(restored.state.helpers[0].gender).toBe('female');
    expect(restored.state.helpers[0].skills).toEqual(['喀痰吸引', 'カスタムケア']);
    expect(restored.state.clients[0].preferredGender).toBe('female');
    expect(restored.state.clients[0].requiredSkills).toEqual(['喀痰吸引', 'カスタムケア']);
    expect(restored.state.clients[4].requiredStaff).toBe(2);
  });

  it('backfills defaults safely for legacy data missing gender, skills, and requiredStaff', () => {
    const legacyV3 = {
      version: 3,
      selectedDate: '2026-12-29',
      bases: [],
      helpers: [
        {
          id: 'h1',
          name: '旧ヘルパー',
          defaultAvailableStart: '09:00',
          defaultAvailableEnd: '17:00',
          defaultTimeSlots: [{ start: '09:00', end: '17:00' }],
          travelMode: 'walk',
          baseLocation: null,
          color: '#0F766E',
        },
      ],
      clients: [
        {
          id: 'c1',
          clientLabel: '旧利用者',
          memo: '',
          location: null,
          requiredHelperId: null,
          compatibility: {},
        },
      ],
      days: {
        '2026-12-29': {
          date: '2026-12-29',
          helperShifts: {},
          visits: [
            { id: 'v1', clientId: 'c1', windowStart: '09:00', windowEnd: '10:00', durationMin: 60 },
          ],
          routeResult: null,
        },
      },
      settings: DEFAULT_SETTINGS,
    };

    const parsed = parseAndMigrateRawState(JSON.stringify(legacyV3), '2026-12-29');
    expect(parsed.recoveredFromCorrupt).toBe(false);
    expect(parsed.state.helpers[0].gender).toBe('unspecified');
    expect(parsed.state.helpers[0].skills).toEqual([]);
    expect(parsed.state.clients[0].preferredGender).toBe('any');
    expect(parsed.state.clients[0].requiredSkills).toEqual([]);
    expect(parsed.state.clients[0].requiredStaff).toBe(1);
  });
});
