import { describe, expect, it } from 'vitest';
import { formatTimeSlotsSummary, validateTimeSlots } from '../src/lib/time';
import { decryptAppState, encryptAppState } from '../src/lib/backup';
import { createDummyV3Data } from '../src/lib/dummyData';
import { resolveDayHelpers } from '../src/lib/schedule';
import { parseAndMigrateRawState } from '../src/lib/storage';
import { DEFAULT_SETTINGS, type AppState } from '../src/types/domain';

describe('validateTimeSlots', () => {
  it('accepts valid multi-slot shifts and sorts them chronologically', () => {
    const res = validateTimeSlots([
      { start: '13:00', end: '17:00' },
      { start: '08:30', end: '12:00' },
    ]);
    expect(res.valid).toBe(true);
    expect(res.errors).toHaveLength(0);
    expect(res.sorted).toEqual([
      { start: '08:30', end: '12:00' },
      { start: '13:00', end: '17:00' },
    ]);
    expect(formatTimeSlotsSummary(res.sorted)).toBe('08:30〜12:00 / 13:00〜17:00');
  });

  it('rejects empty, reversed, and overlapping shift slots with Japanese messages', () => {
    const empty = validateTimeSlots([]);
    expect(empty.valid).toBe(false);
    expect(empty.errors[0]).toContain('1枠以上');

    const reversed = validateTimeSlots([{ start: '14:00', end: '12:00' }]);
    expect(reversed.valid).toBe(false);
    expect(reversed.errors[0]).toContain('終了時刻');

    const overlap = validateTimeSlots([
      { start: '08:30', end: '12:30' },
      { start: '12:00', end: '17:00' },
    ]);
    expect(overlap.valid).toBe(false);
    expect(overlap.errors[0]).toContain('重複');
  });
});

describe('reusable base preset resolution', () => {
  it('uses BaseLocationMaster coordinates/name when helper links basePresetId and falls back cleanly when unlinked', () => {
    const dummy = createDummyV3Data('2026-12-29');
    const updatedBases = dummy.bases.map((b) =>
      b.id === 'dummy_base_north'
        ? { ...b, name: '新ステーション', location: { lat: 35.71, lng: 139.59 } }
        : b
    );
    const resolved = resolveDayHelpers(dummy.helpers, dummy.dayPlan, updatedBases);
    const hA = resolved.find((h) => h.id === 'dummy_helper_a')!;
    expect(hA.baseLabel).toBe('新ステーション');
    expect(hA.baseLocation).toEqual({ lat: 35.71, lng: 139.59 });

    // If preset removed from bases list, helper falls back to its saved baseLocation
    const withoutNorth = dummy.bases.filter((b) => b.id !== 'dummy_base_north');
    const fallbackResolved = resolveDayHelpers(dummy.helpers, dummy.dayPlan, withoutNorth);
    const hAFallback = fallbackResolved.find((h) => h.id === 'dummy_helper_a')!;
    expect(hAFallback.basePresetId).toBeNull();
    expect(hAFallback.baseLocation).toEqual({ lat: 35.7032, lng: 139.5798 });
  });
});

describe('encrypted backup round-trip (Web Crypto API)', () => {
  it('encrypts and decrypts v3 state with bases, multi-slot shifts, compatibility, and multi-day data', async () => {
    const dummy = createDummyV3Data('2026-12-29');
    const state: AppState = {
      version: 3,
      selectedDate: '2026-12-29',
      bases: dummy.bases,
      helpers: dummy.helpers,
      clients: dummy.clients,
      days: { '2026-12-29': dummy.dayPlan },
      settings: DEFAULT_SETTINGS,
    };

    const encrypted = await encryptAppState(state, 'safe-pass-123');
    // Plaintext names/memos must not appear in encrypted envelope
    expect(encrypted).not.toContain('北口ステーション');
    expect(encrypted).not.toContain('利用者A');

    const restored = await decryptAppState(encrypted, 'safe-pass-123', '2026-12-29');
    expect(restored.state.version).toBe(3);
    expect(restored.state.bases).toHaveLength(2);
    expect(restored.state.helpers[0].defaultTimeSlots).toEqual([
      { start: '08:30', end: '12:15' },
      { start: '13:00', end: '17:00' },
    ]);
    expect(restored.state.days['2026-12-29'].helperShifts.dummy_helper_a.timeSlots).toHaveLength(2);
    expect(restored.state.clients).toHaveLength(5);

    // Wrong password must fail cleanly with Japanese error
    await expect(decryptAppState(encrypted, 'wrong-pass', '2026-12-29')).rejects.toThrow(
      'パスワード'
    );
  });

  it('auto-migrates a legacy v2 encrypted backup file to v3 seamlessly', async () => {
    const v2Payload = {
      version: 2,
      selectedDate: '2026-12-20',
      helpers: [
        {
          id: 'h_old',
          name: 'ヘルパー旧',
          defaultAvailableStart: '09:00',
          defaultAvailableEnd: '15:30',
          travelMode: 'bicycle',
          baseLocation: { lat: 35.7, lng: 139.58 },
          color: '#0F766E',
        },
      ],
      clients: [],
      days: {
        '2026-12-20': {
          date: '2026-12-20',
          helperShifts: {
            h_old: {
              helperId: 'h_old',
              working: true,
              availableStart: '10:00',
              availableEnd: '14:00',
            },
          },
          visits: [],
          routeResult: null,
        },
      },
      settings: DEFAULT_SETTINGS,
    };

    // Reuse encryptAppState via cast to simulate older v2 backup file
    const encryptedV2 = await encryptAppState(v2Payload as unknown as AppState, 'legacy123');
    const restored = await decryptAppState(encryptedV2, 'legacy123', '2026-12-29');
    expect(restored.state.version).toBe(3);
    expect(restored.state.bases).toEqual([]);
    expect(restored.state.helpers[0].defaultTimeSlots).toEqual([
      { start: '09:00', end: '15:30' },
    ]);
    expect(restored.state.days['2026-12-20'].helperShifts.h_old.timeSlots).toEqual([
      { start: '10:00', end: '14:00' },
    ]);
    // Also verify raw migration helper leaves data untouched
    const raw = parseAndMigrateRawState(JSON.stringify(v2Payload), '2026-12-29');
    expect(raw.state.version).toBe(3);
  });
});
