import { HELPER_COLORS, type Helper, type Visit } from '../types/domain';

export function createDummyData(): { helpers: Helper[]; visits: Visit[] } {
  const helperAId = 'dummy_helper_a';
  const helperBId = 'dummy_helper_b';

  const helpers: Helper[] = [
    {
      id: helperAId,
      name: 'ヘルパーA',
      availableStart: '08:30',
      availableEnd: '17:00',
      travelMode: 'bicycle',
      baseLocation: { lat: 35.7032, lng: 139.5798 },
      baseLabel: '北口ステーション（架空）',
      color: HELPER_COLORS[0],
    },
    {
      id: helperBId,
      name: 'ヘルパーB',
      availableStart: '09:00',
      availableEnd: '16:00',
      travelMode: 'walk',
      baseLocation: { lat: 35.7005, lng: 139.5755 },
      baseLabel: '南口詰所（架空）',
      color: HELPER_COLORS[1],
    },
  ];

  const visits: Visit[] = [
    {
      id: 'dummy_visit_a',
      clientLabel: '利用者A',
      memo: 'サンプル：2Fエレベーターなし・玄関左チャイム',
      location: { lat: 35.7062, lng: 139.5825 },
      windowStart: '09:00',
      windowEnd: '10:00',
      durationMin: 45,
      requiredHelperId: helperAId,
      ngHelperIds: [],
    },
    {
      id: 'dummy_visit_b',
      clientLabel: '利用者B',
      memo: 'サンプル：駐車場スペースなし（徒歩・自転車向き）',
      location: { lat: 35.7014, lng: 139.5732 },
      windowStart: '09:15',
      windowEnd: '10:30',
      durationMin: 45,
      requiredHelperId: null,
      ngHelperIds: [],
    },
    {
      id: 'dummy_visit_c',
      clientLabel: '利用者C',
      memo: 'サンプル：ヘルパーBはNG設定の動作確認用',
      location: { lat: 35.7081, lng: 139.5858 },
      windowStart: '10:30',
      windowEnd: '12:00',
      durationMin: 60,
      requiredHelperId: null,
      ngHelperIds: [helperBId],
    },
    {
      id: 'dummy_visit_d',
      clientLabel: '利用者D',
      memo: 'サンプル：時間帯に余裕あり（移動ロス低減の確認用）',
      location: { lat: 35.6986, lng: 139.5784 },
      windowStart: '11:00',
      windowEnd: '14:00',
      durationMin: 45,
      requiredHelperId: null,
      ngHelperIds: [],
    },
    {
      id: 'dummy_visit_e',
      clientLabel: '利用者E',
      memo: 'サンプル：午後の訪問予定（鍵ボックス確認）',
      location: { lat: 35.7045, lng: 139.5709 },
      windowStart: '13:30',
      windowEnd: '15:00',
      durationMin: 60,
      requiredHelperId: null,
      ngHelperIds: [],
    },
  ];

  return { helpers, visits };
}
