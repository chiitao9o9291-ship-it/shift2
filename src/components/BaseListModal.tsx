import { useEffect, useState } from 'react';
import type { BaseLocationMaster, HelperMaster, LatLng } from '../types/domain';
import {
  IconCheck,
  IconClose,
  IconEdit,
  IconHome,
  IconPin,
  IconPlus,
  IconTrash,
} from './Icons';

interface BaseListModalProps {
  open: boolean;
  isPinPicking?: boolean;
  bases: BaseLocationMaster[];
  helpers: HelperMaster[];
  pendingPickedLoc: { token: number; location: LatLng } | null;
  onConsumePickedLoc: () => void;
  onSaveBase: (base: BaseLocationMaster) => void;
  onRequestDeleteBase: (base: BaseLocationMaster) => void;
  onStartPinPick: (label: string, baseId: string | undefined, currentLoc: LatLng | null) => void;
  onClose: () => void;
}

export function BaseListModal({
  open,
  isPinPicking = false,
  bases,
  helpers,
  pendingPickedLoc,
  onConsumePickedLoc,
  onSaveBase,
  onRequestDeleteBase,
  onStartPinPick,
  onClose,
}: BaseListModalProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingPickedLoc && formOpen) {
      setLocation(pendingPickedLoc.location);
      onConsumePickedLoc();
    }
  }, [pendingPickedLoc, formOpen, onConsumePickedLoc]);

  useEffect(() => {
    if (!open || isPinPicking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isPinPicking, onClose]);

  if (!open) return null;

  const openNew = () => {
    setEditingId(null);
    setName('');
    setLocation(null);
    setError(null);
    setFormOpen(true);
  };

  const openEdit = (base: BaseLocationMaster) => {
    setEditingId(base.id);
    setName(base.name);
    setLocation(base.location);
    setError(null);
    setFormOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('拠点名を入力してください（例：北口ステーション）。');
      return;
    }
    if (!location) {
      setError('地図をタップして拠点の位置ピンを設定してください。');
      return;
    }
    const saved: BaseLocationMaster = {
      id: editingId || `base_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      location,
    };
    onSaveBase(saved);
    setFormOpen(false);
    setEditingId(null);
    setError(null);
  };

  return (
    <div
      className="modal-backdrop"
      style={{ display: isPinPicking ? 'none' : undefined }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="base-list-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel ios-sheet-grouped">
        <div className="modal-head">
          <h2 id="base-list-title" className="modal-title">
            <IconHome size={18} />
            <span>よく使う拠点リスト（{bases.length}件）</span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal-body">
          <p className="form-hint" style={{ margin: 0 }}>
            事業所・駅・詰所などを登録しておくと、ヘルパー登録画面のプルダウンからすぐ出発拠点として選べます。
          </p>

          {!formOpen && (
            <button
              id="btn-add-base-preset"
              type="button"
              className="btn btn-soft btn-block"
              onClick={openNew}
            >
              <IconPlus size={16} />
              <span>新しい拠点を追加</span>
            </button>
          )}

          {formOpen && (
            <form className="form-card" onSubmit={handleSubmit} noValidate>
              <h3 className="form-title">
                <IconPin size={16} />
                <span>{editingId ? '拠点を編集' : '拠点を新規登録'}</span>
              </h3>

              <div className="form-field">
                <label htmlFor="base-name-input" className="form-label">
                  拠点名 <span style={{ color: 'var(--danger-fg)' }}>*</span>
                </label>
                <input
                  id="base-name-input"
                  className="input"
                  type="text"
                  placeholder="例：北口ステーション、〇〇駅前詰所"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={50}
                />
              </div>

              <div className="form-field">
                <div className="pin-box">
                  <div className="pin-status-row">
                    {location ? (
                      <span className="badge badge-safe">
                        <IconCheck size={12} />
                        <span>位置設定済み</span>
                      </span>
                    ) : (
                      <span className="badge badge-warn">
                        <IconPin size={12} />
                        <span>未設定</span>
                      </span>
                    )}
                    {location && (
                      <span className="form-hint tabular">
                        {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                      </span>
                    )}
                  </div>
                  <button
                    id="btn-pick-base-preset-loc"
                    type="button"
                    className="btn btn-secondary btn-block"
                    onClick={() =>
                      onStartPinPick(
                        name.trim() || 'よく使う拠点',
                        editingId || undefined,
                        location
                      )
                    }
                  >
                    <IconPin size={16} />
                    <span>
                      {location ? '地図上で位置を変更する' : '地図をタップして位置を設定'}
                    </span>
                  </button>
                </div>
              </div>

              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}

              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setFormOpen(false);
                    setError(null);
                  }}
                >
                  キャンセル
                </button>
                <button id="btn-save-base-preset" type="submit" className="btn btn-primary btn-sm">
                  <IconCheck size={15} />
                  <span>{editingId ? '変更を保存' : '拠点を保存'}</span>
                </button>
              </div>
            </form>
          )}

          {bases.length === 0 && !formOpen ? (
            <div className="empty-state" style={{ padding: '18px 14px' }}>
              <p className="empty-title">登録された拠点はまだありません</p>
              <p className="empty-desc">
                事業所や最寄り駅などを登録しておくと、複数ヘルパーの出発拠点設定が簡単になります。
              </p>
            </div>
          ) : (
            <div className="entity-list" style={{ gap: '8px' }}>
              {bases.map((base) => {
                const usedCount = helpers.filter((h) => h.basePresetId === base.id).length;
                return (
                  <div key={base.id} className="compact-card">
                    <div className="compact-card-main">
                      <div className="compact-card-row">
                        <strong className="compact-card-title">{base.name}</strong>
                        {usedCount > 0 && (
                          <span className="badge badge-info tabular">利用中 {usedCount}名</span>
                        )}
                      </div>
                      <span className="form-hint tabular">
                        {base.location.lat.toFixed(4)}, {base.location.lng.toFixed(4)}
                      </span>
                    </div>
                    <div className="compact-card-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEdit(base)}
                      >
                        <IconEdit size={13} />
                        <span>編集</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        onClick={() => onRequestDeleteBase(base)}
                        aria-label={`${base.name}を削除`}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
