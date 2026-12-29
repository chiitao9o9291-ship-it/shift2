import {
  HELPER_COLORS,
  type BaseLocationMaster,
  type ClientMaster,
  type DailyPlan,
  type Helper,
  type HelperMaster,
  type Visit,
} from '../types/domain';
import { getTodayDateKey } from './date';
import { resolveDayHelpers, resolveDayVisits } from './schedule';

export function createDummyV3Data(targetDate: string = getTodayDateKey()): {
  bases: BaseLocationMaster[];
  helpers: HelperMaster[];
  clients: ClientMaster[];
  dayPlan: DailyPlan;
} {
  const baseNorthId = 'dummy_base_north';
  const baseSouthId = 'dummy_base_south';
  const helperAId = 'dummy_helper_a';
  const helperBId = 'dummy_helper_b';

  const bases: BaseLocationMaster[] = [
    {
      id: baseNorthId,
      name: '北口ステーション（架空）',
      location: { lat: 35.7032, lng: 139.5798 },
    },
    {
      id: baseSouthId,
      name: '南口詰所（架空）',
      location: { lat: 35.7005, lng: 139.5755 },
    },
  ];

  const helpers: HelperMaster[] = [
    {
      id: helperAId,
      name: 'ヘルパーA',
      defaultAvailableStart: '08:30',
      defaultAvailableEnd: '17:00',
      defaultTimeSlots: [
        { start: '08:30', end: '12:15' },
        { start: '13:00', end: '17:00' },
      ],
      travelMode: 'bicycle',
      basePresetId: baseNorthId,
      baseLocation: { lat: 35.7032, lng: 139.5798 },
      baseLabel: '北口ステーション（架空）',
      color: HELPER_COLORS[0],
      gender: 'female',
      skills: ['喀痰吸引', '認知症ケア'],
    },
    {
      id: helperBId,
      name: 'ヘルパーB',
      defaultAvailableStart: '09:00',
      defaultAvailableEnd: '16:00',
      defaultTimeSlots: [{ start: '09:00', end: '16:00' }],
      travelMode: 'walk',
      basePresetId: baseSouthId,
      baseLocation: { lat: 35.7005, lng: 139.5755 },
      baseLabel: '南口詰所（架空）',
      color: HELPER_COLORS[1],
      gender: 'male',
      skills: ['重度訪問', '認知症ケア'],
    },
  ];

  const clients: ClientMaster[] = [
    {
      id: 'dummy_client_a',
      clientLabel: '利用者A',
      memo: 'サンプル：2Fエレベーターなし・玄関左チャイム',
      location: { lat: 35.7062, lng: 139.5825 },
      requiredHelperId: helperAId,
      compatibility: {},
      preferredGender: 'any',
      requiredSkills: ['喀痰吸引'],
      requiredStaff: 1,
    },
    {
      id: 'dummy_client_b',
      clientLabel: '利用者B',
      memo: 'サンプル：ヘルパーBが◎優先（駐車場なし）',
      location: { lat: 35.7014, lng: 139.5732 },
      requiredHelperId: null,
      compatibility: { [helperBId]: 'preferred' },
      preferredGender: 'any',
      requiredSkills: [],
      requiredStaff: 1,
    },
    {
      id: 'dummy_client_c',
      clientLabel: '利用者C',
      memo: 'サンプル：ヘルパーBは×NG設定の動作確認用',
      location: { lat: 35.7081, lng: 139.5858 },
      requiredHelperId: null,
      compatibility: { [helperBId]: 'ng' },
      preferredGender: 'any',
      requiredSkills: [],
      requiredStaff: 1,
    },
    {
      id: 'dummy_client_d',
      clientLabel: '利用者D',
      memo: 'サンプル：ヘルパーAは△できれば避ける（時間余裕あり）',
      location: { lat: 35.6986, lng: 139.5784 },
      requiredHelperId: null,
      compatibility: { [helperAId]: 'avoid' },
      preferredGender: 'any',
      requiredSkills: [],
      requiredStaff: 1,
    },
    {
      id: 'dummy_client_e',
      clientLabel: '利用者E',
      memo: 'サンプル：午後の2人介助予定（鍵ボックス確認）',
      location: { lat: 35.7045, lng: 139.5709 },
      requiredHelperId: null,
      compatibility: {},
      preferredGender: 'any',
      requiredSkills: [],
      requiredStaff: 2,
    },
  ];

  const dayPlan: DailyPlan = {
    date: targetDate,
    helperShifts: {
      [helperAId]: {
        helperId: helperAId,
        working: true,
        availableStart: '08:30',
        availableEnd: '17:00',
        timeSlots: [
          { start: '08:30', end: '12:15' },
          { start: '13:00', end: '17:00' },
        ],
      },
      [helperBId]: {
        helperId: helperBId,
        working: true,
        availableStart: '09:00',
        availableEnd: '16:00',
        timeSlots: [{ start: '09:00', end: '16:00' }],
      },
    },
    visits: [
      {
        id: 'dummy_visit_a',
        clientId: 'dummy_client_a',
        windowStart: '09:00',
        windowEnd: '10:00',
        durationMin: 45,
      },
      {
        id: 'dummy_visit_b',
        clientId: 'dummy_client_b',
        windowStart: '09:15',
        windowEnd: '10:30',
        durationMin: 45,
      },
      {
        id: 'dummy_visit_c',
        clientId: 'dummy_client_c',
        windowStart: '10:30',
        windowEnd: '12:00',
        durationMin: 60,
      },
      {
        id: 'dummy_visit_d',
        clientId: 'dummy_client_d',
        windowStart: '11:00',
        windowEnd: '14:00',
        durationMin: 45,
      },
      {
        id: 'dummy_visit_e',
        clientId: 'dummy_client_e',
        windowStart: '13:30',
        windowEnd: '15:00',
        durationMin: 60,
        requiredStaff: 2,
      },
    ],
    routeResult: null,
  };

  return { bases, helpers, clients, dayPlan };
}

export function createDummyV2Data(targetDate: string = getTodayDateKey()) {
  return createDummyV3Data(targetDate);
}

/**
 * Backward-compatible helper for unit tests using resolved Helper/Visit views.
 */
export function createDummyData(): { helpers: Helper[]; visits: Visit[] } {
  const { bases, helpers, clients, dayPlan } = createDummyV3Data();
  return {
    helpers: resolveDayHelpers(helpers, dayPlan, bases),
    visits: resolveDayVisits(clients, dayPlan),
  };
}
