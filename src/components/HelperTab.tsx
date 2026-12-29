import { useEffect, useState } from 'react';
import {
  HELPER_COLORS,
  TRAVEL_MODE_LABELS,
  type Helper,
  type LatLng,
  type TravelMode,
} from '../types/domain';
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
  helpers: Helper[];
  pendingPickedLoc: { token: number; location: LatLng } | null;
  onConsumePickedLoc: () => void;
  onSaveHelper: (helper: Helper) => void;
  onRequestDeleteHelper: (helper: Helper) => void;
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
  helpers,
  pendingPickedLoc,
  onConsumePickedLoc,
  onSaveHelper,
  onRequestDeleteHelper,
  onStartPinPick,
  onRequestLoadDummy,
}: HelperTabProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [availableStart, setAvailableStart] = useState('09:00');
  const [availableEnd, setAvailableEnd] = useState('17:00');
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
    setAvailableStart('09:00');
    setAvailableEnd('17:00');
    setTravelMode('bicycle');
    setBaseLocation(null);
    setBaseLabel('');
    setError(null);
    setFormOpen(true);
  };

  const openEditForm = (helper: Helper) => {
    setEditingId(helper.id);
    setName(helper.name);
    setAvailableStart(helper.availableStart);
    setAvailableEnd(helper.availableEnd);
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
    const startMin = parseTimeToMin(availableStart);
    const endMin = parseTimeToMin(availableEnd);
    if (startMin === null || endMin === null) {
      setError('稼働時間帯を正しく入力してください。');
      return;
    }
    if (startMin >= endMin) {
      setError('稼働終了時刻は開始時刻より後にしてください。');
      return;
    }

    const existing = editingId ? helpers.find((h) => h.id === editingId) : undefined;
    const saved: Helper = {
      id: existing ? existing.id : `helper_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      availableStart,
      availableEnd,
      travelMode,
      baseLocation,
      baseLabel: baseLabel.trim(),
      color: existing ? existing.color : HELPER_COLORS[helpers.length % HELPER_COLORS.length],
    };
    onSaveHelper(saved);
    closeForm();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="section-header">
        <h2 className="section-title">ヘルパー一覧（{helpers.length}名）</h2>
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
            <span>{editingId ? 'ヘルパーを編集' : 'ヘルパーを新規登録'}</span>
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
            <span className="form-label">稼働可能時間帯</span>
            <div className="time-range-row">
              <input
                id="helper-start-input"
                aria-label="稼働開始時刻"
                className="input tabular"
                type="time"
                value={availableStart}
                onChange={(e) => setAvailableStart(e.target.value)}
              />
              <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>〜</span>
              <input
                id="helper-end-input"
                aria-label="稼働終了時刻"
                className="input tabular"
                type="time"
                value={availableEnd}
                onChange={(e) => setAvailableEnd(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">移動手段</span>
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
            <span className="form-label">出発拠点（地図ピン）</span>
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
                <span>{baseLocation ? '地図上で出発拠点を変更する' : '地図をタップして出発拠点を設定'}</span>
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
              <span>{editingId ? '変更を保存' : 'ヘルパーを登録'}</span>
            </button>
          </div>
        </form>
      )}

      {helpers.length === 0 && !formOpen ? (
        <div className="empty-state">
          <span className="empty-icon">
            <IconUsers size={24} />
          </span>
          <p className="empty-title">ヘルパーがまだ登録されていません</p>
          <p className="empty-desc">
            担当ヘルパーの稼働時間と出発拠点を登録するか、ダミーデータを読み込んで動作をお試しください。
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
          {helpers.map((helper) => (
            <article key={helper.id} className="entity-card">
              <div className="entity-card-top">
                <div className="entity-title-row">
                  <span className="color-dot" style={{ background: helper.color }} />
                  <span className="entity-name">{helper.name}</span>
                  <span className="badge badge-neutral">
                    <ModeIcon mode={helper.travelMode} />
                    <span>{TRAVEL_MODE_LABELS[helper.travelMode]}</span>
                  </span>
                </div>
                {helper.baseLocation ? (
                  <span className="badge badge-safe">
                    <IconHome size={12} />
                    <span>拠点設定済</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="pin-missing-btn"
                    onClick={() => onStartPinPick(helper.name + ' の出発拠点', helper.id, null, false)}
                  >
                    <IconPin size={13} />
                    <span>拠点未設定・地図で置く</span>
                  </button>
                )}
              </div>

              <div className="entity-meta tabular">
                <span>
                  稼働：{helper.availableStart} 〜 {helper.availableEnd}
                </span>
                {helper.baseLabel && <span>拠点：{helper.baseLabel}</span>}
              </div>

              <div className="entity-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => openEditForm(helper)}
                >
                  <IconEdit size={14} />
                  <span>編集</span>
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline btn-sm"
                  onClick={() => onRequestDeleteHelper(helper)}
                >
                  <IconTrash size={14} />
                  <span>削除</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
