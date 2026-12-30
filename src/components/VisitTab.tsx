import { useEffect, useMemo, useState } from 'react';
import {
  COMPATIBILITY_META,
  COMPATIBILITY_ORDER,
  GENDER_PREF_LABELS,
  PRESET_SKILLS,
  type ClientMaster,
  type CompatibilityLevel,
  type DailyVisit,
  type GenderPreference,
  type HelperMaster,
  type LatLng,
  type RequiredStaffCount,
  type Visit,
} from '../types/domain';
import { formatJapaneseDate } from '../lib/date';
import { parseTimeToMin } from '../lib/time';
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconClose,
  IconCopy,
  IconLock,
  IconPaste,
  IconPin,
  IconPlus,
  IconTrash,
} from './Icons';

export interface VisitFormSavePayload {
  dailyVisit: DailyVisit;
  client: ClientMaster;
}

interface VisitTabProps {
  selectedDate: string;
  helperMasters: HelperMaster[];
  clients: ClientMaster[];
  dayVisits: Visit[];
  allKnownSkills: string[];
  isPinPicking: boolean;
  editVisitRequest: { visitId: string; token: number } | null;
  onConsumeEditVisitRequest: () => void;
  pendingPickedLoc: { token: number; location: LatLng } | null;
  onConsumePickedLoc: () => void;
  onSaveVisit: (payload: VisitFormSavePayload) => void;
  onRequestDeleteVisit: (visit: Visit) => void;
  onStartPinPick: (
    label: string,
    visitId: string | undefined,
    clientId: string | undefined,
    currentLoc: LatLng | null,
    fromForm: boolean
  ) => void;
  onOpenBulkImport: () => void;
  onOpenCopyDay: () => void;
  onSelectVisitOnMap: (visitId: string) => void;
}

const DURATION_PRESETS = [30, 45, 60, 90];

