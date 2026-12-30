export const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
export const PRIVACY_BLOCK_MESSAGE =
  '個人情報保護のため、駅名または町名までで検索し、細かい位置は地図上でピンを置いてください。';

export const SEARCH_COOLDOWN_MS = 1500;
export const SEARCH_TIMEOUT_MS = 8000;
const MAX_CACHE_ENTRIES = 30;
const MAX_QUERY_LENGTH = 40;

export type PlaceSearchBlockRule =
  | 'empty'
  | 'too-short'
  | 'too-long'
  | 'hyphen-banchi'
  | 'phone-number'
  | 'banchi-go'
  | 'room-floor'
  | 'building-keyword'
  | 'person-honorific'
  | 'postal-or-digits';

export type PlaceSearchValidation =
  | { allowed: true; normalizedQuery: string }
  | {
      allowed: false;
      normalizedQuery: string;
      blockedRule: PlaceSearchBlockRule;
      reason: string;
    };

export interface PlaceSearchCandidate {
  id: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  boundingBox?: [number, number, number, number]; // [south, north, west, east]
}

export type PlaceSearchResponse =
  | {
      ok: true;
      results: PlaceSearchCandidate[];
      fromCache: boolean;
    }
  | {
      ok: false;
      blocked: true;
      blockedRule: PlaceSearchBlockRule;
      message: string;
    }
  | {
      ok: false;
      blocked: false;
      cooldown?: boolean;
      timeout?: boolean;
      message: string;
    };

const sessionCache = new Map<string, PlaceSearchCandidate[]>();
let lastNetworkRequestAt = 0;

/**
 * Normalizes whitespace, full-width digits/ASCII, and dash variants to ASCII,
 * intentionally keeping katakana prolonged sound mark "ー" (U+30FC) intact so
 * names like "センター北駅" or "高輪ゲートウェイ駅" stay searchable.
 */
export function normalizeSearchQuery(rawQuery: string): string {
  return rawQuery
    .replace(/\u3000/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[－―−‐‑‒–—]/g, '-');
}

const HYPHEN_BANCHI_RE = /\d+\s*[-ーのノ之]\s*\d+/;
const CHOME_FOLLOWED_BY_NUM_RE = /丁目\s*(?:\d|[一二三四五六七八九十〇零])/;
const PHONE_NUMBER_RE = /0\d{1,4}[-\s]?\d{1,4}[-\s]?\d{3,4}/;
const BANCHI_KEYWORD_RE = /(?:番地|地番|枝番|街区)/;
const DIGIT_BAN_RE = /\d+\s*番(?!町|線|通り|通|出入口)/;
const KANJI_BAN_ADDR_RE = /[一二三四五六七八九十〇零]+番(?:[一二三四五六七八九十〇零]+号|地)/;
const DIGIT_GO_RE = /\d+\s*号(?!線|出口)/;
const ROOM_KEYWORD_RE = /(?:号室|部屋)/;
const ROOM_SHITSU_RE = /\d+\s*室(?:\s|$)/;
const FLOOR_RE = /\d+\s*(?:階建|階|[Ff])(?:\s|$|[^a-zA-Z])/;
const BASEMENT_RE = /(?:^|\s)[Bb]\d+/;
const CHIKA_FLOOR_RE = /地下\d+階/;
const BUILDING_WING_RE = /(?:[A-Za-z]|\d+)\s*棟/;
const BUILDING_KEYWORD_RE =
  /(?:マンション|ハイツ|コーポ|アパート|メゾン|レジデンス|パレス|ヴィラ|ビラ|シャトー|グランデ|ハイム|レオパレス|ライオンズ|ダイアパレス|パークハウス|シティハウス|クレスト|エスリード|サンハイツ|ベルメゾン|カーサ|キャッスル|団地|公団|都営住宅|市営住宅|県営住宅|府営住宅|町営住宅|村営住宅|社宅|(?<!本)荘(?:\d|\s|$))/;
