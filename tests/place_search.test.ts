import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRIVACY_BLOCK_MESSAGE,
  SEARCH_COOLDOWN_MS,
  clearPlaceSearchCacheForTest,
  searchPlaceArea,
  validatePlaceSearchQuery,
} from '../src/lib/placeSearch';

describe('placeSearch privacy blocker (validatePlaceSearchQuery)', () => {
  const allowedQueries = [
    '西葛西駅',
    '吉祥寺本町',
    '江戸川区中葛西',
    '新宿駅',
    '麻布十番駅',
    '一番町',
    '三番町',
    '三軒茶屋',
    'センター北駅',
    '高輪ゲートウェイ駅',
    '中葛西3丁目',
    '中葛西３丁目',
  ];

  it.each(allowedQueries)('allows coarse station/town query: %s', (query) => {
    const res = validatePlaceSearchQuery(query);
    expect(res.allowed).toBe(true);
  });

  const blockedQueries = [
    '1-2-3',
    '西葛西1-2-3',
    '江戸川区中葛西 １－２－３',
    '中葛西3ー5ー10',
    '西葛西3丁目1-2',
    '西葛西3の5',
    '3番地',
    '西葛西3番地',
    '三番地',
    '中葛西12番',
    '西葛西5号',
    '〇〇マンション201号室',
    'メゾン葛西301',
    'サンハイツ2F',
    'コーポ桜 3階',
    'アパート花 102室',
    '〇〇ハイム A棟',
    '高島平団地',
    '中葛西201',
    '中葛西 15',
    '〒134-0088',
    '090-1234-5678',
    '佐藤様宅',
    '田中さん',
    '',
    ' ',
    '駅',
    'あ'.repeat(41),
  ];

  it.each(blockedQueries)('blocks detailed/private query: %s', (query) => {
    const res = validatePlaceSearchQuery(query);
    expect(res.allowed).toBe(false);
    if (!res.allowed && query.trim().length >= 2) {
      expect(res.reason).toBe(PRIVACY_BLOCK_MESSAGE);
    }
  });
});

describe('searchPlaceArea network safety and fallback', () => {
  beforeEach(() => {
    clearPlaceSearchCacheForTest();
  });

  it('never calls fetch for any blocked query', async () => {
    const mockFetch = vi.fn();
    const samples = [
      '1-2-3',
      '西葛西1-2-3',
      '3番地',
      '〇〇マンション201号室',
      '佐藤様宅',
      '〒134-0088',
      '090-1234-5678',
      '江戸川区中葛西 １－２－３',
      '西葛西3丁目1-2',
      '高島平団地',
    ];

    for (const q of samples) {
      const res = await searchPlaceArea(q, { fetchFn: mockFetch as unknown as typeof fetch });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.blocked).toBe(true);
        expect(res.message).toBe(PRIVACY_BLOCK_MESSAGE);
      }
    }

    expect(mockFetch).toHaveBeenCalledTimes(0);
  });

  it('parses valid Nominatim jsonv2 responses and deduplicates via session cache', async () => {
    const payload = [
      {
        place_id: 263270960,
        name: '西葛西',
        display_name: '西葛西, 江戸川区, 東京都, 日本',
        lat: '35.6645795',
        lon: '139.8593173',
        boundingbox: ['35.6595795', '35.6695795', '139.8543173', '139.8643173'],
      },
    ];
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload,
    });

    const first = await searchPlaceArea('西葛西駅', {
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => 10_000,
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.fromCache).toBe(false);
      expect(first.results).toHaveLength(1);
      expect(first.results[0]).toMatchObject({
        id: '263270960',
        name: '西葛西',
        lat: 35.6645795,
        lng: 139.8593173,
        boundingBox: [35.6595795, 35.6695795, 139.8543173, 139.8643173],
      });
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const calledUrl = String(mockFetch.mock.calls[0][0]);
    expect(calledUrl).toContain('https://nominatim.openstreetmap.org/search?format=jsonv2');
    expect(calledUrl).toContain('countrycodes=jp');
    expect(calledUrl).toContain('accept-language=ja');

    // Second call with identical query uses session cache without hitting fetch or cooldown
    const second = await searchPlaceArea('西葛西駅', {
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => 10_200,
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.fromCache).toBe(true);
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('enforces cooldown between distinct network requests', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        { place_id: 1, name: '新宿', display_name: '新宿, 東京', lat: '35.69', lon: '139.70' },
      ],
    });

    await searchPlaceArea('新宿駅', {
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => 1_000,
    });
    const blockedByCooldown = await searchPlaceArea('渋谷駅', {
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => 1_000 + SEARCH_COOLDOWN_MS - 100,
    });

    expect(blockedByCooldown.ok).toBe(false);
    if (!blockedByCooldown.ok && !blockedByCooldown.blocked) {
      expect(blockedByCooldown.cooldown).toBe(true);
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const afterCooldown = await searchPlaceArea('渋谷駅', {
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => 1_000 + SEARCH_COOLDOWN_MS + 100,
    });
    expect(afterCooldown.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('handles HTTP 429, empty arrays, network errors, and timeouts gracefully', async () => {
    const rateLimitedFetch = vi.fn().mockResolvedValue({ ok: false, status: 429 });
    const r429 = await searchPlaceArea('池袋駅', {
      fetchFn: rateLimitedFetch as unknown as typeof fetch,
      nowFn: () => 20_000,
    });
    expect(r429.ok).toBe(false);
    if (!r429.ok && !r429.blocked) {
      expect(r429.message).toContain('混み合って');
    }

    const emptyFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
    });
    const rEmpty = await searchPlaceArea('存在しない町名サンプル', {
      fetchFn: emptyFetch as unknown as typeof fetch,
      nowFn: () => 30_000,
    });
    expect(rEmpty.ok).toBe(false);
    if (!rEmpty.ok && !rEmpty.blocked) {
      expect(rEmpty.message).toContain('見つかりませんでした');
    }

    const errFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const rErr = await searchPlaceArea('吉祥寺本町', {
      fetchFn: errFetch as unknown as typeof fetch,
      nowFn: () => 40_000,
    });
    expect(rErr.ok).toBe(false);
    if (!rErr.ok && !rErr.blocked) {
      expect(rErr.message).toContain('通信エラー');
    }

    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    const timeoutFetch = vi.fn().mockRejectedValue(abortError);
    const rTimeout = await searchPlaceArea('上野駅', {
      fetchFn: timeoutFetch as unknown as typeof fetch,
      nowFn: () => 50_000,
    });
    expect(rTimeout.ok).toBe(false);
    if (!rTimeout.ok && !rTimeout.blocked) {
      expect(rTimeout.timeout).toBe(true);
      expect(rTimeout.message).toContain('タイムアウト');
    }
  });
});