export function VisitTab({
  selectedDate,
  helperMasters,
  clients,
  dayVisits,
  allKnownSkills,
  isPinPicking,
  editVisitRequest,
  onConsumeEditVisitRequest,
  pendingPickedLoc,
  onConsumePickedLoc,
  onSaveVisit,
  onRequestDeleteVisit,
  onStartPinPick,
  onOpenBulkImport,
  onOpenCopyDay,
  onSelectVisitOnMap,
}: VisitTabProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingVisitId, setEditingVisitId] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [clientLabel, setClientLabel] = useState('');
  const [memo, setMemo] = useState('');
  const [dayMemo, setDayMemo] = useState('');
  const [location, setLocation] = useState<LatLng | null>(null);
  const [windowStart, setWindowStart] = useState('09:00');
  const [windowEnd, setWindowEnd] = useState('10:00');
  const [durationMin, setDurationMin] = useState<number>(60);
  const [requiredHelperId, setRequiredHelperId] = useState<string>('');
  const [compatibility, setCompatibility] = useState<Record<string, CompatibilityLevel>>({});
  const [preferredGender, setPreferredGender] = useState<GenderPreference>('any');
  const [requiredSkills, setRequiredSkills] = useState<string[]>([]);
  const [requiredStaff, setRequiredStaff] = useState<RequiredStaffCount>(1);
  const [customSkillInput, setCustomSkillInput] = useState('');
  const [specialtyOpen, setSpecialtyOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const helperMap = useMemo(
    () => new Map(helperMasters.map((h) => [h.id, h])),
    [helperMasters]
  );
  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);

  const skillOptions = useMemo(
    () => Array.from(new Set([...PRESET_SKILLS, ...allKnownSkills, ...requiredSkills])),
    [allKnownSkills, requiredSkills]
  );

  const sortedVisits = useMemo(() => {
    return [...dayVisits].sort((a, b) => {
      const aMin = parseTimeToMin(a.windowStart) ?? 9999;
      const bMin = parseTimeToMin(b.windowStart) ?? 9999;
      if (aMin !== bMin) return aMin - bMin;
      return a.clientLabel.localeCompare(b.clientLabel, 'ja');
    });
  }, [dayVisits]);

  const toggleRequiredSkill = (skill: string) => {
    setRequiredSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill]
    );
  };

  const addCustomRequiredSkill = () => {
    const trimmed = customSkillInput.trim().slice(0, 30);
    if (!trimmed) return;
    setRequiredSkills((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setCustomSkillInput('');
  };

  const applyClientFields = (client: ClientMaster) => {
    setSelectedClientId(client.id);
    setClientLabel(client.clientLabel);
    setMemo(client.memo);
    setLocation(client.location);
    setRequiredHelperId(client.requiredHelperId || '');
    setCompatibility({ ...client.compatibility });
    const prefG: GenderPreference =
      client.preferredGender === 'female' || client.preferredGender === 'male'
        ? client.preferredGender
        : 'any';
    const reqSk = Array.isArray(client.requiredSkills) ? [...client.requiredSkills] : [];
    const reqSt: RequiredStaffCount = client.requiredStaff === 2 ? 2 : 1;
    setPreferredGender(prefG);
    setRequiredSkills(reqSk);
    setRequiredStaff(reqSt);
    setSpecialtyOpen(prefG !== 'any' || reqSk.length > 0 || reqSt === 2);
  };

  const openEditSheet = (visit: Visit) => {
    const client = visit.clientId ? clientMap.get(visit.clientId) : undefined;
    setEditingVisitId(visit.id);
    if (client) {
      applyClientFields(client);
      const visitStaff: RequiredStaffCount = visit.requiredStaff === 2 ? 2 : 1;
      setRequiredStaff(visitStaff);
      const prefG: GenderPreference =
        client.preferredGender === 'female' || client.preferredGender === 'male'
          ? client.preferredGender
          : 'any';
      const reqSk = Array.isArray(client.requiredSkills) ? client.requiredSkills : [];
      setSpecialtyOpen(prefG !== 'any' || reqSk.length > 0 || visitStaff === 2);
      if (client.memo && visit.memo.startsWith(client.memo + ' / ')) {
        setDayMemo(visit.memo.slice(client.memo.length + 3));
      } else if (!client.memo && visit.memo) {
        setDayMemo(visit.memo);
      } else {
        setDayMemo('');
      }
    } else {
      setSelectedClientId('');
      setClientLabel(visit.clientLabel);
      setMemo(visit.memo);
      setDayMemo('');
      setLocation(visit.location);
      setRequiredHelperId(visit.requiredHelperId || '');
      setCompatibility({ ...(visit.compatibility || {}) });
      const prefG: GenderPreference =
        visit.preferredGender === 'female' || visit.preferredGender === 'male'
          ? visit.preferredGender
          : 'any';
      const reqSk = Array.isArray(visit.requiredSkills) ? [...visit.requiredSkills] : [];
      const reqSt: RequiredStaffCount = visit.requiredStaff === 2 ? 2 : 1;
      setPreferredGender(prefG);
      setRequiredSkills(reqSk);
      setRequiredStaff(reqSt);
      setSpecialtyOpen(prefG !== 'any' || reqSk.length > 0 || reqSt === 2);
    }
    setCustomSkillInput('');
    setWindowStart(visit.windowStart);
    setWindowEnd(visit.windowEnd);
    setDurationMin(visit.durationMin);
    setError(null);
    setSheetOpen(true);
  };

  useEffect(() => {
    if (editVisitRequest) {
      const target = dayVisits.find((v) => v.id === editVisitRequest.visitId);
      if (target) {
        openEditSheet(target);
      }
      onConsumeEditVisitRequest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editVisitRequest]);

  useEffect(() => {
    if (pendingPickedLoc && sheetOpen) {
      setLocation(pendingPickedLoc.location);
      onConsumePickedLoc();
    }
  }, [pendingPickedLoc, sheetOpen, onConsumePickedLoc]);

  useEffect(() => {
    if (!sheetOpen || isPinPicking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSheet();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheetOpen, isPinPicking]);

  const openNewSheet = () => {
    setEditingVisitId(null);
    setSelectedClientId('');
    setClientLabel('');
    setMemo('');
    setDayMemo('');
    setLocation(null);
    setWindowStart('09:00');
    setWindowEnd('10:00');
    setDurationMin(60);
    setRequiredHelperId('');
    setCompatibility({});
    setPreferredGender('any');
    setRequiredSkills([]);
    setRequiredStaff(1);
    setCustomSkillInput('');
    setSpecialtyOpen(false);
    setError(null);
    setSheetOpen(true);
  };

  const closeSheet = () => {
    setSheetOpen(false);
    setEditingVisitId(null);
    setCustomSkillInput('');
    setError(null);
  };

  const handleSelectClientPreset = (val: string) => {
    if (!val) {
      setSelectedClientId('');
      setClientLabel('');
      setMemo('');
      setLocation(null);
      setRequiredHelperId('');
      setCompatibility({});
      setPreferredGender('any');
      setRequiredSkills([]);
      setRequiredStaff(1);
      setSpecialtyOpen(false);
      return;
    }
    const found = clientMap.get(val);
    if (found) {
      applyClientFields(found);
    }
  };

  const handleSetCompatibility = (helperId: string, level: CompatibilityLevel) => {
    if (level === 'ng' && requiredHelperId === helperId) return;
    setCompatibility((prev) => {
      const next = { ...prev };
      if (level === 'normal') {
        delete next[helperId];
      } else {
        next[helperId] = level;
      }
      return next;
    });
  };

  const handleRequiredChange = (val: string) => {
    setRequiredHelperId(val);
    if (val && compatibility[val] === 'ng') {
      setCompatibility((prev) => {
        const next = { ...prev };
        delete next[val];
        return next;
      });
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

    const clientId =
      selectedClientId || `client_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const cleanedCompat: Record<string, CompatibilityLevel> = {};
    Object.entries(compatibility).forEach(([hId, lvl]) => {
      if (lvl === 'normal') return;
      if (lvl === 'ng' && hId === requiredHelperId) return;
      if (helperMap.has(hId)) cleanedCompat[hId] = lvl;
    });

    const pendingCustom = customSkillInput.trim().slice(0, 30);
    const finalSkills =
      pendingCustom && !requiredSkills.includes(pendingCustom)
        ? [...requiredSkills, pendingCustom]
        : requiredSkills;

    const client: ClientMaster = {
      id: clientId,
      clientLabel: trimmedLabel,
      memo: memo.trim(),
      location,
      requiredHelperId: requiredHelperId || null,
      compatibility: cleanedCompat,
      preferredGender,
      requiredSkills: finalSkills,
      requiredStaff,
    };

    const dailyVisit: DailyVisit = {
      id: editingVisitId || `visit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      clientId,
      windowStart,
      windowEnd,
      durationMin: dur,
      dayMemo: dayMemo.trim() || undefined,
      requiredStaff,
    };

    onSaveVisit({ dailyVisit, client });
    closeSheet();
  };

  const missingPinCount = dayVisits.filter((v) => !v.location).length;
  const dateLabel = formatJapaneseDate(selectedDate);
  const editingVisitObj = editingVisitId
    ? dayVisits.find((v) => v.id === editingVisitId)
    : undefined;

  const specialtySummaryParts: string[] = [];
  if (requiredStaff === 2) specialtySummaryParts.push('2人介助');
  if (preferredGender !== 'any') specialtySummaryParts.push(GENDER_PREF_LABELS[preferredGender]);
  if (requiredSkills.length > 0) specialtySummaryParts.push(`必須資格 ${requiredSkills.length}件`);
  const specialtySummary =
    specialtySummaryParts.length > 0 ? specialtySummaryParts.join(' / ') : '指定なし・1名';

  return (
    <div className="ios-tab-content">
      <div className="ios-list-header">
        <div className="ios-list-header-title">
          <h2 className="section-title">訪問先</h2>
          <span className="ios-list-header-sub tabular">{dayVisits.length}件</span>
        </div>
        <button
          id="btn-add-visit"
          type="button"
          className="ios-add-pill"
          onClick={openNewSheet}
        >
          <IconPlus size={15} />
          <span>追加</span>
        </button>
      </div>

      {/* Quiet secondary actions strip */}
      <div className="ios-secondary-strip">
        <button
          id="btn-open-copy-day"
          type="button"
          className="ios-secondary-chip"
          onClick={onOpenCopyDay}
        >
          <IconCopy size={13} />
          <span>他日からコピー</span>
        </button>
        <button
          id="btn-open-bulk-import"
          type="button"
          className="ios-secondary-chip"
          onClick={onOpenBulkImport}
        >
          <IconPaste size={13} />
          <span>定型テキスト一括取込</span>
        </button>
      </div>

      {missingPinCount > 0 && (
        <div className="notice-banner notice-banner-warn ios-inline-notice">
          <span>
            位置ピン未設定が <strong>{missingPinCount}件</strong> あります。「未設定」をタップしてピンを置けます。
          </span>
        </div>
      )}

      {sortedVisits.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon">
            <IconPin size={24} />
          </span>
          <p className="empty-title">{dateLabel} の訪問予定はまだありません</p>
          <p className="empty-desc">
            1件ずつ追加するほか、別の日からコピー・定型メモの一括取り込みができます。
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={openNewSheet}>
              <IconPlus size={16} />
              <span>訪問予定を追加</span>
            </button>
            <button type="button" className="btn btn-soft" onClick={onOpenCopyDay}>
              <IconCopy size={15} />
              <span>他日からコピー</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="ios-group-card" role="list" aria-label="訪問予定一覧">
            {sortedVisits.map((visit) => {
              const reqHelper = visit.requiredHelperId
                ? helperMap.get(visit.requiredHelperId)
                : undefined;
              const compatEntries = Object.entries(visit.compatibility || {})
                .filter(([hId, lvl]) => helperMap.has(hId) && lvl !== 'normal')
                .map(([hId, lvl]) => ({
                  helperName: helperMap.get(hId)!.name,
                  level: lvl,
                }));
              const visitGender =
                visit.preferredGender === 'female' || visit.preferredGender === 'male'
                  ? visit.preferredGender
                  : 'any';
              const visitSkills = Array.isArray(visit.requiredSkills) ? visit.requiredSkills : [];
              const isTwoPerson = visit.requiredStaff === 2;

              return (
                <div
                  key={visit.id}
                  id={`visit-row-${visit.id}`}
                  role="button"
                  tabIndex={0}
                  className="ios-entity-row"
                  onClick={() => openEditSheet(visit)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openEditSheet(visit);
                    }
                  }}
                >
                  <div className="ios-visit-time-col tabular">
                    <span className="ios-visit-start">{visit.windowStart}</span>
                    <span className="ios-visit-dur">{visit.durationMin}分</span>
                  </div>

                  <div className="ios-entity-main">
                    <div className="ios-entity-title-line">
                      <strong className="ios-entity-title">{visit.clientLabel}</strong>
                      <span className="ios-visit-range tabular">
                        〜{visit.windowEnd}
                      </span>
                    </div>

                    {(isTwoPerson ||
                      visitGender !== 'any' ||
                      visitSkills.length > 0 ||
                      reqHelper ||
                      compatEntries.length > 0) && (
                      <div className="ios-chip-row">
                        {isTwoPerson && (
                          <span className="badge badge-two-person compact-badge">2人介助</span>
                        )}
                        {visitGender !== 'any' && (
                          <span className="badge badge-info compact-badge">
                            {GENDER_PREF_LABELS[visitGender]}
                          </span>
                        )}
                        {visitSkills.map((sk) => (
                          <span key={sk} className="badge badge-primary compact-badge">
                            {sk}
                          </span>
                        ))}
                        {reqHelper && (
                          <span className="badge badge-info compact-badge">
                            必須：{reqHelper.name}
                          </span>
                        )}
                        {compatEntries.map((entry) => {
                          const cls =
                            entry.level === 'preferred'
                              ? 'badge-safe'
                              : entry.level === 'avoid'
                              ? 'badge-warn'
                              : 'badge-danger';
                          return (
                            <span
                              key={`${entry.helperName}-${entry.level}`}
                              className={`badge ${cls} compact-badge`}
                            >
                              {COMPATIBILITY_META[entry.level].symbol} {entry.helperName}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {visit.memo && (
                      <span className="ios-visit-memo" title={visit.memo}>
                        {visit.memo}
                      </span>
                    )}
                  </div>

                  <div className="ios-entity-trailing">
                    {visit.location ? (
                      <button
                        type="button"
                        className="ios-pin-icon-btn"
                        aria-label={`${visit.clientLabel}を地図で表示`}
                        title="地図で表示"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectVisitOnMap(visit.id);
                        }}
                      >
                        <IconPin size={15} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="badge badge-warn compact-badge ios-inline-action-badge"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartPinPick(
                            visit.clientLabel,
                            visit.id,
                            visit.clientId,
                            null,
                            false
                          );
                        }}
                      >
                        未設定
                      </button>
                    )}
                    <IconChevronRight size={17} className="ios-chevron" />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="ios-list-footnote">
            行をタップすると、時間・位置ピン・相性・専門条件の編集や削除ができます。
          </p>
        </>
      )}

      {/* iOS Bottom Sheet Editor */}
      {sheetOpen && (
        <div
          className="modal-backdrop"
          style={{ display: isPinPicking ? 'none' : undefined }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="visit-sheet-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSheet();
          }}
        >
          <div className="modal-panel ios-sheet-grouped">
            <div className="modal-head">
              <h2 id="visit-sheet-title" className="modal-title">
                <IconPin size={18} />
                <span>
                  {editingVisitId
                    ? `訪問予定を編集（${dateLabel}）`
                    : `訪問予定を追加（${dateLabel}）`}
                </span>
              </h2>
              <button
                type="button"
                className="ios-circle-close"
                onClick={closeSheet}
                aria-label="閉じる"
              >
                <IconClose size={17} />
              </button>
            </div>

            <div className="modal-body ios-sheet-body">
              <form
                id="visit-edit-form"
                className="ios-sheet-section"
                onSubmit={handleSubmit}
                noValidate
              >
                <div className="ios-sheet-card">
                  {!editingVisitId && clients.length > 0 && (
                    <div className="form-field">
                      <label htmlFor="visit-client-preset" className="form-label">
                        登録済み利用者から選ぶ（共通マスタ）
                      </label>
                      <select
                        id="visit-client-preset"
                        className="select"
                        value={selectedClientId}
                        onChange={(e) => handleSelectClientPreset(e.target.value)}
                      >
                        <option value="">＋ 新しく利用者を登録する</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.clientLabel}
                            {c.location ? '（ピン済）' : '（ピン未設定）'}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="form-field">
                    <label htmlFor="visit-label-input" className="form-label">
                      利用者ID・記号（共通） <span className="ios-required">*</span>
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
                      番地・手元用メモ（共通・任意）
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
                    <span className="form-label">利用者宅の位置（共通・地図ピン）</span>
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
                        className="btn btn-soft btn-block"
                        onClick={() =>
                          onStartPinPick(
                            clientLabel.trim() || '訪問先',
                            editingVisitId || undefined,
                            selectedClientId || undefined,
                            location,
                            true
                          )
                        }
                      >
                        <IconPin size={16} />
                        <span>
                          {location ? '地図上で位置ピンを変更する' : '地図をタップして位置を設定'}
                        </span>
                      </button>
                      {editingVisitObj && editingVisitObj.location && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: 'var(--primary)' }}
                          onClick={() => {
                            const id = editingVisitObj.id;
                            closeSheet();
                            onSelectVisitOnMap(id);
                          }}
                        >
                          地図で場所を見る
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <span className="ios-section-caption">この日の訪問条件（{dateLabel}）</span>
                <div className="ios-sheet-card">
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
                      <span className="slot-tilde">〜</span>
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
                    <label htmlFor="visit-day-memo" className="form-label">
                      この日だけの連絡メモ（任意）
                    </label>
                    <input
                      id="visit-day-memo"
                      className="input"
                      type="text"
                      placeholder="例：この日は買い物同行あり"
                      value={dayMemo}
                      onChange={(e) => setDayMemo(e.target.value)}
                      maxLength={100}
                    />
                  </div>
                </div>

                <span className="ios-section-caption">担当条件（全日付共通）</span>
                <div className="ios-sheet-card">
                  <div className="specialty-box">
                    <button
                      id="btn-toggle-specialty"
                      type="button"
                      className="specialty-head"
                      aria-expanded={specialtyOpen}
                      onClick={() => setSpecialtyOpen((prev) => !prev)}
                    >
                      <span className="specialty-title">専門条件（性別・資格・2人介助）</span>
                      <span className="specialty-right">
                        <span
                          className={`badge compact-badge ${
                            specialtySummaryParts.length > 0 ? 'badge-info' : 'badge-neutral'
                          }`}
                        >
                          {specialtySummary}
                        </span>
                        {specialtyOpen ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}
                      </span>
                    </button>

                    {specialtyOpen && (
                      <div className="specialty-body">
                        <div className="form-field">
                          <span className="form-label">必要人数</span>
                          <div className="segment-2-grid" role="radiogroup" aria-label="必要人数">
                            {([1, 2] as RequiredStaffCount[]).map((cnt) => (
                              <button
                                key={cnt}
                                id={`visit-staff-${cnt}`}
                                type="button"
                                role="radio"
                                aria-checked={requiredStaff === cnt}
                                className={`chip-btn${requiredStaff === cnt ? ' active' : ''}`}
                                onClick={() => setRequiredStaff(cnt)}
                              >
                                {cnt === 1 ? '1名（通常）' : '2名（2人介助）'}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="form-field">
                          <span className="form-label">希望性別（共通）</span>
                          <div className="segment-3-grid" role="radiogroup" aria-label="希望性別">
                            {(['any', 'female', 'male'] as GenderPreference[]).map((pref) => (
                              <button
                                key={pref}
                                id={`visit-gender-${pref}`}
                                type="button"
                                role="radio"
                                aria-checked={preferredGender === pref}
                                className={`chip-btn${preferredGender === pref ? ' active' : ''}`}
                                onClick={() => setPreferredGender(pref)}
                              >
                                {GENDER_PREF_LABELS[pref]}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="form-field">
                          <span className="form-label">必須資格・スキル（複数選択可）</span>
                          <div className="skill-chip-grid">
                            {skillOptions.map((skill) => {
                              const active = requiredSkills.includes(skill);
                              return (
                                <button
                                  key={skill}
                                  type="button"
                                  aria-pressed={active}
                                  className={`skill-chip${active ? ' active' : ''}`}
                                  onClick={() => toggleRequiredSkill(skill)}
                                >
                                  {active && <IconCheck size={12} />}
                                  <span>{skill}</span>
                                </button>
                              );
                            })}
                          </div>
                          <div className="custom-skill-row">
                            <input
                              id="visit-custom-skill-input"
                              className="input"
                              type="text"
                              placeholder="その他の必須資格・スキルを追加"
                              value={customSkillInput}
                              onChange={(e) => setCustomSkillInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addCustomRequiredSkill();
                                }
                              }}
                              maxLength={30}
                            />
                            <button
                              id="btn-add-visit-skill"
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={addCustomRequiredSkill}
                            >
                              追加
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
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
                      <option value="">指定なし（相性設定に従って自動割当）</option>
                      {helperMasters.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {helperMasters.length > 0 && (
                    <div className="form-field">
                      <span className="form-label">ヘルパーごとの相性設定</span>
                      <span className="form-hint">
                        初期値は「○ 普通」。「× NG」は除外、「△ 回避」は他候補がない場合のみ割当します。
                      </span>
                      <div className="compat-list">
                        {helperMasters.map((h) => {
                          const currentLevel: CompatibilityLevel = compatibility[h.id] ?? 'normal';
                          const isReq = requiredHelperId === h.id;
                          return (
                            <div key={h.id} className="compat-row">
                              <div className="compat-helper">
                                <span className="color-dot" style={{ background: h.color }} />
                                <span className="compat-helper-name">{h.name}</span>
                              </div>
                              <div
                                className="compat-group"
                                role="radiogroup"
                                aria-label={`${h.name}との相性`}
                              >
                                {COMPATIBILITY_ORDER.map((lvl) => {
                                  const meta = COMPATIBILITY_META[lvl];
                                  const active = currentLevel === lvl;
                                  const disabled = lvl === 'ng' && isReq;
                                  return (
                                    <button
                                      key={lvl}
                                      id={`compat-${h.id}-${lvl}`}
                                      type="button"
                                      role="radio"
                                      aria-checked={active}
                                      disabled={disabled}
                                      className={`compat-btn compat-btn-${lvl}${active ? ' active' : ''}`}
                                      title={
                                        disabled
                                          ? '必須ヘルパーに指定中のため×NGにできません'
                                          : meta.label
                                      }
                                      onClick={() => handleSetCompatibility(h.id, lvl)}
                                    >
                                      <span className="compat-symbol">{meta.symbol}</span>
                                      <span className="compat-label">
                                        {lvl === 'avoid' ? '回避' : meta.label}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {error && (
                    <div className="form-error" role="alert">
                      {error}
                    </div>
                  )}
                </div>
              </form>

              {editingVisitObj && (
                <button
                  id="btn-delete-visit"
                  type="button"
                  className="ios-destructive-row"
                  onClick={() => {
                    const target = editingVisitObj;
                    closeSheet();
                    onRequestDeleteVisit(target);
                  }}
                >
                  <IconTrash size={15} />
                  <span>この日の訪問予定を削除</span>
                </button>
              )}
            </div>

            <div className="modal-foot">
              <button type="button" className="btn btn-secondary" onClick={closeSheet}>
                キャンセル
              </button>
              <button
                id="btn-save-visit"
                type="submit"
                form="visit-edit-form"
                className="btn btn-primary"
              >
                <IconCheck size={16} />
                <span>{editingVisitId ? '変更を保存' : '訪問予定を登録'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
