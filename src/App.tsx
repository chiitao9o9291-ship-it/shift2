import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveTab,
  AppState,
  Helper,
  LatLng,
  PinPickTarget,
  TravelSettings,
  Visit,
} from './types/domain';
import {
  clearAllAppData,
  createEmptyState,
  loadAppState,
  saveAppState,
} from './lib/storage';
import { computeRoutePlan } from './lib/router';
import { createDummyData } from './lib/dummyData';
import { Header } from './components/Header';
import { MapPanel } from './components/MapPanel';
import { HelperTab } from './components/HelperTab';
import { VisitTab } from './components/VisitTab';
import { ResultTab } from './components/ResultTab';
import { BulkImportModal } from './components/BulkImportModal';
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
  | { kind: 'delete-helper'; helper: Helper; refCount: number }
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
  const initialLoadRef = useRef<ReturnType<typeof loadAppState> | null>(null);
  if (initialLoadRef.current === null) {
    initialLoadRef.current = loadAppState();
  }

  const [appState, setAppState] = useState<AppState>(() => initialLoadRef.current!.state);
  const [storageBanner, setStorageBanner] = useState<string | null>(() => {
    if (initialLoadRef.current!.storageError) return initialLoadRef.current!.storageError;
    if (initialLoadRef.current!.recoveredFromCorrupt) {
      return '保存データの一部が破損していたため、安全な初期状態で起動しました。';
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
  const [privacyInfoOpen, setPrivacyInfoOpen] = useState(false);
  const [wipeDialogOpen, setWipeDialogOpen] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const skipNextSaveRef = useRef(false);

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

  // Persist changes to browser localStorage only
  useEffect(() => {
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    const err = saveAppState(appState);
    if (err) {
      setStorageBanner(err);
    }
  }, [appState]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Helper CRUD
  const handleSaveHelper = useCallback(
    (helper: Helper) => {
      setAppState((prev) => {
        const exists = prev.helpers.some((h) => h.id === helper.id);
        const helpers = exists
          ? prev.helpers.map((h) => (h.id === helper.id ? helper : h))
          : [...prev.helpers, helper];
        return { ...prev, helpers };
      });
      setFitTrigger((n) => n + 1);
      showToast(`「${helper.name}」を端末内に保存しました`, 'safe');
    },
    [showToast]
  );

  const handleRequestDeleteHelper = useCallback(
    (helper: Helper) => {
      const refCount = appState.visits.filter(
        (v) => v.requiredHelperId === helper.id || v.ngHelperIds.includes(helper.id)
      ).length;
      setConfirmRequest({ kind: 'delete-helper', helper, refCount });
    },
    [appState.visits]
  );

  // Visit CRUD
  const handleSaveVisit = useCallback(
    (visit: Visit) => {
      setAppState((prev) => {
        const exists = prev.visits.some((v) => v.id === visit.id);
        const visits = exists
          ? prev.visits.map((v) => (v.id === visit.id ? visit : v))
          : [...prev.visits, visit];
        return { ...prev, visits };
      });
      setFitTrigger((n) => n + 1);
      showToast(`「${visit.clientLabel}」を端末内に保存しました`, 'safe');
    },
    [showToast]
  );

  const handleRequestDeleteVisit = useCallback((visit: Visit) => {
    setConfirmRequest({ kind: 'delete-visit', visit });
  }, []);

  const handleApproveBulkImport = useCallback(
    (newVisits: Visit[]) => {
      setAppState((prev) => ({
        ...prev,
        visits: [...prev.visits, ...newVisits],
      }));
      setActiveTab('visits');
      showToast(`${newVisits.length}件の訪問予定を取り込みました（地図ピンを設定してください）`, 'safe');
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
    (label: string, helperId: string | undefined, currentLoc: LatLng | null, fromForm: boolean) => {
      setPinPickCtx({
        target: { kind: 'helper-base', helperId, label },
        initialLocation: currentLoc,
        fromForm,
      });
    },
    []
  );

  const handleStartVisitPinPick = useCallback(
    (label: string, visitId: string | undefined, currentLoc: LatLng | null, fromForm: boolean) => {
      setPinPickCtx({
        target: { kind: 'visit-location', visitId, label },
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
        } else if (target.visitId) {
          setAppState((prev) => ({
            ...prev,
            visits: prev.visits.map((v) =>
              v.id === target.visitId ? { ...v, location } : v
            ),
          }));
          showToast(`「${target.label}」の位置ピンを設定しました`, 'safe');
        }
      }
      setPinPickCtx(null);
    },
    [pinPickCtx, showToast]
  );

  // Route calculation
  const executeRouteCalculation = useCallback(() => {
    try {
      if (appState.helpers.length === 0) {
        showToast('先に「ヘルパー」を1名以上登録してください', 'warn');
        setActiveTab('helpers');
        return;
      }
      if (appState.visits.length === 0) {
        showToast('先に「訪問先」を1件以上登録してください', 'warn');
        setActiveTab('visits');
        return;
      }

      const result = computeRoutePlan(
        appState.helpers,
        appState.visits,
        appState.settings
      );
      setAppState((prev) => ({ ...prev, routeResult: result }));
      setSelectedHelperFilter(null);
      setActiveTab('results');
      setFitTrigger((n) => n + 1);

      if (result.unassigned.length > 0) {
        showToast(
          `ルート案を作成しました（未割当 ${result.unassigned.length}件あり・理由を確認してください）`,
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
  }, [appState.helpers, appState.visits, appState.settings, showToast]);

  const handleClickGenerateRoute = useCallback(() => {
    if (appState.routeResult) {
      setConfirmRequest({ kind: 'overwrite-route' });
    } else {
      executeRouteCalculation();
    }
  }, [appState.routeResult, executeRouteCalculation]);

  // Execute confirmed dialog actions
  const handleConfirmAction = useCallback(() => {
    if (!confirmRequest) return;
    if (confirmRequest.kind === 'delete-helper') {
      const targetId = confirmRequest.helper.id;
      setAppState((prev) => ({
        ...prev,
        helpers: prev.helpers.filter((h) => h.id !== targetId),
        visits: prev.visits.map((v) => ({
          ...v,
          requiredHelperId: v.requiredHelperId === targetId ? null : v.requiredHelperId,
          ngHelperIds: v.ngHelperIds.filter((id) => id !== targetId),
        })),
        routeResult: prev.routeResult
          ? {
              ...prev.routeResult,
              routes: prev.routeResult.routes.filter((r) => r.helperId !== targetId),
            }
          : null,
      }));
      if (selectedHelperFilter === targetId) setSelectedHelperFilter(null);
      showToast(`「${confirmRequest.helper.name}」を削除しました`);
    } else if (confirmRequest.kind === 'delete-visit') {
      const targetId = confirmRequest.visit.id;
      setAppState((prev) => ({
        ...prev,
        visits: prev.visits.filter((v) => v.id !== targetId),
        routeResult: null,
      }));
      if (selectedVisitId === targetId) setSelectedVisitId(null);
      showToast(`「${confirmRequest.visit.clientLabel}」を削除しました`);
    } else if (confirmRequest.kind === 'overwrite-route') {
      setConfirmRequest(null);
      executeRouteCalculation();
      return;
    } else if (confirmRequest.kind === 'load-dummy') {
      const dummy = createDummyData();
      setAppState((prev) => ({
        ...prev,
        helpers: dummy.helpers,
        visits: dummy.visits,
        routeResult: null,
      }));
      setSelectedHelperFilter(null);
      setSelectedVisitId(null);
      setActiveTab('visits');
      setFitTrigger((n) => n + 1);
      showToast('架空のダミーデータ（ヘルパー2名・利用者5件）を読み込みました', 'safe');
    }
    setConfirmRequest(null);
  }, [confirmRequest, executeRouteCalculation, selectedHelperFilter, selectedVisitId, showToast]);

  // Complete 2-step wipe
  const handleConfirmWipeAll = useCallback(() => {
    clearAllAppData();
    skipNextSaveRef.current = true;
    setAppState(createEmptyState());
    setSelectedHelperFilter(null);
    setSelectedVisitId(null);
    setPinPickCtx(null);
    setStorageBanner(null);
    setWipeDialogOpen(false);
    setActiveTab('helpers');
    setFitTrigger((n) => n + 1);
    showToast('このブラウザ内の全データを完全に消去しました', 'safe');
  }, [showToast]);

  const handleEditVisitFromResult = useCallback((visitId: string) => {
    setActiveTab('visits');
    setEditVisitRequest({ visitId, token: Date.now() });
  }, []);

  const consumeHelperPickedLoc = useCallback(() => setHelperPickedLoc(null), []);
  const consumeVisitPickedLoc = useCallback(() => setVisitPickedLoc(null), []);
  const consumeEditVisitRequest = useCallback(() => setEditVisitRequest(null), []);

  const missingPinsCount = appState.visits.filter((v) => !v.location).length;
  const unassignedCount = appState.routeResult?.unassigned.length ?? 0;

  return (
    <div className="app-shell">
      <Header
        onOpenPrivacyInfo={() => setPrivacyInfoOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
        onRequestWipeAll={() => setWipeDialogOpen(true)}
      />

      {storageBanner && (
        <div className="notice-banner notice-banner-warn" role="alert">
          <span>{storageBanner}</span>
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
            helpers={appState.helpers}
            visits={appState.visits}
            routeResult={appState.routeResult}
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
              <span className="tab-count tabular">{appState.helpers.length}</span>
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
                {appState.visits.length}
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
              {appState.routeResult && (
                <span
                  className={`tab-count tabular${unassignedCount > 0 ? ' tab-count-warn' : ''}`}
                >
                  {unassignedCount > 0 ? `未${unassignedCount}` : 'OK'}
                </span>
              )}
            </button>
          </div>

          <div className="panel-scroll">
            {activeTab === 'helpers' && (
              <HelperTab
                helpers={appState.helpers}
                pendingPickedLoc={helperPickedLoc}
                onConsumePickedLoc={consumeHelperPickedLoc}
                onSaveHelper={handleSaveHelper}
                onRequestDeleteHelper={handleRequestDeleteHelper}
                onStartPinPick={handleStartHelperPinPick}
                onRequestLoadDummy={() => setConfirmRequest({ kind: 'load-dummy' })}
              />
            )}

            {activeTab === 'visits' && (
              <VisitTab
                helpers={appState.helpers}
                visits={appState.visits}
                editVisitRequest={editVisitRequest}
                onConsumeEditVisitRequest={consumeEditVisitRequest}
                pendingPickedLoc={visitPickedLoc}
                onConsumePickedLoc={consumeVisitPickedLoc}
                onSaveVisit={handleSaveVisit}
                onRequestDeleteVisit={handleRequestDeleteVisit}
                onStartPinPick={handleStartVisitPinPick}
                onOpenBulkImport={() => setBulkImportOpen(true)}
                onSelectVisitOnMap={setSelectedVisitId}
              />
            )}

            {activeTab === 'results' && (
              <ResultTab
                helpers={appState.helpers}
                visits={appState.visits}
                routeResult={appState.routeResult}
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
                {appState.routeResult ? 'ルート案を再作成（上書き）' : 'ルートを自動作成'}
              </span>
            </button>
          </div>
        </section>
      </main>

      {/* Modals */}
      <BulkImportModal
        open={bulkImportOpen}
        onApproveImport={handleApproveBulkImport}
        onClose={() => setBulkImportOpen(false)}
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
        visitCount={appState.visits.length}
        onConfirmWipe={handleConfirmWipeAll}
        onCancel={() => setWipeDialogOpen(false)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'delete-helper'}
        title="ヘルパーを削除しますか？"
        description={
          confirmRequest?.kind === 'delete-helper'
            ? `「${confirmRequest.helper.name}」を一覧から削除します。`
            : ''
        }
        detailList={
          confirmRequest?.kind === 'delete-helper' && confirmRequest.refCount > 0
            ? [
                `訪問予定 ${confirmRequest.refCount}件 の必須・NG担当設定からこのヘルパーが自動的に解除されます。`,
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
        title="訪問予定を削除しますか？"
        description={
          confirmRequest?.kind === 'delete-visit'
            ? `「${confirmRequest.visit.clientLabel}」の訪問予定と手元メモを削除します。`
            : ''
        }
        confirmLabel="削除する"
        tone="danger"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'overwrite-route'}
        title="ルート案を上書きしますか？"
        description="すでに作成されているルート案を破棄し、現在のヘルパー・訪問予定・設定から新しくルート案を作成します。"
        confirmLabel="上書きして再作成"
        tone="warn"
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmRequest(null)}
      />

      <ConfirmDialog
        open={confirmRequest?.kind === 'load-dummy'}
        title="ダミーデータを読み込みますか？"
        description="動作確認用の架空データ（ヘルパー2名・利用者5件）を読み込みます。"
        detailList={
          appState.helpers.length > 0 || appState.visits.length > 0
            ? [
                `現在登録中のデータ（ヘルパー${appState.helpers.length}名・訪問予定${appState.visits.length}件）は置き換えられます。`,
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
              <ul className="unassigned-reasons" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <li>
                  <strong>端末内保存のみ：</strong>ヘルパー名・利用者記号・メモ・地図ピン座標・計算結果はすべてお使いのブラウザ内のみに保存されます。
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
