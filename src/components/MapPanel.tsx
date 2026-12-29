import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  DEFAULT_MAP_CENTER,
  TRAVEL_MODE_LABELS,
  type Helper,
  type LatLng,
  type PinPickTarget,
  type RoutePlanResult,
  type Visit,
} from '../types/domain';
import { formatMinToTime } from '../lib/time';
import {
  IconCheck,
  IconClose,
  IconExpand,
  IconFit,
  IconLock,
  IconPin,
  IconUnlock,
} from './Icons';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface MapPanelProps {
  helpers: Helper[];
  visits: Visit[];
  routeResult: RoutePlanResult | null;
  activeTab: 'helpers' | 'visits' | 'results' | 'map';
  selectedVisitId: string | null;
  selectedHelperFilter: string | null;
  onSelectHelperFilter: (helperId: string | null) => void;
  onSelectVisit: (visitId: string) => void;
  pinPickTarget: PinPickTarget;
  initialPickLocation: LatLng | null;
  onConfirmPin: (loc: LatLng) => void;
  onCancelPin: () => void;
  fitTrigger: number;
}

export function MapPanel({
  helpers,
  visits,
  routeResult,
  activeTab,
  selectedVisitId,
  selectedHelperFilter,
  onSelectHelperFilter,
  onSelectVisit,
  pinPickTarget,
  initialPickLocation,
  onConfirmPin,
  onCancelPin,
  fitTrigger,
}: MapPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const draftMarkerRef = useRef<L.Marker | null>(null);

  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [mapUnlocked, setMapUnlocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [draftPin, setDraftPin] = useState<LatLng | null>(null);
  const [tileError, setTileError] = useState(false);
  const tileErrorCountRef = useRef(0);

  const isPicking = pinPickTarget !== null;
  const interactive = isDesktop || mapUnlocked || isPicking || isFullscreen;
  const showFullscreen = isFullscreen || (!isDesktop && isPicking);

  const helperMap = useMemo(() => new Map(helpers.map((h) => [h.id, h])), [helpers]);
  const visitMap = useMemo(() => new Map(visits.map((v) => [v.id, v])), [visits]);

  // Watch responsive breakpoint
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Sync draft pin when entering/exiting pin pick mode
  useEffect(() => {
    if (pinPickTarget) {
      setDraftPin(initialPickLocation);
    } else {
      setDraftPin(null);
    }
  }, [pinPickTarget, initialPickLocation]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [DEFAULT_MAP_CENTER.lat, DEFAULT_MAP_CENTER.lng],
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
      crossOrigin: false,
    });

    tileLayer.on('tileerror', () => {
      tileErrorCountRef.current += 1;
      if (tileErrorCountRef.current >= 2) {
        setTileError(true);
      }
    });

    tileLayer.on('tileload', () => {
      if (tileErrorCountRef.current > 0) {
        tileErrorCountRef.current = 0;
        setTileError(false);
      }
    });

    tileLayer.addTo(map);
    const layerGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    layerGroupRef.current = layerGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Toggle Leaflet interactions based on scroll protection state
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const controls = [
      map.dragging,
      map.touchZoom,
      map.doubleClickZoom,
      map.scrollWheelZoom,
      map.boxZoom,
      map.keyboard,
    ];
    controls.forEach((ctrl) => {
      if (!ctrl) return;
      if (interactive) {
        ctrl.enable();
      } else {
        ctrl.disable();
      }
    });
  }, [interactive]);

  // Invalidate map size when toggling fullscreen, pin pick mode, or mobile 'map' tab
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const id = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
      if (pinPickTarget && initialPickLocation) {
        map.panTo([initialPickLocation.lat, initialPickLocation.lng], { animate: true });
      } else if (activeTab === 'map') {
        fitAllPoints();
      }
    }, 80);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFullscreen, pinPickTarget, initialPickLocation, activeTab]);

  // Handle map tap for pin picking
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!isPicking) {
      map.getContainer().style.cursor = '';
      return;
    }

    map.getContainer().style.cursor = 'crosshair';
    const onClick = (e: L.LeafletMouseEvent) => {
      setDraftPin({
        lat: Math.round(e.latlng.lat * 1000000) / 1000000,
        lng: Math.round(e.latlng.lng * 1000000) / 1000000,
      });
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      map.getContainer().style.cursor = '';
    };
  }, [isPicking]);

  // Render draft pin marker during pin picking
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (draftMarkerRef.current) {
      draftMarkerRef.current.remove();
      draftMarkerRef.current = null;
    }

    if (!isPicking || !draftPin) return;

    const icon = L.divIcon({
      className: 'pin-icon-wrap',
      html: '<div class="map-draft-marker"><div class="map-draft-marker-inner"></div></div>',
      iconSize: [36, 36],
      iconAnchor: [18, 36],
    });

    const marker = L.marker([draftPin.lat, draftPin.lng], {
      icon,
      draggable: true,
      zIndexOffset: 1000,
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setDraftPin({
        lat: Math.round(pos.lat * 1000000) / 1000000,
        lng: Math.round(pos.lng * 1000000) / 1000000,
      });
    });

    draftMarkerRef.current = marker;
  }, [isPicking, draftPin]);

  // Render helper bases, visits, and route polylines
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    interface AssignedEntry {
      helper: Helper;
      order: number;
      startMin: number;
      endMin: number;
      hasError: boolean;
      isTwoPerson: boolean;
    }

    const assignedLookup = new Map<string, AssignedEntry[]>();

    if (routeResult) {
      for (const route of routeResult.routes) {
        const helper = helperMap.get(route.helperId);
        if (!helper) continue;
        if (selectedHelperFilter && selectedHelperFilter !== helper.id) continue;

        const segments: [number, number][][] = [];
        let currentSegment: [number, number][] = [];

        route.stops.forEach((stop) => {
          const visit = visitMap.get(stop.visitId);
          if (!visit || !visit.location) return;
          const mWarnings = stop.manualWarnings ?? [];
          const list = assignedLookup.get(visit.id) ?? [];
          list.push({
            helper,
            order: stop.order,
            startMin: stop.serviceStartMin,
            endMin: stop.serviceEndMin,
            hasError: mWarnings.some((w) => w.severity === 'error'),
            isTwoPerson: stop.requiredStaff === 2 || visit.requiredStaff === 2,
          });
          assignedLookup.set(visit.id, list);

          if (stop.afterBreak && currentSegment.length > 0) {
            segments.push(currentSegment);
            currentSegment = [];
          }
          currentSegment.push([visit.location.lat, visit.location.lng]);
        });
        if (currentSegment.length > 0) {
          segments.push(currentSegment);
        }

        segments.forEach((segCoords) => {
          // Base -> first stop of segment (dashed line)
          if (helper.baseLocation && segCoords.length > 0) {
            L.polyline(
              [[helper.baseLocation.lat, helper.baseLocation.lng], segCoords[0]],
              {
                color: helper.color,
                weight: 3.5,
                opacity: 0.78,
                dashArray: '7, 7',
              }
            ).addTo(group);
          }

          // Between visits inside same shift slot (solid line)
          if (segCoords.length >= 2) {
            L.polyline(segCoords, {
              color: helper.color,
              weight: 4.5,
              opacity: 0.9,
            }).addTo(group);
          }
        });
      }
    }

    // Helper base markers
    helpers.forEach((helper) => {
      if (!helper.baseLocation) return;
      if (
        routeResult &&
        selectedHelperFilter &&
        selectedHelperFilter !== helper.id
      ) {
        return;
      }

      const icon = L.divIcon({
        className: 'pin-icon-wrap',
        html: `<div class="map-base-marker" style="background:${helper.color}" title="${escapeHtml(
          helper.name
        )} 出発拠点">拠点</div>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      });

      const marker = L.marker([helper.baseLocation.lat, helper.baseLocation.lng], {
        icon,
        zIndexOffset: 200,
      });

      marker.bindPopup(
        `<div style="font-size:13px;line-height:1.5;">
          <strong>${escapeHtml(helper.name)}（出発拠点）</strong><br/>
          ${helper.baseLabel ? `${escapeHtml(helper.baseLabel)}<br/>` : ''}
          稼働：${escapeHtml(helper.availableStart)}〜${escapeHtml(helper.availableEnd)}<br/>
          移動：${escapeHtml(TRAVEL_MODE_LABELS[helper.travelMode])}
        </div>`
      );
      marker.addTo(group);
    });

    // Visit markers
    visits.forEach((visit) => {
      if (!visit.location) return;
      const entries = assignedLookup.get(visit.id) ?? [];

      // When filtering by a helper on results, hide unassigned / other helpers
      if (routeResult && selectedHelperFilter && entries.length === 0) {
        return;
      }

      const isSelected = selectedVisitId === visit.id;
      const hasError = entries.some((e) => e.hasError);
      const isDualPair = entries.length >= 2 && !selectedHelperFilter;
      const primary = entries[0];
      const bgStyle = isDualPair
        ? `linear-gradient(135deg, ${entries[0].helper.color} 50%, ${entries[1].helper.color} 50%)`
        : primary
        ? primary.helper.color
        : routeResult
        ? '#B45309'
        : '#475569';
      const labelText = isDualPair
        ? '2人'
        : primary
        ? String(primary.order)
        : '•';
      const warnClass = hasError ? ' map-visit-marker-warn' : '';
      const dualClass = isDualPair ? ' map-visit-marker-pair' : '';

      const icon = L.divIcon({
        className: 'pin-icon-wrap',
        html: `<div class="map-visit-marker${isSelected ? ' selected' : ''}${warnClass}${dualClass}" style="background:${bgStyle}">${labelText}</div>`,
        iconSize: [isDualPair ? 36 : 32, isDualPair ? 36 : 32],
        iconAnchor: [isDualPair ? 18 : 16, isDualPair ? 18 : 16],
      });

      const marker = L.marker([visit.location.lat, visit.location.lng], {
        icon,
        zIndexOffset: isSelected ? 500 : entries.length > 0 ? 300 : 150,
      });

      marker.on('click', () => {
        if (!isPicking) onSelectVisit(visit.id);
      });

      const popupLines = [
        `<strong>${escapeHtml(visit.clientLabel)}${
          visit.requiredStaff === 2 ? '（2人介助）' : ''
        }</strong>`,
        `希望：${escapeHtml(visit.windowStart)}〜${escapeHtml(visit.windowEnd)}（${visit.durationMin}分）`,
      ];
      if (entries.length >= 2) {
        entries.forEach((e, idx) => {
          popupLines.push(
            `担当${idx + 1}：${escapeHtml(e.helper.name)}（${e.order}件目 ${formatMinToTime(
              e.startMin
            )}〜${formatMinToTime(e.endMin)}）`
          );
        });
        if (hasError) {
          popupLines.push(
            '<span style="color:#B91C3C;font-weight:700;">⚠ 警告あり（ルートタブで調整してください）</span>'
          );
        }
      } else if (primary) {
        popupLines.push(
          `担当：${escapeHtml(primary.helper.name)}（${primary.order}件目 ${formatMinToTime(
            primary.startMin
          )}〜${formatMinToTime(primary.endMin)}）`
        );
        if (primary.isTwoPerson) {
          popupLines.push(
            '<span style="color:#B91C3C;font-weight:700;">⚠ 2人介助：あと1名不足しています</span>'
          );
        } else if (hasError) {
          popupLines.push(
            '<span style="color:#B91C3C;font-weight:700;">⚠ 警告あり（ルートタブで調整してください）</span>'
          );
        }
      } else if (routeResult) {
        popupLines.push(
          visit.requiredStaff === 2
            ? '<span style="color:#B91C3C;font-weight:700;">未割当（2人介助）</span>'
            : '<span style="color:#9A5005;font-weight:700;">未割当</span>'
        );
      }
      if (visit.memo) {
        popupLines.push(`メモ：${escapeHtml(visit.memo)}`);
      }
      marker.bindPopup(`<div style="font-size:13px;line-height:1.5;">${popupLines.join('<br/>')}</div>`);
      marker.addTo(group);
    });
  }, [helpers, visits, routeResult, helperMap, visitMap, selectedHelperFilter, selectedVisitId, isPicking, onSelectVisit]);

  // Fit bounds helper
  const fitAllPoints = () => {
    const map = mapRef.current;
    if (!map) return;

    const coords: [number, number][] = [];
    helpers.forEach((h) => {
      if (h.baseLocation) {
        if (!routeResult || !selectedHelperFilter || selectedHelperFilter === h.id) {
          coords.push([h.baseLocation.lat, h.baseLocation.lng]);
        }
      }
    });
    visits.forEach((v) => {
      if (!v.location) return;
      if (routeResult && selectedHelperFilter) {
        const route = routeResult.routes.find((r) => r.helperId === selectedHelperFilter);
        if (!route?.stops.some((s) => s.visitId === v.id)) return;
      }
      coords.push([v.location.lat, v.location.lng]);
    });

    if (coords.length === 0) {
      map.setView([DEFAULT_MAP_CENTER.lat, DEFAULT_MAP_CENTER.lng], 14);
    } else if (coords.length === 1) {
      map.setView(coords[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(coords), { padding: [44, 44], maxZoom: 16 });
    }
  };

  useEffect(() => {
    if (isPicking) return;
    fitAllPoints();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, selectedHelperFilter]);

  // Pan to selected visit
  useEffect(() => {
    if (!selectedVisitId || isPicking) return;
    const visit = visitMap.get(selectedVisitId);
    const map = mapRef.current;
    if (!visit || !visit.location || !map) return;
    map.panTo([visit.location.lat, visit.location.lng], { animate: true });
  }, [selectedVisitId, visitMap, isPicking]);

  return (
    <section
      className={`map-shell${showFullscreen ? ' map-shell-fullscreen' : ''}`}
      aria-label="地図表示エリア"
    >
      {isPicking ? (
        <div className="map-guide-banner" role="status">
          <IconPin size={18} />
          <span>
            地図をタップして「{pinPickTarget.label}」の位置にピンを置いてください（ピンはドラッグで微調整できます）
          </span>
        </div>
      ) : (
        <div className="map-toolbar">
          <div className="map-toolbar-left">
            <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
              {!isDesktop
                ? '地図'
                : activeTab === 'results' && routeResult
                ? 'ルート地図'
                : '拠点・訪問先の地図'}
            </span>
            {!isDesktop && !isFullscreen && (
              <button
                id="btn-toggle-map-lock"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setMapUnlocked((prev) => !prev)}
              >
                {mapUnlocked ? <IconLock size={14} /> : <IconUnlock size={14} />}
                <span>{mapUnlocked ? 'スクロール優先に戻す' : '地図を動かす'}</span>
              </button>
            )}
          </div>

          <div className="map-toolbar-right">
            <button
              id="btn-map-fit"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={fitAllPoints}
            >
              <IconFit size={14} />
              <span>全体表示</span>
            </button>
            {!isDesktop && (
              <button
                id="btn-map-fullscreen"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setIsFullscreen((prev) => !prev);
                  if (!isFullscreen) setMapUnlocked(true);
                }}
              >
                {isFullscreen ? <IconClose size={14} /> : <IconExpand size={14} />}
                <span>{isFullscreen ? '閉じる' : '拡大'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="map-viewport-wrap">
        <div ref={containerRef} className="map-container" />

        {tileError && (
          <div className="map-tile-error" role="alert">
            背景地図の読み込みに失敗しています（オフラインまたは接続制限の可能性があります）。ピン設置やルート計算はそのまま利用できます。
          </div>
        )}

        {!interactive && !isPicking && (
          <div className="map-lock-overlay">
            <button
              id="btn-map-unlock-overlay"
              type="button"
              className="map-lock-btn"
              onClick={() => setMapUnlocked(true)}
            >
              <IconUnlock size={16} />
              <span>地図を操作する（スクロール優先中）</span>
            </button>
          </div>
        )}
      </div>

      {isPicking ? (
        <div className="map-pick-footer">
          <span className="map-pick-coords tabular">
            {draftPin
              ? `選択中：${draftPin.lat.toFixed(5)}, ${draftPin.lng.toFixed(5)}`
              : 'まだピンが置かれていません（地図上をタップしてください）'}
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              id="btn-pin-cancel"
              type="button"
              className="btn btn-secondary"
              onClick={onCancelPin}
            >
              キャンセル
            </button>
            <button
              id="btn-pin-confirm"
              type="button"
              className="btn btn-primary"
              disabled={!draftPin}
              onClick={() => {
                if (draftPin) onConfirmPin(draftPin);
              }}
            >
              <IconCheck size={16} />
              <span>この位置で決定</span>
            </button>
          </div>
        </div>
      ) : (
        routeResult &&
        helpers.length > 0 && (
          <div className="map-filter-strip" role="group" aria-label="表示するヘルパー">
            <button
              type="button"
              className={`filter-chip${selectedHelperFilter === null ? ' active' : ''}`}
              onClick={() => onSelectHelperFilter(null)}
            >
              全員表示
            </button>
            {helpers.map((h) => (
              <button
                key={h.id}
                type="button"
                className={`filter-chip${selectedHelperFilter === h.id ? ' active' : ''}`}
                onClick={() =>
                  onSelectHelperFilter(selectedHelperFilter === h.id ? null : h.id)
                }
              >
                <span className="color-dot" style={{ background: h.color }} />
                <span>{h.name}</span>
              </button>
            ))}
          </div>
        )
      )}
    </section>
  );
}
