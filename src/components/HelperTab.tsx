import { useEffect, useState } from 'react';
import {
  GENDER_LABELS,
  HELPER_COLORS,
  PRESET_SKILLS,
  TRAVEL_MODE_LABELS,
  getHelperTimeSlots,
  type BaseLocationMaster,
  type DailyHelperShift,
  type Gender,
  type Helper,
  type HelperMaster,
  type LatLng,
  type TimeSlot,
  type TravelMode,
} from '../types/domain';
import { formatJapaneseDate } from '../lib/date';
import { formatTimeSlotsSummary, validateTimeSlots } from '../lib/time';
import {
  IconBicycle,
  IconCar,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconDemo,
  IconEdit,
  IconHome,
  IconLock,
  IconPin,
  IconPlus,
  IconTrash,
  IconUserX,
  IconUsers,
  IconWalk,
} from './Icons';

interface HelperTabProps {
  selectedDate: string;
  bases: BaseLocationMaster[];
  helperMasters: HelperMaster[];
  dayHelpers: Helper[];
  allKnownSkills: string[];
  hasRouteForDate: boolean;
  pendingPickedLoc: { token: number; location: LatLng } | null;
  onConsumePickedLoc: () => void;
  onSaveHelper: (helper: HelperMaster) => void;
  onUpdateDailyShift: (helperId: string, shift: DailyHelperShift) => void;
  onRequestDeleteHelper: (helper: HelperMaster) => void;
  onRequestAbsenceReassign: (helperId: string) => void;
  onOpenBases: () => void;
  onStartPinPick: (
    label: string,
    helperId: string | undefined,
    currentLoc: LatLng | null,
    fromForm: boolean
  ) => void;
  onRequestLoadDummy: () => void;
}

function ModeIcon({ mode, size = 15 }: { mode: TravelMode; size?: number }) {
  if (mode === 'walk') return <IconWalk size={size} />;
  if (mode === 'bicycle') return <IconBicycle size={size} />;
  return <IconCar size={size} />;
}

interface DailyShiftEditorProps {
  helperName: string;
  initialSlots: TimeSlot[];
  onApply: (sortedSlots: TimeSlot[]) => void;
  onCancel: () => void;
}

