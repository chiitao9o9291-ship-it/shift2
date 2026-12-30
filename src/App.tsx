import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveTab,
  AppState,
  BaseLocationMaster,
  ClientMaster,
  DailyHelperShift,
  DailyVisit,
  HelperMaster,
  LatLng,
  PinPickTarget,
  RoutePlanResult,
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
import {
  assignUnassignedVisit,
  moveStopToHelper,
  unassignStop,
} from './lib/manualRoute';
import { createDummyV3Data } from './lib/dummyData';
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
import { MenuModal } from './components/MenuModal';
import { BaseListModal } from './components/BaseListModal';
import { BackupModal } from './components/BackupModal';
import { AbsenceReassignModal } from './components/AbsenceReassignModal';
import type { AbsenceReassignmentPlan } from './lib/reassignment';
import { ConfirmDialog, WipeAllDataDialog } from './components/ConfirmDialog';
import {
  IconClose,
  IconLock,
  IconMap,
  IconPin,
  IconRoute,
  IconUsers,
} from './components/Icons';

type ConfirmRequest =
  | { kind: 'delete-helper'; helper: HelperMaster; refCount: number }
  | { kind: 'delete-visit'; visit: Visit }
  | { kind: 'delete-base'; base: BaseLocationMaster; refCount: number }
  | { kind: 'overwrite-route' }
  | { kind: 'load-dummy' }
  | null;

interface UndoSnapshot {
  routeResult: RoutePlanResult;
  helperShifts: Record<string, DailyHelperShift>;
}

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

