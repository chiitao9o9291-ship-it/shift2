import { useEffect, useState } from 'react';
import {
  HELPER_COLORS,
  TRAVEL_MODE_LABELS,
  type DailyHelperShift,
  type Helper,
  type HelperMaster,
  type LatLng,
  type TravelMode,
} from '../types/domain';
import { formatJapaneseDate } from '../lib/date';
import { parseTimeToMin } from '../lib/time';
import {
  IconBicycle,
  IconCar,
  IconCheck,
  IconDemo,
  IconEdit,
  IconHome,
  IconLock,
  IconPin,
  IconPlus,
  IconTrash,
  IconUsers,
  IconWalk,
} from './Icons';

interface HelperTabProps {
  selectedDate: string;
  helperMasters: HelperMaster[];
  dayHelpers: Helper[];
  pendingPickedLoc: { token: number; location: LatLng } | null;
  onConsumePickedLoc: () => void;
  onSaveHelper: (helper: HelperMaster) => void;
  onUpdateDailyShift: (helperId: string, shift: DailyHelperShift) => void;
  onRequestDeleteHelper: (helper: HelperMaster) => void;
  onStartPinPick: (
    label: string,
    helperId: string | undefined,
    currentLoc: LatLng | null,
    fromForm: boolean
  ) => void;
  onRequestLoadDummy: () => void;
}

function ModeIcon({ mode }: { mode: TravelMode }) {
  if (mode === 'walk') return <IconWalk size={18} />;
  if (mode === 'bicycle') return <IconBicycle size={18} />;
  return <IconCar size={18} />;
}