const PERSON_HONORIFIC_RE = /(?:様方|様(?:\s|$|宅)|さん(?:\s|$|宅)|[^\s市区町村駅]宅(?:\s|$))/;
const TRAILING_CHOME_RE = /\d{1,2}丁目(?=$|\s)/g;

/**
 * Strictly inspects a search query BEFORE any network call to ensure
 * detailed addresses, building/room info, phone/postal codes, and personal
 * names are blocked client-side.
 */
export function validatePlaceSearchQuery(rawQuery: string): PlaceSearchValidation {
  const normalizedQuery = normalizeSearchQuery(typeof rawQuery === 'string' ? rawQuery : '');

  if (!normalizedQuery) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'empty',
      reason: '駅名または町名を入力してください（例：西葛西駅、吉祥寺本町）。',
    };
  }

  if (normalizedQuery.length < 2) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'too-short',
      reason: '2文字以上の駅名・町名を入力してください。',
    };
  }

  if (normalizedQuery.length > MAX_QUERY_LENGTH) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'too-long',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  if (HYPHEN_BANCHI_RE.test(normalizedQuery) || CHOME_FOLLOWED_BY_NUM_RE.test(normalizedQuery)) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'hyphen-banchi',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  if (PHONE_NUMBER_RE.test(normalizedQuery)) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'phone-number',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  if (
    BANCHI_KEYWORD_RE.test(normalizedQuery) ||
    DIGIT_BAN_RE.test(normalizedQuery) ||
    KANJI_BAN_ADDR_RE.test(normalizedQuery) ||
    DIGIT_GO_RE.test(normalizedQuery)
  ) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'banchi-go',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  if (
    ROOM_KEYWORD_RE.test(normalizedQuery) ||
    ROOM_SHITSU_RE.test(normalizedQuery) ||
    FLOOR_RE.test(normalizedQuery) ||
    BASEMENT_RE.test(normalizedQuery) ||
    CHIKA_FLOOR_RE.test(normalizedQuery) ||
    BUILDING_WING_RE.test(normalizedQuery)
  ) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'room-floor',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  if (BUILDING_KEYWORD_RE.test(normalizedQuery)) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'building-keyword',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  if (PERSON_HONORIFIC_RE.test(normalizedQuery)) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'person-honorific',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  const withoutCoarseChome = normalizedQuery.replace(TRAILING_CHOME_RE, '');
  if (
    normalizedQuery.includes('〒') ||
    /\d{3,}/.test(normalizedQuery) ||
    /\d/.test(withoutCoarseChome)
  ) {
    return {
      allowed: false,
      normalizedQuery,
      blockedRule: 'postal-or-digits',
      reason: PRIVACY_BLOCK_MESSAGE,
    };
  }

  return { allowed: true, normalizedQuery };
}

interface NominatimRawItem {
  place_id?: number | string;
  osm_id?: number | string;
  name?: string;
  display_name?: string;
  lat?: string | number;
  lon?: string | number;
  boundingbox?: [string | number, string | number, string | number, string | number];
}

function parseCandidate(item: NominatimRawItem, idx: number): PlaceSearchCandidate | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  const displayName =
    typeof item.display_name === 'string' && item.display_name.trim()
      ? item.display_name.trim()
      : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  const name =
    typeof item.name === 'string' && item.name.trim()
      ? item.name.trim()
      : displayName.split(',')[0].trim();

  let boundingBox: [number, number, number, number] | undefined;
  if (Array.isArray(item.boundingbox) && item.boundingbox.length === 4) {
    const nums = item.boundingbox.map(Number);
    if (nums.every((n) => Number.isFinite(n))) {
      boundingBox = [nums[0], nums[1], nums[2], nums[3]];
    }
  }

  return {
    id: String(item.place_id ?? item.osm_id ?? `${lat}_${lng}_${idx}`),
    name,
    displayName,
    lat,
    lng,
    boundingBox,
  };
}