function cloneHelperShifts(
  shifts: Record<string, DailyHelperShift>
): Record<string, DailyHelperShift> {
  return Object.fromEntries(
    Object.entries(shifts).map(([hId, shift]) => [
      hId,
      {
        ...shift,
        timeSlots: Array.isArray(shift.timeSlots)
          ? shift.timeSlots.map((s) => ({ ...s }))
          : [{ start: shift.availableStart, end: shift.availableEnd }],
      },
    ])
  );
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
  const [weekExpanded, setWeekExpanded] = useState(true);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [selectedVisitId, setSelectedVisitId] = useState<string | null>(null);
  const [selectedHelperFilter, setSelectedHelperFilter] = useState<string | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);

  const [pinPickCtx, setPinPickCtx] = useState<PinPickContext | null>(null);
  const [helperPickedLoc, setHelperPickedLoc] = useState<{ token: number; location: LatLng } | null>(null);
  const [visitPickedLoc, setVisitPickedLoc] = useState<{ token: number; location: LatLng } | null>(null);
  const [basePickedLoc, setBasePickedLoc] = useState<{ token: number; location: LatLng } | null>(null);
  const [editVisitRequest, setEditVisitRequest] = useState<{ visitId: string; token: number } | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [baseListOpen, setBaseListOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [copyDayOpen, setCopyDayOpen] = useState(false);
  const [absenceModalHelperId, setAbsenceModalHelperId] = useState<string | null>(null);
  const [privacyInfoOpen, setPrivacyInfoOpen] = useState(false);
  const [wipeDialogOpen, setWipeDialogOpen] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest>(null);
  const [undoStackByDate, setUndoStackByDate] = useState<Record<string, UndoSnapshot[]>>({});
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const skipNextSaveRef = useRef(false);

  // Watch desktop 2-column breakpoint and leave mobile-only 'map' tab when widening
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    setIsDesktop(mq.matches);
    const onResize = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (e.matches) {
        setActiveTab((prev) => (prev === 'map' ? 'helpers' : prev));
      }
    };
    mq.addEventListener('change', onResize);
    return () => mq.removeEventListener('change', onResize);
  }, []);

  const activeDayPlan = useMemo(
    () => getOrCreateDayPlan(appState.days, appState.selectedDate),
    [appState.days, appState.selectedDate]
  );

  const dayHelpers = useMemo(
    () => resolveDayHelpers(appState.helpers, activeDayPlan, appState.bases),
    [appState.helpers, activeDayPlan, appState.bases]
  );

  const dayVisits = useMemo(
    () => resolveDayVisits(appState.clients, activeDayPlan),
    [appState.clients, activeDayPlan]
  );

  const allKnownSkills = useMemo(() => {
    const set = new Set<string>();
    for (const h of appState.helpers) {
      if (Array.isArray(h.skills)) h.skills.forEach((s) => s.trim() && set.add(s.trim()));
    }
    for (const c of appState.clients) {
      if (Array.isArray(c.requiredSkills)) {
        c.requiredSkills.forEach((s) => s.trim() && set.add(s.trim()));
      }
    }
    return Array.from(set);
  }, [appState.helpers, appState.clients]);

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
      }, 3600);
    },
    []
  );

  // Persist strictly to localStorage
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

  // Reusable base presets CRUD
  const handleSaveBase = useCallback(
    (base: BaseLocationMaster) => {
      setAppState((prev) => {
        const exists = prev.bases.some((b) => b.id === base.id);
        const bases = exists
          ? prev.bases.map((b) => (b.id === base.id ? base : b))
          : [...prev.bases, base];
        const helpers = prev.helpers.map((h) =>
          h.basePresetId === base.id
            ? { ...h, baseLocation: base.location, baseLabel: base.name }
            : h
        );
        return { ...prev, bases, helpers };
      });
      setFitTrigger((n) => n + 1);
      showToast(`拠点「${base.name}」を保存しました`, 'safe');
    },
    [showToast]
  );

  const handleRequestDeleteBase = useCallback(
    (base: BaseLocationMaster) => {
      const refCount = appState.helpers.filter((h) => h.basePresetId === base.id).length;
      setConfirmRequest({ kind: 'delete-base', base, refCount });
    },
    [appState.helpers]
  );

  // Helper master CRUD & multi-slot daily shift override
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
      showToast(`「${helper.name}」の共通情報を保存しました`, 'safe');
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
      showToast(`「${client.clientLabel}」を保存しました`, 'safe');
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
      const targetDate = appState.selectedDate;
      setAppState((prev) => copyDayPlan(prev, sourceDate, prev.selectedDate, includeShifts));
      setUndoStackByDate((prev) => {
        if (!prev[targetDate]) return prev;
        const next = { ...prev };
        delete next[targetDate];
        return next;
      });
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

  // Backup restore
  const handleRestoreBackup = useCallback(
    (restored: AppState) => {
      setAppState(restored);
      setUndoStackByDate({});
      setSelectedHelperFilter(null);
      setSelectedVisitId(null);
      setActiveTab('helpers');
      setFitTrigger((n) => n + 1);
      showToast('暗号化バックアップからデータを復元しました', 'safe');
    },
    [showToast]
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

  const handleStartBasePresetPinPick = useCallback(
    (label: string, baseId: string | undefined, currentLoc: LatLng | null) => {
      setPinPickCtx({
        target: { kind: 'base-preset', baseId, label },
        initialLocation: currentLoc,
        fromForm: true,
      });
    },
    []
  );

  const handleConfirmPin = useCallback(
    (location: LatLng) => {
      if (!pinPickCtx) return;
      const { target, fromForm } = pinPickCtx;
      if (target.kind === 'base-preset') {
        setBasePickedLoc({ token: Date.now(), location });
      } else if (target.kind === 'helper-base') {
        if (fromForm) {
          setHelperPickedLoc({ token: Date.now(), location });
        } else if (target.helperId) {
          setAppState((prev) => ({
            ...prev,
            helpers: prev.helpers.map((h) =>
              h.id === target.helperId
                ? { ...h, basePresetId: null, baseLocation: location }
                : h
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
      const calcDate = appState.selectedDate;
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
      setUndoStackByDate((prev) => {
        if (!prev[calcDate]) return prev;
        const next = { ...prev };
        delete next[calcDate];
        return next;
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
  }, [
    appState.helpers.length,
    appState.selectedDate,
    appState.settings,
    dayHelpers,
    dayVisits,
    showToast,
  ]);

  const handleClickGenerateRoute = useCallback(() => {
    if (routeResult) {
      setConfirmRequest({ kind: 'overwrite-route' });
    } else {
      executeRouteCalculation();
    }
  }, [routeResult, executeRouteCalculation]);

  // Manual route fine-tuning & absence reassignment with atomic Undo history (route + shifts)
  const applyManualRouteUpdate = useCallback(
    (
      nextResult: RoutePlanResult,
      successToast: string,
      nextHelperShifts?: Record<string, DailyHelperShift>
    ) => {
      if (!routeResult) return;
      const date = appState.selectedDate;
      const snapshot: UndoSnapshot = {
        routeResult,
        helperShifts: cloneHelperShifts(activeDayPlan.helperShifts),
      };
      setUndoStackByDate((prev) => ({
        ...prev,
        [date]: [...(prev[date] ?? []), snapshot].slice(-20),
      }));
      setAppState((prev) => {
        const day = getOrCreateDayPlan(prev.days, date);
        return {
          ...prev,
          days: {
            ...prev.days,
            [date]: {
              ...day,
              helperShifts: nextHelperShifts ?? day.helperShifts,
              routeResult: nextResult,
            },
          },
        };
      });
      setFitTrigger((n) => n + 1);
      const errCount = nextResult.errorStopCount ?? 0;
      const warnCount = nextResult.warningStopCount ?? 0;
      if (errCount > 0) {
        showToast(`${successToast}（警告 ${errCount}件あり・確認してください）`, 'warn');
      } else if (warnCount > 0) {
        showToast(`${successToast}（注意 ${warnCount}件あり）`, 'warn');
      } else {
        showToast(successToast, 'safe');
      }
    },
    [activeDayPlan.helperShifts, appState.selectedDate, routeResult, showToast]
  );

  const handleManualMoveStop = useCallback(
    (
      visitId: string,
      targetHelperId: string,
      targetIndex: number,
      sourceHelperId: string
    ) => {
      if (!routeResult) return;
      const next = moveStopToHelper(
        routeResult,
        visitId,
        targetHelperId,
        targetIndex,
        dayHelpers,
        dayVisits,
        appState.settings,
        sourceHelperId
      );
      setSelectedVisitId(visitId);
      applyManualRouteUpdate(next, '変更を反映しました');
    },
    [appState.settings, applyManualRouteUpdate, dayHelpers, dayVisits, routeResult]
  );

  const handleManualUnassignStop = useCallback(
    (visitId: string, sourceHelperId: string) => {
      if (!routeResult) return;
      const next = unassignStop(
        routeResult,
        visitId,
        dayHelpers,
        dayVisits,
        appState.settings,
        sourceHelperId
      );
      applyManualRouteUpdate(next, '未割当・不足一覧へ移しました');
    },
    [appState.settings, applyManualRouteUpdate, dayHelpers, dayVisits, routeResult]
  );

  const handleManualAssignVisit = useCallback(
    (visitId: string, targetHelperId: string, targetIndex: number) => {
      if (!routeResult) return;
      const next = assignUnassignedVisit(
        routeResult,
        visitId,
        targetHelperId,
        targetIndex,
        dayHelpers,
        dayVisits,
        appState.settings
      );
      setSelectedVisitId(visitId);
      applyManualRouteUpdate(next, '手動で割り当てました');
    },
    [appState.settings, applyManualRouteUpdate, dayHelpers, dayVisits, routeResult]
  );

  const handleApproveAbsenceReassign = useCallback(
    (plan: AbsenceReassignmentPlan) => {
      const targetMaster = appState.helpers.find((h) => h.id === plan.absentHelperId);
      const nextShifts = cloneHelperShifts(activeDayPlan.helperShifts);
      const existingShift = nextShifts[plan.absentHelperId];
      if (existingShift) {
        nextShifts[plan.absentHelperId] = { ...existingShift, working: false };
      } else if (targetMaster) {
        const slots =
          targetMaster.defaultTimeSlots && targetMaster.defaultTimeSlots.length > 0
            ? targetMaster.defaultTimeSlots.map((s) => ({ ...s }))
            : [
                {
                  start: targetMaster.defaultAvailableStart,
                  end: targetMaster.defaultAvailableEnd,
                },
              ];
        nextShifts[plan.absentHelperId] = {
          helperId: targetMaster.id,
          working: false,
          availableStart: slots[0].start,
          availableEnd: slots[slots.length - 1].end,
          timeSlots: slots,
        };
      }

      setAbsenceModalHelperId(null);
      setActiveTab('results');
      if (selectedHelperFilter === plan.absentHelperId) {
        setSelectedHelperFilter(null);
      }

      const msg =
        plan.unreassigned.length > 0
          ? `「${plan.absentHelperName}」を休みに変更し再振り分けしました（代替 ${plan.reassigned.length}件・不足 ${plan.unreassigned.length}件）`
          : `「${plan.absentHelperName}」を休みに変更し、${plan.reassigned.length}件を再振り分けしました`;
      applyManualRouteUpdate(plan.nextRouteResult, msg, nextShifts);
    },
    [
      activeDayPlan.helperShifts,
      appState.helpers,
      applyManualRouteUpdate,
      selectedHelperFilter,
    ]
  );

  const handleUndoManualEdit = useCallback(() => {
    const date = appState.selectedDate;
    const stack = undoStackByDate[date] ?? [];
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    setUndoStackByDate((prev) => ({
      ...prev,
      [date]: (prev[date] ?? []).slice(0, -1),
    }));
    setAppState((prev) => {
      const day = getOrCreateDayPlan(prev.days, date);
      return {
        ...prev,
        days: {
          ...prev.days,
          [date]: {
            ...day,
            helperShifts: cloneHelperShifts(previous.helperShifts),
            routeResult: previous.routeResult,
          },
        },
      };
    });
    setFitTrigger((n) => n + 1);
    showToast('直前の操作（勤務状態含む）を元に戻しました', 'safe');
  }, [appState.selectedDate, showToast, undoStackByDate]);

  // Execute confirmed dialog actions
  const handleConfirmAction = useCallback(() => {
    if (!confirmRequest) return;
    if (confirmRequest.kind === 'delete-base') {
      const targetId = confirmRequest.base.id;
      setAppState((prev) => ({
        ...prev,
        bases: prev.bases.filter((b) => b.id !== targetId),
        helpers: prev.helpers.map((h) =>
          h.basePresetId === targetId
            ? {
                ...h,
                basePresetId: null,
                baseLocation: confirmRequest.base.location,
                baseLabel: confirmRequest.base.name,
              }
            : h
        ),
      }));
      showToast(`拠点「${confirmRequest.base.name}」をリストから削除しました`);
    } else if (confirmRequest.kind === 'delete-helper') {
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
      setUndoStackByDate({});
      if (selectedHelperFilter === targetId) setSelectedHelperFilter(null);
      showToast(`「${confirmRequest.helper.name}」を削除しました`);
    } else if (confirmRequest.kind === 'delete-visit') {
      const targetId = confirmRequest.visit.id;
      const targetDate = appState.selectedDate;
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
      setUndoStackByDate((prev) => {
        if (!prev[targetDate]) return prev;
        const next = { ...prev };
        delete next[targetDate];
        return next;
      });
      if (selectedVisitId === targetId) setSelectedVisitId(null);
      showToast(`この日の「${confirmRequest.visit.clientLabel}」を削除しました`);
    } else if (confirmRequest.kind === 'overwrite-route') {
      setConfirmRequest(null);
      executeRouteCalculation();
      return;
    } else if (confirmRequest.kind === 'load-dummy') {
      const dummy = createDummyV3Data(appState.selectedDate);
      setAppState((prev) => ({
        ...prev,
        bases: dummy.bases,
        helpers: dummy.helpers,
        clients: dummy.clients,
        days: {
          [prev.selectedDate]: dummy.dayPlan,
        },
      }));
      setUndoStackByDate({});
      setSelectedHelperFilter(null);
      setSelectedVisitId(null);
      setActiveTab('helpers');
      setFitTrigger((n) => n + 1);
      showToast(
        `${formatJapaneseDate(
          appState.selectedDate
        )} にダミーデータ（2拠点・2名・5件・中抜け枠あり）を読み込みました`,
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
    setUndoStackByDate({});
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

  const handleSelectVisit = useCallback((visitId: string, jumpToMap = false) => {
    setSelectedVisitId(visitId);
    if (jumpToMap && !window.matchMedia('(min-width: 1024px)').matches) {
      setActiveTab('map');
    }
  }, []);

  const consumeHelperPickedLoc = useCallback(() => setHelperPickedLoc(null), []);
  const consumeVisitPickedLoc = useCallback(() => setVisitPickedLoc(null), []);
  const consumeBasePickedLoc = useCallback(() => setBasePickedLoc(null), []);
  const consumeEditVisitRequest = useCallback(() => setEditVisitRequest(null), []);

  const missingPinsCount = dayVisits.filter((v) => !v.location).length;
  const unassignedCount = routeResult?.unassigned.length ?? 0;
  const workingHelpersCount = dayHelpers.filter((h) => h.working !== false).length;
  const showMobileMap = activeTab === 'map' || pinPickCtx !== null;
  const showFloatingCta =
    isDesktop ||
    activeTab === 'helpers' ||
    activeTab === 'visits' ||
    (activeTab === 'results' && !routeResult);

  const resultBadgeLabel = routeResult
    ? (routeResult.errorStopCount ?? 0) > 0
      ? `!${routeResult.errorStopCount}`
      : unassignedCount > 0
      ? `${unassignedCount}`
      : (routeResult.avoidAssignedCount ?? 0) > 0
      ? `△`
      : null
    : null;
  const resultBadgeWarn = Boolean(
    routeResult &&
      ((routeResult.errorStopCount ?? 0) > 0 ||
        unassignedCount > 0 ||
        (routeResult.avoidAssignedCount ?? 0) > 0)
  );

  const tabItems = (includeMap: boolean) => (
    <>
      <button
        id="tab-helpers"
        type="button"
        role="tab"
        aria-selected={activeTab === 'helpers'}
        className={`tab-btn${activeTab === 'helpers' ? ' active' : ''}`}
        onClick={() => setActiveTab('helpers')}
      >
        <span className="tab-icon-wrap">
          <IconUsers size={20} />
          {!includeMap ? null : (
            <span className="tab-badge tabular">{workingHelpersCount}</span>
          )}
        </span>
        <span className="tab-label">ヘルパー</span>
        {!includeMap && <span className="tab-count tabular">{workingHelpersCount}</span>}
      </button>

      <button
        id="tab-visits"
        type="button"
        role="tab"
        aria-selected={activeTab === 'visits'}
        className={`tab-btn${activeTab === 'visits' ? ' active' : ''}`}
        onClick={() => setActiveTab('visits')}
      >
        <span className="tab-icon-wrap">
          <IconPin size={20} />
          {includeMap && dayVisits.length > 0 && (
            <span
              className={`tab-badge tabular${missingPinsCount > 0 ? ' tab-badge-warn' : ''}`}
            >
              {dayVisits.length}
            </span>
          )}
        </span>
        <span className="tab-label">訪問先</span>
        {!includeMap && (
          <span
            className={`tab-count tabular${missingPinsCount > 0 ? ' tab-count-warn' : ''}`}
            title={missingPinsCount > 0 ? `位置未設定 ${missingPinsCount}件` : undefined}
          >
            {dayVisits.length}
          </span>
        )}
      </button>

      <button
        id="tab-results"
        type="button"
        role="tab"
        aria-selected={activeTab === 'results'}
        className={`tab-btn${activeTab === 'results' ? ' active' : ''}`}
        onClick={() => setActiveTab('results')}
      >
        <span className="tab-icon-wrap">
          <IconRoute size={20} />
          {includeMap && resultBadgeLabel && (
            <span
              className={`tab-badge tabular${resultBadgeWarn ? ' tab-badge-warn' : ''}`}
            >
              {resultBadgeLabel}
            </span>
          )}
        </span>
        <span className="tab-label">ルート</span>
        {!includeMap && routeResult && (
          <span className={`tab-count tabular${resultBadgeWarn ? ' tab-count-warn' : ''}`}>
            {(routeResult.errorStopCount ?? 0) > 0
              ? `⚠${routeResult.errorStopCount}`
              : unassignedCount > 0
              ? `未${unassignedCount}`
              : (routeResult.avoidAssignedCount ?? 0) > 0
              ? `△${routeResult.avoidAssignedCount}`
              : 'OK'}
          </span>
        )}
      </button>

      {includeMap && (
        <button
          id="tab-map"
          type="button"
          role="tab"
          aria-selected={activeTab === 'map'}
          className={`tab-btn${activeTab === 'map' ? ' active' : ''}`}
          onClick={() => {
            setActiveTab('map');
            setFitTrigger((n) => n + 1);
          }}
        >
          <span className="tab-icon-wrap">
            <IconMap size={20} />
          </span>
          <span className="tab-label">地図</span>
        </button>
      )}
    </>
  );

  return (
    <div className="app-shell">
      <Header
        selectedDate={appState.selectedDate}
        todayDate={todayDate}
        weekExpanded={weekExpanded}
        onToggleWeekExpanded={() => setWeekExpanded((prev) => !prev)}
        onSelectDate={handleSelectDate}
        onOpenMenu={() => setMenuOpen(true)}
      />

      <WeekBar
        selectedDate={appState.selectedDate}
        todayDate={todayDate}
        days={appState.days}
        expanded={weekExpanded}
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
        <div className={`map-region${showMobileMap ? ' map-region-visible' : ''}`}>
          <MapPanel
            helpers={dayHelpers}
            visits={dayVisits}
            routeResult={routeResult}
            activeTab={activeTab}
            selectedVisitId={selectedVisitId}
            selectedHelperFilter={selectedHelperFilter}
            onSelectHelperFilter={setSelectedHelperFilter}
            onSelectVisit={(id) => handleSelectVisit(id, false)}
            pinPickTarget={pinPickCtx?.target ?? null}
            initialPickLocation={pinPickCtx?.initialLocation ?? null}
            onConfirmPin={handleConfirmPin}
            onCancelPin={() => setPinPickCtx(null)}
            fitTrigger={fitTrigger}
          />
        </div>

        <section className="panel-region" aria-label="入力とルート結果">
          {isDesktop && (
            <div className="tab-bar desktop-tab-bar" role="tablist" aria-label="画面切り替え">
              {tabItems(false)}
            </div>
          )}

          <div className={`panel-scroll${activeTab === 'map' ? ' panel-scroll-map-hidden' : ''}`}>
            {activeTab === 'helpers' && (
              <HelperTab
                selectedDate={appState.selectedDate}
                bases={appState.bases}
                helperMasters={appState.helpers}
                dayHelpers={dayHelpers}
                allKnownSkills={allKnownSkills}
                hasRouteForDate={Boolean(routeResult)}
                isPinPicking={pinPickCtx !== null}
                pendingPickedLoc={helperPickedLoc}
                onConsumePickedLoc={consumeHelperPickedLoc}
                onSaveHelper={handleSaveHelper}
                onUpdateDailyShift={handleUpdateDailyShift}
                onRequestDeleteHelper={handleRequestDeleteHelper}
                onRequestAbsenceReassign={(helperId) => setAbsenceModalHelperId(helperId)}
                onOpenBases={() => setBaseListOpen(true)}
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
                allKnownSkills={allKnownSkills}
                isPinPicking={pinPickCtx !== null}
                editVisitRequest={editVisitRequest}
                onConsumeEditVisitRequest={consumeEditVisitRequest}
                pendingPickedLoc={visitPickedLoc}
                onConsumePickedLoc={consumeVisitPickedLoc}
                onSaveVisit={handleSaveVisit}
                onRequestDeleteVisit={handleRequestDeleteVisit}
                onStartPinPick={handleStartVisitPinPick}
                onOpenBulkImport={() => setBulkImportOpen(true)}
                onOpenCopyDay={() => setCopyDayOpen(true)}
                onSelectVisitOnMap={(visitId) => handleSelectVisit(visitId, true)}
              />
            )}

            {activeTab === 'results' && (
              <ResultTab
                selectedDate={appState.selectedDate}
                helpers={dayHelpers}
                visits={dayVisits}
                routeResult={routeResult}
                settings={appState.settings}
                canUndo={(undoStackByDate[appState.selectedDate]?.length ?? 0) > 0}
                selectedHelperFilter={selectedHelperFilter}
                selectedVisitId={selectedVisitId}
                onSelectHelperFilter={setSelectedHelperFilter}
                onSelectVisit={handleSelectVisit}
                onEditVisit={handleEditVisitFromResult}
                onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
                onRequestRegenerateRoute={handleClickGenerateRoute}
                onManualMove={handleManualMoveStop}
                onManualUnassign={handleManualUnassignStop}
                onManualAssign={handleManualAssignVisit}
                onUndoManualEdit={handleUndoManualEdit}
                onRequestAbsenceReassign={(helperId) => setAbsenceModalHelperId(helperId)}
              />
            )}

            <button
              id="privacy-status-btn"
              type="button"
              className="ios-privacy-footer"
              onClick={() => setPrivacyInfoOpen(true)}
            >
              <IconLock size={12} />
              <span>入力データは端末内のみ保存・外部送信なし（詳細）</span>
            </button>
          </div>

          {showFloatingCta && (
            <div className="panel-cta-bar">
              <button
                id="btn-generate-route"
                type="button"
                className="btn btn-primary btn-block ios-cta-pill"
                onClick={handleClickGenerateRoute}
              >
                <IconRoute size={17} />
                <span>
                  {routeResult
                    ? `${formatJapaneseDate(appState.selectedDate)} のルートを再作成`
                    : `${formatJapaneseDate(appState.selectedDate)} のルートを作成`}
                </span>
              </button>
            </div>
          )}
        </section>
      </main>

      {!isDesktop && pinPickCtx === null && (
        <nav className="bottom-tab-bar" role="tablist" aria-label="メインナビゲーション">
          {tabItems(true)}
        </nav>
      )}

      {/* Modals */}
      <MenuModal
        open={menuOpen}
        baseCount={appState.bases.length}
        onOpenBases={() => setBaseListOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenBackup={() => setBackupOpen(true)}
        onOpenPrivacyInfo={() => setPrivacyInfoOpen(true)}
        onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
        onRequestWipeAll={() => setWipeDialogOpen(true)}
        onClose={() => setMenuOpen(false)}
      />

      {routeResult && (
        <AbsenceReassignModal
          open={absenceModalHelperId !== null}
          initialHelperId={absenceModalHelperId}
          selectedDate={appState.selectedDate}
          helpers={dayHelpers}
          visits={dayVisits}
          routeResult={routeResult}
          settings={appState.settings}
          onApprove={handleApproveAbsenceReassign}
          onClose={() => setAbsenceModalHelperId(null)}
        />
      )}

      <BaseListModal
        open={baseListOpen}
        isPinPicking={pinPickCtx !== null}
        bases={appState.bases}
        helpers={appState.helpers}
        pendingPickedLoc={basePickedLoc}
        onConsumePickedLoc={consumeBasePickedLoc}
        onSaveBase={handleSaveBase}
        onRequestDeleteBase={handleRequestDeleteBase}
        onStartPinPick={handleStartBasePresetPinPick}
        onClose={() => setBaseListOpen(false)}
      />

      <BackupModal
        open={backupOpen}
        appState={appState}
        onRestoreState={handleRestoreBackup}
        onClose={() => setBackupOpen(false)}
      />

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
        open={confirmRequest?.kind === 'delete-base'}
        title="拠点をリストから削除しますか？"
        description={
          confirmRequest?.kind === 'delete-base'
            ? `「${confirmRequest.base.name}」をよく使う拠点リストから削除します。`
            : ''
        }
        detailList={
          confirmRequest?.kind === 'delete-base' && confirmRequest.refCount > 0
            ? [
                `この拠点を選んでいるヘルパー ${confirmRequest.refCount}名 の現在の位置ピン座標はそのまま残ります（個別設定へ切り替わります）。`,
              ]
            : undefined
        }
        confirmLabel="削除する"
        tone="danger"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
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
        detailList={[
          '利用者の基本情報（地図ピン・メモ・相性設定）は共通マスタに残り、他の日で引き続き使えます。',
        ]}
        confirmLabel="この日から削除する"
        tone="danger"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'overwrite-route'}
        title={
          routeResult?.manuallyEdited
            ? '手動での調整内容が上書きされます'
            : 'ルート案を上書きしますか？'
        }
        description={
          routeResult?.manuallyEdited
            ? `${formatJapaneseDate(
                appState.selectedDate
              )} は手動で微調整されています。ルートを再作成すると、手動での調整内容が上書きされます。`
            : `${formatJapaneseDate(
                appState.selectedDate
              )} にすでに作成されているルート案を破棄し、現在の稼働シフト・訪問予定・相性設定から新しくルート案を作成します。`
        }
        detailList={
          routeResult?.manuallyEdited
            ? [
                `手動調整回数：${routeResult.manualEditCount ?? 1}回${
                  routeResult.lastManualEditAt ? `（最終調整：${routeResult.lastManualEditAt}）` : ''
                }`,
                '再作成を実行すると、「1手戻す」の履歴もクリアされます。',
              ]
            : undefined
        }
        confirmLabel="上書きして再作成"
        tone="warn"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'load-dummy'}
        title="ダミーデータを読み込みますか？"
        description={`動作確認用の架空データ（2拠点・ヘルパー2名・利用者5件・中抜けシフト＆4段階相性サンプル）を ${formatJapaneseDate(
          appState.selectedDate
        )} に読み込みます。`}
        detailList={
          appState.helpers.length > 0 ||
          appState.clients.length > 0 ||
          totalScheduledVisitsAllDays > 0
            ? [
                `現在登録中の全データ（拠点${appState.bases.length}件・ヘルパー${appState.helpers.length}名・利用者${appState.clients.length}件・延べ訪問予定${totalScheduledVisitsAllDays}件）は置き換えられます。`,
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
              <h2
                id="privacy-modal-title"
                className="modal-title"
                style={{ color: 'var(--safe-fg)' }}
              >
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
                  <strong>端末内保存のみ：</strong>
                  拠点リスト・ヘルパー情報・利用者記号・メモ・相性設定・地図ピン座標・複数枠シフト・計算結果はすべてお使いのブラウザ内のみに保存されます。
                </li>
                <li>
                  <strong>駅名・町名検索の安全設計：</strong>
                  地図の検索欄で駅名や町名を入力した場合のみ、無料のOpenStreetMap検索（Nominatim）へその検索語だけを送信します。番地・号・マンション名・部屋番号・電話番号・郵便番号などは送信前に自動ブロックされ、外部通信を一切行いません。
                </li>
                <li>
                  <strong>現在地ボタンの安全設計：</strong>
                  「現在地へ移動」で取得した座標は地図を移動させる目的のみに使い、外部送信や端末内（localStorage）への保存は一切行いません。
                </li>
                <li>
                  <strong>背景地図の取得：</strong>
                  OpenStreetMap（標準地図）および国土地理院（淡色地図・航空写真）から背景の地図画像のみを読み込みます。入力した利用者記号・メモ・座標などの個人情報は一切含まれません。
                </li>
                <li>
                  <strong>データ消失防止・共用端末対策：</strong>
                  プライベートモードではデータが消えやすいため、通常のブラウザまたは「ホーム画面に追加」でご利用いただき、メニューの「バックアップ・復元（暗号化）」で定期保存をおすすめします。作業終了時はメニューの「全データ完全消去」から2段階確認で消去できます。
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