export function HelperTab({
  selectedDate,
  helperMasters,
  dayHelpers,
  pendingPickedLoc,
  onConsumePickedLoc,
  onSaveHelper,
  onUpdateDailyShift,
  onRequestDeleteHelper,
  onStartPinPick,
  onRequestLoadDummy,
}: HelperTabProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [defaultAvailableStart, setDefaultAvailableStart] = useState('09:00');
  const [defaultAvailableEnd, setDefaultAvailableEnd] = useState('17:00');
  const [travelMode, setTravelMode] = useState<TravelMode>('bicycle');
  const [baseLocation, setBaseLocation] = useState<LatLng | null>(null);
  const [baseLabel, setBaseLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingPickedLoc && formOpen) {
      setBaseLocation(pendingPickedLoc.location);
      onConsumePickedLoc();
    }
  }, [pendingPickedLoc, formOpen, onConsumePickedLoc]);

  const openNewForm = () => {
    setEditingId(null);
    setName('');
    setDefaultAvailableStart('09:00');
    setDefaultAvailableEnd('17:00');
    setTravelMode('bicycle');
    setBaseLocation(null);
    setBaseLabel('');
    setError(null);
    setFormOpen(true);
  };

  const openEditForm = (helper: HelperMaster) => {
    setEditingId(helper.id);
    setName(helper.name);
    setDefaultAvailableStart(helper.defaultAvailableStart);
    setDefaultAvailableEnd(helper.defaultAvailableEnd);
    setTravelMode(helper.travelMode);
    setBaseLocation(helper.baseLocation);
    setBaseLabel(helper.baseLabel || '');
    setError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('ヘルパーの名前または記号を入力してください。');
      return;
    }
    const startMin = parseTimeToMin(defaultAvailableStart);
    const endMin = parseTimeToMin(defaultAvailableEnd);
    if (startMin === null || endMin === null) {
      setError('標準の稼働時間帯を正しく入力してください。');
      return;
    }
    if (startMin >= endMin) {
      setError('稼働終了時刻は開始時刻より後にしてください。');
      return;
    }

    const existing = editingId ? helperMasters.find((h) => h.id === editingId) : undefined;
    const saved: HelperMaster = {
      id: existing ? existing.id : `helper_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      defaultAvailableStart,
      defaultAvailableEnd,
      travelMode,
      baseLocation,
      baseLabel: baseLabel.trim(),
      color: existing ? existing.color : HELPER_COLORS[helperMasters.length % HELPER_COLORS.length],
    };
    onSaveHelper(saved);
    closeForm();
  };

  const workingCount = dayHelpers.filter((h) => h.working !== false).length;
  const dateLabel = formatJapaneseDate(selectedDate);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="section-header">
        <h2 className="section-title">
          {dateLabel} の稼働（{workingCount} / {helperMasters.length}名）
        </h2>
        {!formOpen && (
          <button
            id="btn-add-helper"
            type="button"
            className="btn btn-soft btn-sm"
            onClick={openNewForm}
          >
            <IconPlus size={15} />
            <span>ヘルパーを追加</span>
          </button>
        )}
      </div>

      {formOpen && (
        <form className="form-card" onSubmit={handleSubmit} noValidate>
          <h3 className="form-title">
            <IconUsers size={17} />
            <span>{editingId ? 'ヘルパー共通情報を編集' : 'ヘルパーを新規登録'}</span>
          </h3>

          <div className="form-field">
            <label htmlFor="helper-name-input" className="form-label">
              名前・記号 <span style={{ color: 'var(--danger-fg)' }}>*</span>
            </label>
            <input
              id="helper-name-input"
              className="input"
              type="text"
              placeholder="例：ヘルパーA、H-01"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
            />
            <span className="form-hint form-hint-privacy">
              <IconLock size={12} />
              <span>氏名ではなく記号・イニシャル推奨（例：ヘルパーA）</span>
            </span>
          </div>

          <div className="form-field">
            <span className="form-label">標準の稼働時間帯（他の日の初期値）</span>
            <div className="time-range-row">
              <input
                id="helper-start-input"
                aria-label="標準の稼働開始時刻"
                className="input tabular"
                type="time"
                value={defaultAvailableStart}
                onChange={(e) => setDefaultAvailableStart(e.target.value)}
              />
              <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>〜</span>
              <input
                id="helper-end-input"
                aria-label="標準の稼働終了時刻"
                className="input tabular"
                type="time"
                value={defaultAvailableEnd}
                onChange={(e) => setDefaultAvailableEnd(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">移動手段（共通）</span>
            <div className="mode-grid" role="radiogroup" aria-label="移動手段">
              {(['walk', 'bicycle', 'car'] as TravelMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={travelMode === mode}
                  className={`mode-btn${travelMode === mode ? ' active' : ''}`}
                  onClick={() => setTravelMode(mode)}
                >
                  <ModeIcon mode={mode} />
                  <span>{TRAVEL_MODE_LABELS[mode]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">出発拠点（共通・地図ピン）</span>
            <div className="pin-box">
              <div className="pin-status-row">
                {baseLocation ? (
                  <span className="badge badge-safe">
                    <IconCheck size={12} />
                    <span>設定済み</span>
                  </span>
                ) : (
                  <span className="badge badge-warn">
                    <IconPin size={12} />
                    <span>未設定（1件目までの移動が0分になります）</span>
                  </span>
                )}
                {baseLocation && (
                  <span className="form-hint tabular">
                    {baseLocation.lat.toFixed(4)}, {baseLocation.lng.toFixed(4)}
                  </span>
                )}
              </div>
              <button
                id="btn-pick-helper-base"
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() =>
                  onStartPinPick(
                    name.trim() || 'ヘルパーの出発拠点',
                    editingId || undefined,
                    baseLocation,
                    true
                  )
                }
              >
                <IconPin size={16} />
                <span>
                  {baseLocation
                    ? '地図上で出発拠点を変更する'
                    : '地図をタップして出発拠点を設定'}
                </span>
              </button>
              <input
                id="helper-base-label"
                className="input"
                type="text"
                placeholder="拠点メモ（任意・例：北口ステーション）"
                value={baseLabel}
                onChange={(e) => setBaseLabel(e.target.value)}
                maxLength={50}
              />
            </div>
          </div>

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={closeForm}>
              キャンセル
            </button>
            <button id="btn-save-helper" type="submit" className="btn btn-primary">
              <IconCheck size={16} />
              <span>{editingId ? '共通情報を保存' : 'ヘルパーを登録'}</span>
            </button>
          </div>
        </form>
      )}

      {helperMasters.length === 0 && !formOpen ? (
        <div className="empty-state">
          <span className="empty-icon">
            <IconUsers size={24} />
          </span>
          <p className="empty-title">ヘルパーがまだ登録されていません</p>
          <p className="empty-desc">
            担当ヘルパーの基本情報（移動手段・出発拠点）を登録すると、全日付で共通利用できます。まずはダミーデータで試すこともできます。
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={openNewForm}>
              <IconPlus size={16} />
              <span>最初のヘルパーを登録</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={onRequestLoadDummy}>
              <IconDemo size={16} />
              <span>ダミーデータを試す</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="entity-list">
          {helperMasters.map((master) => {
            const resolved = dayHelpers.find((h) => h.id === master.id);
            const isWorking = resolved ? resolved.working !== false : true;
            const availStart = resolved ? resolved.availableStart : master.defaultAvailableStart;
            const availEnd = resolved ? resolved.availableEnd : master.defaultAvailableEnd;

            return (
              <article
                key={master.id}
                className={`entity-card${!isWorking ? ' entity-card-off' : ''}`}
              >
                <div className="entity-card-top">
                  <div className="entity-title-row">
                    <span className="color-dot" style={{ background: master.color }} />
                    <span className="entity-name">{master.name}</span>
                    <span className="badge badge-neutral">
                      <ModeIcon mode={master.travelMode} />
                      <span>{TRAVEL_MODE_LABELS[master.travelMode]}</span>
                    </span>
                  </div>
                  {master.baseLocation ? (
                    <span className="badge badge-safe">
                      <IconHome size={12} />
                      <span>拠点設定済</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="pin-missing-btn"
                      onClick={() =>
                        onStartPinPick(master.name + ' の出発拠点', master.id, null, false)
                      }
                    >
                      <IconPin size={13} />
                      <span>拠点未設定・地図で置く</span>
                    </button>
                  )}
                </div>

                {master.baseLabel && (
                  <div className="entity-meta">
                    <span>拠点：{master.baseLabel}</span>
                  </div>
                )}

                <div className="day-shift-box">
                  <div className="day-shift-head">
                    <span className="day-shift-label">{dateLabel} のシフト</span>
                    <div className="shift-toggle-group" role="group" aria-label={`${master.name}の出勤設定`}>
                      <button
                        id={`shift-work-${master.id}`}
                        type="button"
                        className={`shift-toggle-btn${isWorking ? ' active-work' : ''}`}
                        onClick={() =>
                          onUpdateDailyShift(master.id, {
                            helperId: master.id,
                            working: true,
                            availableStart: availStart,
                            availableEnd: availEnd,
                          })
                        }
                      >
                        出勤
                      </button>
                      <button
                        id={`shift-off-${master.id}`}
                        type="button"
                        className={`shift-toggle-btn${!isWorking ? ' active-off' : ''}`}
                        onClick={() =>
                          onUpdateDailyShift(master.id, {
                            helperId: master.id,
                            working: false,
                            availableStart: availStart,
                            availableEnd: availEnd,
                          })
                        }
                      >
                        休み
                      </button>
                    </div>
                  </div>

                  {isWorking ? (
                    <div className="time-range-row">
                      <input
                        aria-label={`${master.name}の稼働開始時刻`}
                        className="input tabular"
                        style={{ minHeight: '38px', padding: '4px 8px' }}
                        type="time"
                        value={availStart}
                        onChange={(e) =>
                          onUpdateDailyShift(master.id, {
                            helperId: master.id,
                            working: true,
                            availableStart: e.target.value,
                            availableEnd: availEnd,
                          })
                        }
                      />
                      <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>〜</span>
                      <input
                        aria-label={`${master.name}の稼働終了時刻`}
                        className="input tabular"
                        style={{ minHeight: '38px', padding: '4px 8px' }}
                        type="time"
                        value={availEnd}
                        onChange={(e) =>
                          onUpdateDailyShift(master.id, {
                            helperId: master.id,
                            working: true,
                            availableStart: availStart,
                            availableEnd: e.target.value,
                          })
                        }
                      />
                    </div>
                  ) : (
                    <span className="form-hint">
                      この日はお休みのため、ルート割り当て対象外です。
                    </span>
                  )}
                </div>

                <div className="entity-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => openEditForm(master)}
                  >
                    <IconEdit size={14} />
                    <span>共通情報を編集</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => onRequestDeleteHelper(master)}
                  >
                    <IconTrash size={14} />
                    <span>削除</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