function saveToCache(key: string, value: PlaceSearchCandidate[]) {
  if (sessionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = sessionCache.keys().next().value;
    if (oldestKey !== undefined) sessionCache.delete(oldestKey);
  }
  sessionCache.set(key, value);
}

/**
 * Searches coarse station/town areas via Nominatim with mandatory client-side
 * privacy blocking, session-only caching, cooldown throttling, and timeout fallback.
 */
export async function searchPlaceArea(
  rawQuery: string,
  opts?: {
    fetchFn?: typeof fetch;
    nowFn?: () => number;
    skipCache?: boolean;
  }
): Promise<PlaceSearchResponse> {
  const check = validatePlaceSearchQuery(rawQuery);
  if (!check.allowed) {
    return {
      ok: false,
      blocked: true,
      blockedRule: check.blockedRule,
      message: check.reason,
    };
  }

  const query = check.normalizedQuery;
  if (!opts?.skipCache && sessionCache.has(query)) {
    return {
      ok: true,
      results: sessionCache.get(query) ?? [],
      fromCache: true,
    };
  }

  const nowFn = opts?.nowFn ?? Date.now;
  const now = nowFn();
  if (lastNetworkRequestAt > 0 && now - lastNetworkRequestAt < SEARCH_COOLDOWN_MS) {
    return {
      ok: false,
      blocked: false,
      cooldown: true,
      message: '連続検索の間隔を少し空けてから再度お試しください。',
    };
  }

  const fetchImpl = opts?.fetchFn ?? fetch;
  const url =
    `${NOMINATIM_ENDPOINT}?format=jsonv2&q=${encodeURIComponent(query)}` +
    '&countrycodes=jp&limit=5&accept-language=ja';

  lastNetworkRequestAt = now;

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => {
    controller.abort();
  }, SEARCH_TIMEOUT_MS);

  try {
    // Simple GET with no custom headers to avoid CORS preflight.
    const res = await fetchImpl(url, {
      method: 'GET',
      referrerPolicy: 'strict-origin-when-cross-origin',
      signal: controller.signal,
    });

    if (res.status === 429 || res.status === 503) {
      return {
        ok: false,
        blocked: false,
        message:
          '現在、地図検索サービスが混み合っています。少し時間をおくか、手動で地図を動かしてピンを置いてください。',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        blocked: false,
        message:
          '場所の検索に失敗しました（通信状況をご確認ください）。手動で地図を動かしてピンを置くことは続けられます。',
      };
    }

    const data: unknown = await res.json();
    if (!Array.isArray(data)) {
      return {
        ok: false,
        blocked: false,
        message:
          '検索結果を正しく読み取れませんでした。手動で地図を動かしてピンを置いてください。',
      };
    }

    const results = data
      .map((item, idx) =>
        item && typeof item === 'object' ? parseCandidate(item as NominatimRawItem, idx) : null
      )
      .filter((c): c is PlaceSearchCandidate => c !== null);

    if (results.length === 0) {
      saveToCache(query, []);
      return {
        ok: false,
        blocked: false,
        message:
          '該当する駅名・町名が見つかりませんでした。表記を変えるか、手動で地図を動かしてピンを置いてください。',
      };
    }

    saveToCache(query, results);
    return {
      ok: true,
      results,
      fromCache: false,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        blocked: false,
        timeout: true,
        message:
          '検索がタイムアウトしました。通信環境をご確認のうえ、手動で地図を動かしてピンを置いてください。',
      };
    }
    return {
      ok: false,
      blocked: false,
      message:
        '通信エラーのため場所を検索できませんでした（オフラインまたは接続制限の可能性があります）。手動で地図を動かしてピンを置いてください。',
    };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

export function clearPlaceSearchCacheForTest(): void {
  sessionCache.clear();
  lastNetworkRequestAt = 0;
}
