import { useEffect, useMemo, useState } from 'react';
import type { Helper, LatLng, Visit } from '../types/domain';
import { parseTimeToMin } from '../lib/time';
import {
  IconCheck,
  IconEdit,
  IconLock,
  IconPaste,
  IconPin,
  IconPlus,
  IconTrash,
} from './Icons';

interface VisitTabProps {
  helpers: Helper[];
  visits: Visit[];
  editVisitRequest: { visitId: string; token: number } | null;
  onConsumeEditVisitRequest: () => void;
  pendingPickedLoc: { token: number; location: LatLng } | null;
  onConsumePickedLoc: () => void;
  onSaveVisit: (visit: Visit) => void;
  onRequestDeleteVisit: (visit: Visit) => void;
  onStartPinPick: (
    label: string,
    visitId: string | undefined,
    currentLoc: LatLng | null,
    fromForm: boolean
  ) => void;
  onOpenBulkImport: () => void;
  onSelectVisitOnMap: (visitId: string) => void;
}

const DURATION_PRESETS = [30, 45, 60, 90];

export function VisitTab({
  helpers,
  visits,
  editVisitRequest,
  onConsumeEditVisitRequest,
  pendingPickedLoc,
  onConsumePickedLoc,
  onSaveVisit,
  onRequestDeleteVisit,
  onStartPinPick,
  onOpenBulkImport,
  onSelectVisitOnMap,
}: VisitTabProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [clientLabel, setClientLabel] = useState('');
  const [memo, setMemo] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [windowStart, setWindowStart] = useState('09:00');
  const [windowEnd, setWindowEnd] = useState('10:00');
  const [durationMin, setDurationMin] = useState<number>(60);
  const [requiredHelperId, setRequiredHelperId] = useState<string>('');
  const [ngHelperIds, setNgHelperIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const helperMap = useMemo(() => new Map(helpers.map((h) => [h.id, h])), [helpers]);

  const sortedVisits = useMemo(() => {
    return [...visits].sort((a, b) => {
      const aMin = parseTimeToMin(a.windowStart) ?? 9999;
      const bMin = parseTimeToMin(b.windowStart) ?? 9999;
      if (aMin !== bMin) return aMin - bMin;
      return a.clientLabel.localeCompare(b.clientLabel, 'ja');
    });
  }, [visits]);

  const openEditForm = (visit: Visit) => {
    setEditingId(visit.id);
    setClientLabel(visit.clientLabel);
    setMemo(visit.memo);
    setLocation(visit.location);
    setWindowStart(visit.windowStart);
    setWindowEnd(visit.windowEnd);
    setDurationMin(visit.durationMin);
    setRequiredHelperId(visit.requiredHelperId || '');
    setNgHelperIds(visit.ngHelperIds);
    setError(null);
    setFormOpen(true);
  };

  useEffect(() => {
    if (editVisitRequest) {
      const target = visits.find((v) => v.id === editVisitRequest.visitId);
      if (target) {
        openEditForm(target);
      }
      onConsumeEditVisitRequest();
    }
  }, [editVisitRequest, visits, onConsumeEditVisitRequest]);

  useEffect(() => {
    if (pendingPickedLoc && formOpen) {
      setLocation(pendingPickedLoc.location);
      onConsumePickedLoc();
    }
  }, [pendingPickedLoc, formOpen, onConsumePickedLoc]);

  const openNewForm = () => {
    setEditingId(null);
    setClientLabel('');
    setMemo('');
    setLocation(null);
    setWindowStart('09:00');
    setWindowEnd('10:00');
    setDurationMin(60);
    setRequiredHelperId('');
    setNgHelperIds([]);
    setError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setError(null);
  };

  const toggleNgHelper = (helperId: string) => {
    if (requiredHelperId === helperId) return;
    setNgHelperIds((prev) =>
      prev.includes(helperId) ? prev.filter((id) => id !== helperId) : [...prev, helperId]
    );
  };

  const handleRequiredChange = (val: string) => {
    setRequiredHelperId(val);
    if (val) {
      setNgHelperIds((prev) => prev.filter((id) => id !== val));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedLabel = clientLabel.trim();
    if (!trimmedLabel) {
      setError('利用者ID・記号を入力してください（例：利用者A）。');
      return;
    }
    const startMin = parseTimeToMin(windowStart);
    const endMin = parseTimeToMin(windowEnd);
    if (startMin === null || endMin === null) {
      setError('希望訪問時間帯を正しく入力してください。');
      return;
    }
    if (startMin >= endMin) {
      setError('終了時刻は開始時刻より後にしてください。');
      return;
    }
    const dur = Math.round(Number(durationMin));
    if (!Number.isFinite(dur) || dur < 1 || dur > 720) {
      setError('所要時間は1〜720分の範囲で入力してください。');
      return;
    }
    if (endMin - startMin < dur) {
      setError(`希望時間帯の幅（${endMin - startMin}分）が所要時間（${dur}分）より短いです。`);
      return;
    }

    const saved: Visit = {
      id: editingId || `visit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      clientLabel: trimmedLabel,
      memo: memo.trim(),
      location,
      windowStart,
      windowEnd,
      durationMin: dur,
      requiredHelperId: requiredHelperId || null,
      ngHelperIds: ngHelperIds.filter((id) => id !== requiredHelperId),
    };
    onSaveVisit(saved);
    closeForm();
  };

  const missingPinCount = visits.filter((v) => !v.location).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="section-header">
        <h2 className="section-title">訪問予定一覧（{visits.length}件）</h2>
        {!formOpen && (
          <div className="section-actions">
            <button
              id="btn-open-bulk-import"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onOpenBulkImport}
            >
              <IconPaste size={15} />
              <span>定型文を取り込み</span>
            </button>
            <button
              id="btn-add-visit"
              type="button"
              className="btn btn-soft btn-sm"
              onClick={openNewForm}
            >
              <IconPlus size={15} />
              <span>訪問先を追加</span>
            </button>
          </div>
        )}
      </div>

      {missingPinCount > 0 && !formOpen && (
        <div className="notice-banner notice-banner-warn" style={{ margin: 0 }}>
          <span>
            位置ピンが未設定の訪問先が <strong>{missingPinCount}件</strong> あります。ルート計算に含めるには「未設定」ボタンを押して地図上でピンを置いてください。
          </span>
        </div>
      )}

      {formOpen && (
        <form className="form-card" onSubmit={handleSubmit} noValidate>
          <h3 className="form-title">
            <IconPin size={17} />
            <span>{editingId ? '訪問予定を編集' : '訪問予定を新規登録'}</span>
          </h3>

          <div className="form-field">
            <label htmlFor="visit-label-input" className="form-label">
              利用者ID・記号 <span style={{ color: 'var(--danger-fg)' }}>*</span>
            </label>
            <input
              id="visit-label-input"
              className="input"
              type="text"
              placeholder="例：利用者A、U-01"
              value={clientLabel}
              onChange={(e) => setClientLabel(e.target.value)}
              maxLength={40}
            />
            <span className="form-hint form-hint-privacy">
              <IconLock size={12} />
              <span>氏名ではなく記号・イニシャル推奨（例：利用者A）</span>
            </span>
          </div>

          <div className="form-field">
            <label htmlFor="visit-memo-input" className="form-label">
              番地・手元用メモ（任意）
            </label>
            <textarea
              id="visit-memo-input"
              className="textarea"
              placeholder="例：2F南側・鍵ボックスあり・駐車不可"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              maxLength={200}
            />
            <span className="form-hint form-hint-privacy">
              <IconLock size={12} />
              <span>このメモは端末内のみ保存され、外部へは一切送信されません</span>
            </span>
          </div>

          <div className="form-field">
            <span className="form-label">利用者宅の位置（地図ピン）</span>
            <div className="pin-box">
              <div className="pin-status-row">
                {location ? (
                  <span className="badge badge-safe">
                    <IconCheck size={12} />
                    <span>ピン設定済み</span>
                  </span>
                ) : (
                  <span className="badge badge-warn">
                    <IconPin size={12} />
                    <span>未設定（ルート計算の対象外）</span>
                  </span>
                )}
                {location && (
                  <span className="form-hint tabular">
                    {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                  </span>
                )}
              </div>
              <button
                id="btn-pick-visit-loc"
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() =>
                  onStartPinPick(
                    clientLabel.trim() || '訪問先',
                    editingId || undefined,
                    location,
                    true
                  )
                }
              >
                <IconPin size={16} />
                <span>{location ? '地図上で位置ピンを変更する' : '地図をタップして位置を設定'}</span>
              </button>
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">希望訪問時間帯</span>
            <div className="time-range-row">
              <input
                id="visit-start-input"
                aria-label="希望開始時刻"
                className="input tabular"
                type="time"
                value={windowStart}
                onChange={(e) => setWindowStart(e.target.value)}
              />
              <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>〜</span>
              <input
                id="visit-end-input"
                aria-label="希望終了時刻"
                className="input tabular"
                type="time"
                value={windowEnd}
                onChange={(e) => setWindowEnd(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="visit-duration-input" className="form-label">
              所要時間（分）
            </label>
            <div className="preset-row">
              {DURATION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`chip-btn tabular${durationMin === preset ? ' active' : ''}`}
                  onClick={() => setDurationMin(preset)}
                >
                  {preset}分
                </button>
              ))}
            </div>
            <input
              id="visit-duration-input"
              className="input tabular"
              type="number"
              min={1}
              max={720}
              value={durationMin}
              onChange={(e) => setDurationMin(Number(e.target.value))}
            />
          </div>

          <div className="form-field">
            <label htmlFor="visit-required-helper" className="form-label">
              必須ヘルパー指定（任意）
            </label>
            <select
              id="visit-required-helper"
              className="select"
              value={requiredHelperId}
              onChange={(e) => handleRequiredChange(e.target.value)}
            >
              <option value="">指定なし（誰でも担当可）</option>
              {helpers.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>

          {helpers.length > 0 && (
            <div className="form-field">
              <span className="form-label">NGヘルパー指定（任意・複数選択可）</span>
              <div className="preset-row">
                {helpers.map((h) => {
                  const isNg = ngHelperIds.includes(h.id);
                  const isReq = requiredHelperId === h.id;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      disabled={isReq}
                      className={`chip-btn chip-btn-danger${isNg ? ' active' : ''}`}
                      onClick={() => toggleNgHelper(h.id)}
                      title={isReq ? '必須ヘルパーに指定中のためNGにできません' : undefined}
                    >
                      {isNg ? `NG: ${h.name}` : h.name}
                    </button>
                  );
                })}
              </div>
              <span className="form-hint">
                必須ヘルパーとNGヘルパーを同時に同じ担当者へ設定することはできません。
              </span>
            </div>
          )}

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={closeForm}>
              キャンセル
            </button>
            <button id="btn-save-visit" type="submit" className="btn btn-primary">
              <IconCheck size={16} />
              <span>{editingId ? '変更を保存' : '訪問予定を登録'}</span>
            </button>
          </div>
        </form>
      )}

      {sortedVisits.length === 0 && !formOpen ? (
        <div className="empty-state">
          <span className="empty-icon">
            <IconPin size={24} />
          </span>
          <p className="empty-title">訪問予定がまだありません</p>
          <p className="empty-desc">
            1件ずつ登録するか、定型メモをまとめてコピー＆ペーストして確認プレビューから取り込めます。
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={openNewForm}>
              <IconPlus size={16} />
              <span>訪問先を追加</span>
            </button>
            <button type="button" className="btn btn-secondary" onClick={onOpenBulkImport}>
              <IconPaste size={16} />
              <span>定型文をコピペ取り込み</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="entity-list">
          {sortedVisits.map((visit) => {
            const reqHelper = visit.requiredHelperId
              ? helperMap.get(visit.requiredHelperId)
              : undefined;
            const ngNames = visit.ngHelperIds
              .map((id) => helperMap.get(id)?.name)
              .filter((n): n is string => Boolean(n));

            return (
              <article key={visit.id} className="entity-card">
                <div className="entity-card-top">
                  <div className="entity-title-row">
                    <span className="entity-name">{visit.clientLabel}</span>
                    {reqHelper && (
                      <span className="badge badge-info">必須：{reqHelper.name}</span>
                    )}
                    {ngNames.length > 0 && (
                      <span className="badge badge-danger">NG：{ngNames.join('・')}</span>
                    )}
                  </div>
                  {visit.location ? (
                    <button
                      type="button"
                      className="badge badge-safe"
                      style={{ cursor: 'pointer', border: '1px solid var(--safe-border)' }}
                      onClick={() => onSelectVisitOnMap(visit.id)}
                      title="地図上で表示"
                    >
                      <IconPin size={12} />
                      <span>設定済</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="pin-missing-btn"
                      onClick={() => onStartPinPick(visit.clientLabel, visit.id, null, false)}
                    >
                      <IconPin size={13} />
                      <span>未設定・地図で設定</span>
                    </button>
                  )}
                </div>

                <div className="entity-meta tabular">
                  <span>
                    希望：{visit.windowStart} 〜 {visit.windowEnd}
                  </span>
                  <span>所要：{visit.durationMin}分</span>
                </div>

                {visit.memo && (
                  <div className="entity-memo">
                    <span className="entity-memo-tag">端末内メモ</span>
                    {visit.memo}
                  </div>
                )}

                <div className="entity-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => openEditForm(visit)}
                  >
                    <IconEdit size={14} />
                    <span>編集</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => onRequestDeleteVisit(visit)}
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
