import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveTab,
  AppState,
  ClientMaster,
  DailyHelperShift,
  DailyVisit,
  HelperMaster,
  LatLng,
  PinPickTarget,
  TravelSettings,
  Visit,
} from './types/domain';
import { formatJapaneseDate, getTodayDateKey } from './lib/date';
import {
  copyDayPlan,
  getOrCreateDayPlan,
  resolveDayHelpers,
  resolveDayVisits,
} from './lib/schedule';
import {
  clearAllAppData,
  createEmptyState,
  loadAppState,
  saveAppState,
} from './lib/storage';
import { computeRoutePlan } from './lib/router';
import { createDummyV2Data } from './lib/dummyData';
import { Header } from './components/Header';
import { WeekBar } from './components/WeekBar';
import { MapPanel } from './components/MapPanel';
import { HelperTab } from './components/HelperTab';
import { VisitTab, type VisitFormSavePayload } from './components/VisitTab';
import { ResultTab } from './components/ResultTab';
import {
  BulkImportModal,
  type ApprovedBulkVisitItem,
} from './components/BulkImportModal';
import { CopyDayModal } from './components/CopyDayModal';
import { SettingsModal } from './components/SettingsModal';
import { ConfirmDialog, WipeAllDataDialog } from './components/ConfirmDialog';
import {
  IconClose,
  IconLock,
  IconPin,
  IconRoute,
  IconUsers,
} from './components/Icons';

type ConfirmRequest =
  | { kind: 'delete-helper'; helper: HelperMaster; refCount: number }
  | { kind: 'delete-visit'; visit: Visit }
  | { kind: 'overwrite-route' }
  | { kind: 'load-dummy' }
  | null;

interface PinPickContext {
  target: Exclude<PinPickTarget, null>;
  initialLocation: LatLng | null;
  fromForm: boolean;
}

interface ToastState {
  id: number;
  message: string;
  tone: 'default' | 'safe' | 'warn' | 'danger';
}