function DailyShiftEditor({ helperName, initialSlots, onApply, onCancel }: DailyShiftEditorProps) {
  const [slots, setSlots] = useState<TimeSlot[]>(() =>
    initialSlots.length > 0 ? initialSlots.map((s) => ({ ...s })) : [{ start: '09:00', end: '17:00' }]
  );

  useEffect(() => {
    setSlots(
      initialSlots.length > 0
        ? initialSlots.map((s) => ({ ...s }))
        : [{ start: '09:00', end: '17:00' }]
    );
  }, [initialSlots]);

  const check = validateTimeSlots(slots);

  const updateSlot = (idx: number, field: 'start' | 'end', val: string) => {
    setSlots((prev) => prev.map((s, i) => (i === idx ? { ...s, [field]: val } : s)));
  };

  const addSlot = () => {
    const last = slots[slots.length - 1];
    const suggestedStart = last?.end && last.end < '16:00' ? '13:00' : '14:00';
    const suggestedEnd = suggestedStart < '17:00' ? '17:00' : '18:00';
    setSlots((prev) => [...prev, { start: suggestedStart, end: suggestedEnd }]);
  };

  const removeSlot = (idx: number) => {
    if (slots.length <= 1) return;
    setSlots((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="shift-editor-panel">
      <div className="shift-slots-list">
        {slots.map((slot, idx) => (
          <div key={idx} className="shift-slot-row">
            <span className="slot-tag tabular">枠{idx + 1}</span>
            <input
              id={`shift-slot-${idx}-start`}
              aria-label={`${helperName}の枠${idx + 1}開始時刻`}
              className="input tabular shift-time-input"
              type="time"
              value={slot.start}
              onChange={(e) => updateSlot(idx, 'start', e.target.value)}
            />
            <span className="slot-tilde">〜</span>
            <input
              id={`shift-slot-${idx}-end`}
              aria-label={`${helperName}の枠${idx + 1}終了時刻`}
              className="input tabular shift-time-input"
              type="time"
              value={slot.end}
              onChange={(e) => updateSlot(idx, 'end', e.target.value)}
            />
            <button
              type="button"
              className="btn btn-danger-outline btn-sm shift-del-btn"
              disabled={slots.length <= 1}
              onClick={() => removeSlot(idx)}
              aria-label={`枠${idx + 1}を削除`}
              title={slots.length <= 1 ? '最低1枠は必要です' : 'この枠を削除'}
            >
              <IconTrash size={13} />
            </button>
          </div>
        ))}
      </div>

      {!check.valid && (
        <ul className="form-error shift-error-list" role="alert">
          {check.errors.map((err, i) => (
            <li key={i}>{err}</li>
          ))}
        </ul>
      )}

      <div className="shift-editor-actions">
        <button
          type="button"
          className="btn btn-soft btn-sm"
          onClick={addSlot}
        >
          <IconPlus size={13} />
          <span>時間帯を追加</span>
        </button>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>
            戻す
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!check.valid}
            onClick={() => {
              if (check.valid) onApply(check.sorted);
            }}
          >
            <IconCheck size={14} />
            <span>この日に反映</span>
          </button>
        </div>
      </div>
      <span className="form-hint">
        ※枠と枠の間（中抜け・休憩）には訪問や移動が入りません。
      </span>
    </div>
  );
}

export function HelperTab({
  selectedDate,
  bases,
  helperMasters,
  dayHelpers,
  allKnownSkills,
  hasRouteForDate,
  pendingPickedLoc,
  onConsumePickedLoc,
  onSaveHelper,
  onUpdateDailyShift,
  onRequestDeleteHelper,
  onRequestAbsenceReassign,
  onOpenBases,
  onStartPinPick,
  onRequestLoadDummy,
}: HelperTabProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedHelperId, setExpandedHelperId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [defaultTimeSlots, setDefaultTimeSlots] = useState<TimeSlot[]>([
    { start: '09:00', end: '17:00' },
  ]);
  const [travelMode, setTravelMode] = useState<TravelMode>('bicycle');
  const [gender, setGender] = useState<Gender>('unspecified');
  const [skills, setSkills] = useState<string[]>([]);
  const [customSkillInput, setCustomSkillInput] = useState('');
  const [basePresetId, setBasePresetId] = useState<string>('');
  const [baseLocation, setBaseLocation] = useState<LatLng | null>(null);
  const [baseLabel, setBaseLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingPickedLoc && formOpen) {
      setBasePresetId('');
      setBaseLocation(pendingPickedLoc.location);
      onConsumePickedLoc();
    }
  }, [pendingPickedLoc, formOpen, onConsumePickedLoc]);

  const skillOptions = Array.from(
    new Set([...PRESET_SKILLS, ...allKnownSkills, ...skills])
  );

  const toggleSkill = (skill: string) => {
    setSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  const addCustomSkill = () => {
    const trimmed = customSkillInput.trim().slice(0, 30);
    if (!trimmed) return;
    setSkills((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setCustomSkillInput('');
  };

  const openNewForm = () => {
    setEditingId(null);
    setName('');
    setDefaultTimeSlots([{ start: '09:00', end: '17:00' }]);
    setTravelMode('bicycle');
    setGender('unspecified');
    setSkills([]);
    setCustomSkillInput('');
    setBasePresetId('');
    setBaseLocation(null);
    setBaseLabel('');
    setError(null);
    setFormOpen(true);
  };

  const openEditForm = (helper: HelperMaster) => {
    setEditingId(helper.id);
    setName(helper.name);
    const slots =
      helper.defaultTimeSlots && helper.defaultTimeSlots.length > 0
        ? helper.defaultTimeSlots.map((s) => ({ ...s }))
        : [{ start: helper.defaultAvailableStart, end: helper.defaultAvailableEnd }];
    setDefaultTimeSlots(slots);
    setTravelMode(helper.travelMode);
    setGender(helper.gender === 'female' || helper.gender === 'male' ? helper.gender : 'unspecified');
    setSkills(Array.isArray(helper.skills) ? [...helper.skills] : []);
    setCustomSkillInput('');
    setBasePresetId(helper.basePresetId || '');
    setBaseLocation(helper.baseLocation);
    setBaseLabel(helper.baseLabel || '');
    setError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setCustomSkillInput('');
    setError(null);
  };

  const handleSelectBasePreset = (val: string) => {
    setBasePresetId(val);
    if (!val) return;
    const found = bases.find((b) => b.id === val);
    if (found) {
      setBaseLocation(found.location);
      setBaseLabel(found.name);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('ヘルパーの名前または記号を入力してください。');
      return;
    }

    const slotCheck = validateTimeSlots(defaultTimeSlots);
    if (!slotCheck.valid) {
      setError(slotCheck.errors.join(' '));
      return;
    }

    const pendingCustom = customSkillInput.trim().slice(0, 30);
    const finalSkills = pendingCustom && !skills.includes(pendingCustom)
      ? [...skills, pendingCustom]
      : skills;

    const matchedPreset = basePresetId ? bases.find((b) => b.id === basePresetId) : undefined;
    const existing = editingId ? helperMasters.find((h) => h.id === editingId) : undefined;
    const saved: HelperMaster = {
      id: existing ? existing.id : `helper_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      defaultAvailableStart: slotCheck.sorted[0].start,
      defaultAvailableEnd: slotCheck.sorted[slotCheck.sorted.length - 1].end,
      defaultTimeSlots: slotCheck.sorted,
      travelMode,
      basePresetId: matchedPreset ? matchedPreset.id : null,
      baseLocation: matchedPreset ? matchedPreset.location : baseLocation,
      baseLabel: matchedPreset ? matchedPreset.name : baseLabel.trim(),
      color: existing ? existing.color : HELPER_COLORS[helperMasters.length % HELPER_COLORS.length],
      gender,
      skills: finalSkills,
    };
    onSaveHelper(saved);
    closeForm();
  };

  const workingCount = dayHelpers.filter((h) => h.working !== false).length;
  const dateLabel = formatJapaneseDate(selectedDate);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div className="section-header compact-section-header">
        <h2 className="section-title">
          稼働 {workingCount} / {helperMasters.length}名
          <span className="section-date-sub">（{dateLabel}）</span>
        </h2>
        {!formOpen && (
          <div className="section-actions">
            <button
              id="btn-manage-bases-inline"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenBases}
            >
              <IconHome size={14} />
              <span>拠点</span>
            </button>
            <button
              id="btn-add-helper"
              type="button"
              className="btn btn-soft btn-sm"
              onClick={openNewForm}
            >
              <IconPlus size={14} />
              <span>追加</span>
            </button>
          </div>
        )}
      </div>

      {formOpen && (
        <form className="form-card" onSubmit={handleSubmit} noValidate>
          <h3 className="form-title">
            <IconUsers size={16} />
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="form-label">標準の稼働時間帯（中抜け複数枠可）</span>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                style={{ minHeight: '30px', padding: '2px 8px', fontSize: '0.75rem' }}
                onClick={() =>
                  setDefaultTimeSlots((prev) => [...prev, { start: '13:00', end: '17:00' }])
                }
              >
                <IconPlus size={12} />
                <span>枠を追加</span>
              </button>
            </div>
            <div className="shift-slots-list">
              {defaultTimeSlots.map((slot, idx) => (
                <div key={idx} className="shift-slot-row">
                  <span className="slot-tag tabular">枠{idx + 1}</span>
                  <input
                    aria-label={`標準稼働枠${idx + 1}開始時刻`}
                    className="input tabular shift-time-input"
                    type="time"
                    value={slot.start}
                    onChange={(e) =>
                      setDefaultTimeSlots((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, start: e.target.value } : s))
                      )
                    }
                  />
                  <span className="slot-tilde">〜</span>
                  <input
                    aria-label={`標準稼働枠${idx + 1}終了時刻`}
                    className="input tabular shift-time-input"
                    type="time"
                    value={slot.end}
                    onChange={(e) =>
                      setDefaultTimeSlots((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, end: e.target.value } : s))
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm shift-del-btn"
                    disabled={defaultTimeSlots.length <= 1}
                    onClick={() =>
                      setDefaultTimeSlots((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label={`標準枠${idx + 1}を削除`}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              ))}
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
                  <ModeIcon mode={mode} size={18} />
                  <span>{TRAVEL_MODE_LABELS[mode]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">性別（共通・任意）</span>
            <div className="segment-3-grid" role="radiogroup" aria-label="ヘルパーの性別">
              {(['unspecified', 'female', 'male'] as Gender[]).map((g) => (
                <button
                  key={g}
                  id={`helper-gender-${g}`}
                  type="button"
                  role="radio"
                  aria-checked={gender === g}
                  className={`chip-btn${gender === g ? ' active' : ''}`}
                  onClick={() => setGender(g)}
                >
                  {GENDER_LABELS[g]}
                </button>
              ))}
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">保有資格・対応スキル（共通・任意）</span>
            <div className="skill-chip-grid">
              {skillOptions.map((skill) => {
                const active = skills.includes(skill);
                return (
                  <button
                    key={skill}
                    type="button"
                    aria-pressed={active}
                    className={`skill-chip${active ? ' active' : ''}`}
                    onClick={() => toggleSkill(skill)}
                  >
                    {active && <IconCheck size={12} />}
                    <span>{skill}</span>
                  </button>
                );
              })}
            </div>
            <div className="custom-skill-row">
              <input
                id="helper-custom-skill-input"
                className="input"
                type="text"
                placeholder="その他の資格・スキル名を入力"
                value={customSkillInput}
                onChange={(e) => setCustomSkillInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomSkill();
                  }
                }}
                maxLength={30}
              />
              <button
                id="btn-add-helper-skill"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={addCustomSkill}
              >
                追加
              </button>
            </div>
          </div>

          <div className="form-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <label htmlFor="helper-base-preset" className="form-label">
                出発拠点（共通）
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ minHeight: '28px', padding: '2px 6px', fontSize: '0.76rem', color: 'var(--primary)' }}
                onClick={onOpenBases}
              >
                拠点リスト管理
              </button>
            </div>
            <select
              id="helper-base-preset"
              className="select"
              value={basePresetId}
              onChange={(e) => handleSelectBasePreset(e.target.value)}
            >
              <option value="">個別に地図ピンを設定する</option>
              {bases.map((b) => (
                <option key={b.id} value={b.id}>
                  拠点：{b.name}
                </option>
              ))}
            </select>

            {!basePresetId && (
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
                      <span>未設定（移動0分で計算）</span>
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
            )}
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
            担当ヘルパーを登録するか、右上の「メニュー」または下のボタンからダミーデータを読み込んで試せます。
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={openNewForm}>
              <IconPlus size={16} />
              <span>ヘルパーを登録</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={onRequestLoadDummy}>
              <IconDemo size={16} />
              <span>ダミー読込</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="entity-list compact-list">
          {helperMasters.map((master) => {
            const resolved = dayHelpers.find((h) => h.id === master.id);
            const isWorking = resolved ? resolved.working !== false : true;
            const currentSlots = resolved
              ? getHelperTimeSlots(resolved)
              : master.defaultTimeSlots;
            const isExpanded = expandedHelperId === master.id;
            const baseName = resolved?.baseLabel || '';
            const hasBase = Boolean(resolved?.baseLocation);
            const helperGender = master.gender === 'female' || master.gender === 'male' ? master.gender : 'unspecified';
            const helperSkills = Array.isArray(master.skills) ? master.skills : [];

            return (
              <article
                key={master.id}
                className={`compact-helper-card${!isWorking ? ' entity-card-off' : ''}`}
              >
                <div className="compact-helper-row">
                  <div className="compact-helper-info">
                    <div className="compact-helper-title-line">
                      <span className="color-dot" style={{ background: master.color }} />
                      <strong className="compact-card-title">{master.name}</strong>
                      <span className="badge badge-neutral compact-badge">
                        <ModeIcon mode={master.travelMode} size={13} />
                        <span>{TRAVEL_MODE_LABELS[master.travelMode]}</span>
                      </span>
                      {helperGender !== 'unspecified' && (
                        <span className="badge badge-info compact-badge">
                          {GENDER_LABELS[helperGender]}
                        </span>
                      )}
                      {!hasBase && (
                        <button
                          type="button"
                          className="badge badge-warn compact-badge"
                          style={{ border: '1px solid var(--warn-border)', cursor: 'pointer' }}
                          onClick={() =>
                            onStartPinPick(master.name + ' の出発拠点', master.id, null, false)
                          }
                        >
                          拠点未設定
                        </button>
                      )}
                    </div>
                    <div className="compact-helper-meta tabular">
                      {isWorking ? (
                        <span className="shift-summary-text">
                          {formatTimeSlotsSummary(currentSlots)}
                          {currentSlots.length > 1 && (
                            <span className="badge badge-primary compact-badge" style={{ marginLeft: '5px' }}>
                              {currentSlots.length}枠
                            </span>
                          )}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>
                          この日は休み
                        </span>
                      )}
                      {baseName && <span className="compact-base-name">{baseName}</span>}
                    </div>
                    {helperSkills.length > 0 && (
                      <div className="compact-skill-badges">
                        {helperSkills.slice(0, 3).map((sk) => (
                          <span key={sk} className="badge badge-neutral compact-badge">
                            {sk}
                          </span>
                        ))}
                        {helperSkills.length > 3 && (
                          <span className="badge badge-neutral compact-badge">
                            +{helperSkills.length - 3}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="compact-helper-controls">
                    <div
                      className="shift-toggle-group compact-toggle"
                      role="group"
                      aria-label={`${master.name}の出勤設定`}
                    >
                      <button
                        id={`shift-work-${master.id}`}
                        type="button"
                        className={`shift-toggle-btn${isWorking ? ' active-work' : ''}`}
                        onClick={() =>
                          onUpdateDailyShift(master.id, {
                            helperId: master.id,
                            working: true,
                            availableStart: currentSlots[0]?.start ?? master.defaultAvailableStart,
                            availableEnd:
                              currentSlots[currentSlots.length - 1]?.end ??
                              master.defaultAvailableEnd,
                            timeSlots: currentSlots,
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
                            availableStart: currentSlots[0]?.start ?? master.defaultAvailableStart,
                            availableEnd:
                              currentSlots[currentSlots.length - 1]?.end ??
                              master.defaultAvailableEnd,
                            timeSlots: currentSlots,
                          })
                        }
                      >
                        休み
                      </button>
                    </div>
                    <button
                      id={`btn-expand-helper-${master.id}`}
                      type="button"
                      className="btn btn-secondary btn-sm compact-icon-btn"
                      onClick={() => setExpandedHelperId(isExpanded ? null : master.id)}
                      aria-expanded={isExpanded}
                      title="シフト枠調整・詳細"
                    >
                      <span>{isExpanded ? '閉じる' : '調整'}</span>
                      {isExpanded ? <IconChevronUp size={13} /> : <IconChevronDown size={13} />}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="compact-helper-expand">
                    {isWorking && (
                      <DailyShiftEditor
                        helperName={master.name}
                        initialSlots={currentSlots}
                        onApply={(sorted) => {
                          onUpdateDailyShift(master.id, {
                            helperId: master.id,
                            working: true,
                            availableStart: sorted[0].start,
                            availableEnd: sorted[sorted.length - 1].end,
                            timeSlots: sorted,
                          });
                          setExpandedHelperId(null);
                        }}
                        onCancel={() => setExpandedHelperId(null)}
                      />
                    )}
                    <div className="compact-expand-footer">
                      {isWorking && hasRouteForDate && (
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          onClick={() => onRequestAbsenceReassign(master.id)}
                        >
                          <IconUserX size={13} />
                          <span>急な欠勤として再振り分け</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEditForm(master)}
                      >
                        <IconEdit size={13} />
                        <span>共通情報を編集</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => onRequestDeleteHelper(master)}
                      >
                        <IconTrash size={13} />
                        <span>削除</span>
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