export function App() {
  const todayDate = useMemo(() => getTodayDateKey(), []);
  const initialLoadRef = useRef<ReturnType<typeof loadAppState> | null>(null);
  if (initialLoadRef.current === null) {
    initialLoadRef.current = loadAppState();
  }

  const [appState, setAppState] = useState<AppState>(() => initialLoadRef.current!.state);
  const [storageBanner, setStorageBanner] = useState<{
    message: string;
    tone: 'warn' | 'info';
  } | null>(() => {
    const init = initialLoadRef.current!;
    if (init.storageError) {
      return { message: init.storageError, tone: 'warn' };
    }
    if (init.recoveredFromCorrupt) {
      return {
        message: '保存データの一部が破損していたため、安全な初期状態で起動しました。',
        tone: 'warn',
      };
    }
    if (init.migratedFromV1) {
      return {
        message: `以前の1日分データを「今日（${formatJapaneseDate(
          init.state.selectedDate
        )}）」の予定として自動移行しました。ヘルパーと利用者の基本情報は全日付で共通利用できます。`,
        tone: 'info',
      };
    }
    return null;
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('helpers');
  const [selectedVisitId, setSelectedVisitId] = useState<string | null>(null);
  const [selectedHelperFilter, setSelectedHelperFilter] = useState<string | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);

  const [pinPickCtx, setPinPickCtx] = useState<PinPickContext | null>(null);
  const [helperPickedLoc, setHelperPickedLoc] = useState<{ token: number; location: LatLng } | null>(null);
  const [visitPickedLoc, setVisitPickedLoc] = useState<{ token: number; location: LatLng } | null>(null);
  const [editVisitRequest, setEditVisitRequest] = useState<{ visitId: string; token: number } | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [copyDayOpen, setCopyDayOpen] = useState(false);
  const [privacyInfoOpen, setPrivacyInfoOpen] = useState(false);
  const [wipeDialogOpen, setWipeDialogOpen] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const skipNextSaveRef = useRef(false);

  const activeDayPlan = useMemo(
    () => getOrCreateDayPlan(appState.days, appState.selectedDate),
    [appState.days, appState.selectedDate]
  );

  const dayHelpers = useMemo(
    () => resolveDayHelpers(appState.helpers, activeDayPlan),
    [appState.helpers, activeDayPlan]
  );

  const dayVisits = useMemo(
    () => resolveDayVisits(appState.clients, activeDayPlan),
    [appState.clients, activeDayPlan]
  );

  const routeResult = activeDayPlan.routeResult;

  const totalScheduledVisitsAllDays = useMemo(
    () => Object.values(appState.days).reduce((sum, d) => sum + d.visits.length, 0),
    [appState.days]
  );

  const showToast = useCallback(
    (message: string, tone: ToastState['tone'] = 'default') => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), message, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 3800);
    },
    []
  );

  // Persist changes strictly to browser localStorage
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    const err = saveAppState(appState);
    if (err) {
      setStorageBanner({ message: err, tone: 'warn' });
    }
  }, [appState]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Date navigation
  const handleSelectDate = useCallback((dateKey: string) => {
    setAppState((prev) =>
      prev.selectedDate === dateKey ? prev : { ...prev, selectedDate: dateKey }
    );
    setSelectedVisitId(null);
    setSelectedHelperFilter(null);
    setFitTrigger((n) => n + 1);
  }, []);

  // Helper master CRUD & daily shift override
  const handleSaveHelper = useCallback(
    (helper: HelperMaster) => {
      setAppState((prev) => {
        const exists = prev.helpers.some((h) => h.id === helper.id);
        const helpers = exists
          ? prev.helpers.map((h) => (h.id === helper.id ? helper : h))
          : [...prev.helpers, helper];
        return { ...prev, helpers };
      });
      setFitTrigger((n) => n + 1);
      showToast(`「${helper.name}」の共通情報を端末内に保存しました`, 'safe');
    },
    [showToast]
  );

  const handleUpdateDailyShift = useCallback((helperId: string, shift: DailyHelperShift) => {
    setAppState((prev) => {
      const date = prev.selectedDate;
      const day = getOrCreateDayPlan(prev.days, date);
      return {
        ...prev,
        days: {
          ...prev.days,
          [date]: {
            ...day,
            helperShifts: {
              ...day.helperShifts,
              [helperId]: shift,
            },
          },
        },
      };
    });
  }, []);

  const handleRequestDeleteHelper = useCallback(
    (helper: HelperMaster) => {
      const refCount = appState.clients.filter(
        (c) =>
          c.requiredHelperId === helper.id ||
          (c.compatibility[helper.id] && c.compatibility[helper.id] !== 'normal')
      ).length;
      setConfirmRequest({ kind: 'delete-helper', helper, refCount });
    },
    [appState.clients]
  );

  // Visit & Client master CRUD
  const handleSaveVisit = useCallback(
    ({ dailyVisit, client }: VisitFormSavePayload) => {
      setAppState((prev) => {
        const clientExists = prev.clients.some((c) => c.id === client.id);
        const clients = clientExists
          ? prev.clients.map((c) => (c.id === client.id ? client : c))
          : [...prev.clients, client];

        const date = prev.selectedDate;
        const day = getOrCreateDayPlan(prev.days, date);
        const visitExists = day.visits.some((v) => v.id === dailyVisit.id);
        const visits = visitExists
          ? day.visits.map((v) => (v.id === dailyVisit.id ? dailyVisit : v))
          : [...day.visits, dailyVisit];

        return {
          ...prev,
          clients,
          days: {
            ...prev.days,
            [date]: {
              ...day,
              visits,
            },
          },
        };
      });
      setFitTrigger((n) => n + 1);
      showToast(`「${client.clientLabel}」の予定と相性設定を保存しました`, 'safe');
    },
    [showToast]
  );

  const handleRequestDeleteVisit = useCallback((visit: Visit) => {
    setConfirmRequest({ kind: 'delete-visit', visit });
  }, []);

  const handleApproveBulkImport = useCallback(
    (items: ApprovedBulkVisitItem[]) => {
      let reusedCount = 0;
      let newMissingPinCount = 0;

      setAppState((prev) => {
        const clients = [...prev.clients];
        const byLabel = new Map<string, ClientMaster>(
          clients.map((c) => [c.clientLabel.trim(), c])
        );

        const date = prev.selectedDate;
        const day = getOrCreateDayPlan(prev.days, date);
        const addedVisits: DailyVisit[] = [];
        const stamp = Date.now();

        items.forEach((item, idx) => {
          const label = item.clientLabel.trim();
          let client = byLabel.get(label);
          let dayMemo: string | undefined;

          if (client) {
            reusedCount += 1;
            dayMemo = item.memo || undefined;
            if (!client.location) newMissingPinCount += 1;
          } else {
            client = {
              id: `client_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              clientLabel: label,
              memo: item.memo,
              location: null,
              requiredHelperId: null,
              compatibility: {},
            };
            clients.push(client);
            byLabel.set(label, client);
            newMissingPinCount += 1;
          }

          addedVisits.push({
            id: `visit_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            clientId: client.id,
            windowStart: item.windowStart,
            windowEnd: item.windowEnd,
            durationMin: item.durationMin,
            dayMemo,
          });
        });

        return {
          ...prev,
          clients,
          days: {
            ...prev.days,
            [date]: {
              ...day,
              visits: [...day.visits, ...addedVisits],
            },
          },
        };
      });

      setActiveTab('visits');
      if (newMissingPinCount > 0) {
        showToast(
          `${items.length}件取り込みました（登録済引継 ${reusedCount}件・ピン未設定 ${newMissingPinCount}件）`,
          'safe'
        );
      } else {
        showToast(`${items.length}件取り込みました（すべて登録済ピン・相性を引継ぎ）`, 'safe');
      }
    },
    [showToast]
  );

  // Copy another day
  const handleConfirmCopyDay = useCallback(
    (sourceDate: string, includeShifts: boolean) => {
      setAppState((prev) => copyDayPlan(prev, sourceDate, prev.selectedDate, includeShifts));
      setSelectedVisitId(null);
      setSelectedHelperFilter(null);
      setFitTrigger((n) => n + 1);
      showToast(
        `${formatJapaneseDate(sourceDate)} の予定を ${formatJapaneseDate(
          appState.selectedDate
        )} にコピーしました`,
        'safe'
      );
    },
    [appState.selectedDate, showToast]
  );

  // Settings
  const handleSaveSettings = useCallback(
    (nextSettings: TravelSettings) => {
      setAppState((prev) => ({ ...prev, settings: nextSettings }));
      showToast('移動時間計算の設定を保存しました', 'safe');
    },
    [showToast]
  );

  // Pin picking flow
  const handleStartHelperPinPick = useCallback(
    (
      label: string,
      helperId: string | undefined,
      currentLoc: LatLng | null,
      fromForm: boolean
    ) => {
      setPinPickCtx({
        target: { kind: 'helper-base', helperId, label },
        initialLocation: currentLoc,
        fromForm,
      });
    },
    []
  );

  const handleStartVisitPinPick = useCallback(
    (
      label: string,
      visitId: string | undefined,
      clientId: string | undefined,
      currentLoc: LatLng | null,
      fromForm: boolean
    ) => {
      setPinPickCtx({
        target: { kind: 'visit-location', visitId, clientId, label },
        initialLocation: currentLoc,
        fromForm,
      });
    },
    []
  );

  const handleConfirmPin = useCallback(
    (location: LatLng) => {
      if (!pinPickCtx) return;
      const { target, fromForm } = pinPickCtx;
      if (target.kind === 'helper-base') {
        if (fromForm) {
          setHelperPickedLoc({ token: Date.now(), location });
        } else if (target.helperId) {
          setAppState((prev) => ({
            ...prev,
            helpers: prev.helpers.map((h) =>
              h.id === target.helperId ? { ...h, baseLocation: location } : h
            ),
          }));
          showToast(`「${target.label}」の位置を設定しました`, 'safe');
        }
      } else if (target.kind === 'visit-location') {
        if (fromForm) {
          setVisitPickedLoc({ token: Date.now(), location });
        } else {
          setAppState((prev) => {
            const targetClientId =
              target.clientId ||
              prev.days[prev.selectedDate]?.visits.find((v) => v.id === target.visitId)?.clientId;
            if (!targetClientId) return prev;
            return {
              ...prev,
              clients: prev.clients.map((c) =>
                c.id === targetClientId ? { ...c, location } : c
              ),
            };
          });
          showToast(`「${target.label}」の位置ピンを設定しました（全日付共通）`, 'safe');
        }
      }
      setPinPickCtx(null);
    },
    [pinPickCtx, showToast]
  );

  // Route calculation for selectedDate
  const executeRouteCalculation = useCallback(() => {
    try {
      if (appState.helpers.length === 0) {
        showToast('先に「ヘルパー」を1名以上登録してください', 'warn');
        setActiveTab('helpers');
        return;
      }
      if (dayVisits.length === 0) {
        showToast(
          `${formatJapaneseDate(appState.selectedDate)} の訪問先を1件以上登録してください`,
          'warn'
        );
        setActiveTab('visits');
        return;
      }

      const result = computeRoutePlan(dayHelpers, dayVisits, appState.settings);
      setAppState((prev) => {
        const date = prev.selectedDate;
        const day = getOrCreateDayPlan(prev.days, date);
        return {
          ...prev,
          days: {
            ...prev.days,
            [date]: {
              ...day,
              routeResult: result,
            },
          },
        };
      });
      setSelectedHelperFilter(null);
      setActiveTab('results');
      setFitTrigger((n) => n + 1);

      if (result.unassigned.length > 0) {
        showToast(
          `ルート案を作成しました（未割当 ${result.unassigned.length}件あり・理由を確認してください）`,
          'warn'
        );
      } else if ((result.avoidAssignedCount ?? 0) > 0) {
        showToast(
          `全${result.assignedCount}件割当（△回避希望での割当 ${result.avoidAssignedCount}件あり）`,
          'warn'
        );
      } else {
        showToast(`全${result.assignedCount}件のルート案を作成しました`, 'safe');
      }
    } catch {
      showToast(
        'ルート計算中にエラーが発生しました。入力内容（時間や所要時間）をご確認のうえ再実行してください。',
        'danger'
      );
    }
  }, [appState.helpers.length, appState.selectedDate, appState.settings, dayHelpers, dayVisits, showToast]);

  const handleClickGenerateRoute = useCallback(() => {
    if (routeResult) {
      setConfirmRequest({ kind: 'overwrite-route' });
    } else {
      executeRouteCalculation();
    }
  }, [routeResult, executeRouteCalculation]);

  // Execute confirmed dialog actions
  const handleConfirmAction = useCallback(() => {
    if (!confirmRequest) return;
    if (confirmRequest.kind === 'delete-helper') {
      const targetId = confirmRequest.helper.id;
      setAppState((prev) => {
        const nextDays: AppState['days'] = {};
        for (const [dateKey, day] of Object.entries(prev.days)) {
          const nextShifts = { ...day.helperShifts };
          delete nextShifts[targetId];
          nextDays[dateKey] = {
            ...day,
            helperShifts: nextShifts,
            routeResult: day.routeResult
              ? {
                  ...day.routeResult,
                  routes: day.routeResult.routes.filter((r) => r.helperId !== targetId),
                }
              : null,
          };
        }
        const nextClients = prev.clients.map((c) => {
          const nextCompat = { ...c.compatibility };
          delete nextCompat[targetId];
          return {
            ...c,
            requiredHelperId: c.requiredHelperId === targetId ? null : c.requiredHelperId,
            compatibility: nextCompat,
          };
        });
        return {
          ...prev,
          helpers: prev.helpers.filter((h) => h.id !== targetId),
          clients: nextClients,
          days: nextDays,
        };
      });
      if (selectedHelperFilter === targetId) setSelectedHelperFilter(null);
      showToast(`「${confirmRequest.helper.name}」を削除しました`);
    } else if (confirmRequest.kind === 'delete-visit') {
      const targetId = confirmRequest.visit.id;
      setAppState((prev) => {
        const date = prev.selectedDate;
        const day = getOrCreateDayPlan(prev.days, date);
        return {
          ...prev,
          days: {
            ...prev.days,
            [date]: {
              ...day,
              visits: day.visits.filter((v) => v.id !== targetId),
              routeResult: null,
            },
          },
        };
      });
      if (selectedVisitId === targetId) setSelectedVisitId(null);
      showToast(`この日の「${confirmRequest.visit.clientLabel}」を削除しました`);
    } else if (confirmRequest.kind === 'overwrite-route') {
      setConfirmRequest(null);
      executeRouteCalculation();
      return;
    } else if (confirmRequest.kind === 'load-dummy') {
      const dummy = createDummyV2Data(appState.selectedDate);
      setAppState((prev) => ({
        ...prev,
        helpers: dummy.helpers,
        clients: dummy.clients,
        days: {
          [prev.selectedDate]: dummy.dayPlan,
        },
      }));
      setSelectedHelperFilter(null);
      setSelectedVisitId(null);
      setActiveTab('visits');
      setFitTrigger((n) => n + 1);
      showToast(
        `${formatJapaneseDate(
          appState.selectedDate
        )} に架空ダミーデータ（ヘルパー2名・利用者5件・4段階相性あり）を読み込みました`,
        'safe'
      );
    }
    setConfirmRequest(null);
  }, [
    appState.selectedDate,
    confirmRequest,
    executeRouteCalculation,
    selectedHelperFilter,
    selectedVisitId,
    showToast,
  ]);

  // Complete 2-step wipe
  const handleConfirmWipeAll = useCallback(() => {
    clearAllAppData();
    skipNextSaveRef.current = true;
    setAppState(createEmptyState(todayDate));
    setSelectedHelperFilter(null);
    setSelectedVisitId(null);
    setPinPickCtx(null);
    setStorageBanner(null);
    setWipeDialogOpen(false);
    setActiveTab('helpers');
    setFitTrigger((n) => n + 1);
    showToast('このブラウザ内の全データを完全に消去しました', 'safe');
  }, [showToast, todayDate]);

  const handleEditVisitFromResult = useCallback((visitId: string) => {
    setActiveTab('visits');
    setEditVisitRequest({ visitId, token: Date.now() });
  }, []);

  const consumeHelperPickedLoc = useCallback(() => setHelperPickedLoc(null), []);
  const consumeVisitPickedLoc = useCallback(() => setVisitPickedLoc(null), []);
  const consumeEditVisitRequest = useCallback(() => setEditVisitRequest(null), []);

  const missingPinsCount = dayVisits.filter((v) => !v.location).length;
  const unassignedCount = routeResult?.unassigned.length ?? 0;

  return (
    <div className="app-shell">
      <Header
        onOpenPrivacyInfo={() => setPrivacyInfoOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
        onRequestWipeAll={() => setWipeDialogOpen(true)}
      />

      <WeekBar
        selectedDate={appState.selectedDate}
        todayDate={todayDate}
        days={appState.days}
        onSelectDate={handleSelectDate}
      />

      {storageBanner && (
        <div
          className={`notice-banner ${
            storageBanner.tone === 'info' ? 'notice-banner-info' : 'notice-banner-warn'
          }`}
          role="alert"
        >
          <span>{storageBanner.message}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStorageBanner(null)}
            aria-label="通知を閉じる"
          >
            <IconClose size={16} />
          </button>
        </div>
      )}

      <main className="workspace">
        <div className="map-region">
          <MapPanel
            helpers={dayHelpers}
            visits={dayVisits}
            routeResult={routeResult}
            activeTab={activeTab}
            selectedVisitId={selectedVisitId}
            selectedHelperFilter={selectedHelperFilter}
            onSelectHelperFilter={setSelectedHelperFilter}
            onSelectVisit={setSelectedVisitId}
            pinPickTarget={pinPickCtx?.target ?? null}
            initialPickLocation={pinPickCtx?.initialLocation ?? null}
            onConfirmPin={handleConfirmPin}
            onCancelPin={() => setPinPickCtx(null)}
            fitTrigger={fitTrigger}
          />
        </div>

        <section className="panel-region" aria-label="入力とルート結果">
          <div className="tab-bar" role="tablist" aria-label="画面切り替え">
            <button
              id="tab-helpers"
              type="button"
              role="tab"
              aria-selected={activeTab === 'helpers'}
              className={`tab-btn${activeTab === 'helpers' ? ' active' : ''}`}
              onClick={() => setActiveTab('helpers')}
            >
              <IconUsers size={16} />
              <span>ヘルパー</span>
              <span className="tab-count tabular">{dayHelpers.filter((h) => h.working !== false).length}</span>
            </button>

            <button
              id="tab-visits"
              type="button"
              role="tab"
              aria-selected={activeTab === 'visits'}
              className={`tab-btn${activeTab === 'visits' ? ' active' : ''}`}
              onClick={() => setActiveTab('visits')}
            >
              <IconPin size={16} />
              <span>訪問先</span>
              <span
                className={`tab-count tabular${missingPinsCount > 0 ? ' tab-count-warn' : ''}`}
                title={missingPinsCount > 0 ? `位置未設定 ${missingPinsCount}件` : undefined}
              >
                {dayVisits.length}
              </span>
            </button>

            <button
              id="tab-results"
              type="button"
              role="tab"
              aria-selected={activeTab === 'results'}
              className={`tab-btn${activeTab === 'results' ? ' active' : ''}`}
              onClick={() => setActiveTab('results')}
            >
              <IconRoute size={16} />
              <span>ルート結果</span>
              {routeResult && (
                <span
                  className={`tab-count tabular${
                    unassignedCount > 0 || (routeResult.avoidAssignedCount ?? 0) > 0
                      ? ' tab-count-warn'
                      : ''
                  }`}
                >
                  {unassignedCount > 0
                    ? `未${unassignedCount}`
                    : (routeResult.avoidAssignedCount ?? 0) > 0
                    ? `△${routeResult.avoidAssignedCount}`
                    : 'OK'}
                </span>
              )}
            </button>
          </div>

          <div className="panel-scroll">
            {activeTab === 'helpers' && (
              <HelperTab
                selectedDate={appState.selectedDate}
                helperMasters={appState.helpers}
                dayHelpers={dayHelpers}
                pendingPickedLoc={helperPickedLoc}
                onConsumePickedLoc={consumeHelperPickedLoc}
                onSaveHelper={handleSaveHelper}
                onUpdateDailyShift={handleUpdateDailyShift}
                onRequestDeleteHelper={handleRequestDeleteHelper}
                onStartPinPick={handleStartHelperPinPick}
                onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
              />
            )}

            {activeTab === 'visits' && (
              <VisitTab
                selectedDate={appState.selectedDate}
                helperMasters={appState.helpers}
                clients={appState.clients}
                dayVisits={dayVisits}
                editVisitRequest={editVisitRequest}
                onConsumeEditVisitRequest={consumeEditVisitRequest}
                pendingPickedLoc={visitPickedLoc}
                onConsumePickedLoc={consumeVisitPickedLoc}
                onSaveVisit={handleSaveVisit}
                onRequestDeleteVisit={handleRequestDeleteVisit}
                onStartPinPick={handleStartVisitPinPick}
                onOpenBulkImport={() => setBulkImportOpen(true)}
                onOpenCopyDay={() => setCopyDayOpen(true)}
                onSelectVisitOnMap={setSelectedVisitId}
              />
            )}

            {activeTab === 'results' && (
              <ResultTab
                selectedDate={appState.selectedDate}
                helpers={dayHelpers}
                visits={dayVisits}
                routeResult={routeResult}
                selectedHelperFilter={selectedHelperFilter}
                selectedVisitId={selectedVisitId}
                onSelectHelperFilter={setSelectedHelperFilter}
                onSelectVisit={setSelectedVisitId}
                onEditVisit={handleEditVisitFromResult}
                onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
              />
            )}
          </div>

          <div className="panel-cta-bar">
            <button
              id="btn-generate-route"
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleClickGenerateRoute}
            >
              <IconRoute size={18} />
              <span>
                {routeResult
                  ? `${formatJapaneseDate(appState.selectedDate)} のルートを再作成`
                  : `${formatJapaneseDate(appState.selectedDate)} のルートを作成`}
              </span>
            </button>
          </div>
        </section>
      </main>

      {/* Modals */}
      <BulkImportModal
        open={bulkImportOpen}
        targetDateLabel={formatJapaneseDate(appState.selectedDate)}
        existingClients={appState.clients}
        onApproveImport={handleApproveBulkImport}
        onClose={() => setBulkImportOpen(false)}
      />

      <CopyDayModal
        open={copyDayOpen}
        selectedDate={appState.selectedDate}
        days={appState.days}
        onConfirmCopy={handleConfirmCopyDay}
        onClose={() => setCopyDayOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={appState.settings}
        onSaveSettings={handleSaveSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <WipeAllDataDialog
        open={wipeDialogOpen}
        helperCount={appState.helpers.length}
        visitCount={totalScheduledVisitsAllDays}
        onConfirmWipe={handleConfirmWipeAll}
        onCancel={() => setWipeDialogOpen(false)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'delete-helper'}
        title="ヘルパーを削除しますか？"
        description={
          confirmRequest?.kind === 'delete-helper'
            ? `「${confirmRequest.helper.name}」を全日付の共通一覧から削除します。`
            : ''
        }
        detailList={
          confirmRequest?.kind === 'delete-helper' && confirmRequest.refCount > 0
            ? [
                `利用者マスタ ${confirmRequest.refCount}件 の必須・相性設定からこのヘルパーが自動的に解除されます。`,
              ]
            : undefined
        }
        confirmLabel="削除する"
        tone="danger"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'delete-visit'}
        title="この日の訪問予定を削除しますか？"
        description={
          confirmRequest?.kind === 'delete-visit'
            ? `${formatJapaneseDate(appState.selectedDate)} の「${confirmRequest.visit.clientLabel}」の訪問予定を削除します。`
            : ''
        }
        detailList={['利用者の基本情報（地図ピン・メモ・相性設定）は共通マスタに残り、他の日で引き続き使えます。']}
        confirmLabel="この日から削除する"
        tone="danger"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'overwrite-route'}
        title="ルート案を上書きしますか？"
        description={`${formatJapaneseDate(
          appState.selectedDate
        )} にすでに作成されているルート案を破棄し、現在の稼働シフト・訪問予定・相性設定から新しくルート案を作成します。`}
        confirmLabel="上書きして再作成"
        tone="warn"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'load-dummy'}
        title="ダミーデータを読み込みますか？"
        description={`動作確認用の架空データ（ヘルパー2名・利用者5件・4段階相性サンプル）を ${formatJapaneseDate(
          appState.selectedDate
        )} に読み込みます。`}
        detailList={
          appState.helpers.length > 0 ||
          appState.clients.length > 0 ||
          totalScheduledVisitsAllDays > 0
            ? [
                `現在登録中の全データ（ヘルパー${appState.helpers.length}名・利用者${appState.clients.length}件・延べ訪問予定${totalScheduledVisitsAllDays}件）は置き換えられます。`,
                '実データと混ざることを防ぐため、上書き前に必ずご確認ください。',
              ]
            : ['架空の拠点・訪問先のため、実在の個人情報は含まれていません。']
        }
        confirmLabel="ダミーデータを読み込む"
        tone="warn"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      {privacyInfoOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="privacy-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPrivacyInfoOpen(false);
          }}
        >
          <div className="modal-panel">
            <div className="modal-head">
              <h2 id="privacy-modal-title" className="modal-title" style={{ color: 'var(--safe-fg)' }}>
                <IconLock size={18} />
                <span>データ保護と安全設計について</span>
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPrivacyInfoOpen(false)}
                aria-label="閉じる"
              >
                <IconClose size={18} />
              </button>
            </div>
            <div className="modal-body">
              <ul
                className="unassigned-reasons"
                style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}
              >
                <li>
                  <strong>端末内保存のみ：</strong>ヘルパー情報・利用者記号・メモ・相性設定・地図ピン座標・日付別シフト・計算結果はすべてお使いのブラウザ内のみに保存されます。
                </li>
                <li>
                  <strong>外部送信なし：</strong>サーバーや外部AIへのデータ送信、住所の自動検索通信、アクセス解析は一切行いません（セキュリティ設定により通信自体を遮断しています）。
                </li>
                <li>
                  <strong>背景地図の取得のみ：</strong>OpenStreetMapから背景の地図画像のみを読み込みます。入力した利用者記号・メモ・座標などの個人情報は一切送信されません（地図提供元の規約に従い、通信元のドメイン情報のみ標準設定で通知します）。
                </li>
                <li>
                  <strong>共用端末対策：</strong>作業終了時は右上の「全データ消去」から2段階確認で保存データを完全に消去できます。
                </li>
              </ul>
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPrivacyInfoOpen(false)}
              >
                わかりました
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast-container" role="status" aria-live="polite">
          <div
            className={`toast${
              toast.tone === 'safe'
                ? ' toast-safe'
                : toast.tone === 'warn'
                ? ' toast-warn'
                : toast.tone === 'danger'
                ? ' toast-danger'
                : ''
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ color: '#fff', minHeight: '28px', padding: '2px 6px' }}
              onClick={() => setToast(null)}
              aria-label="閉じる"
            >
              <IconClose size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
