import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  searchPlaceArea,
  type PlaceSearchCandidate,
} from '../lib/placeSearch';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconExpand,
  IconFit,
  IconLocate,
  IconLock,
  IconPin,
  IconSearch,
  IconUnlock,
} from './Icons';

type MapLayerKey = 'standard' | 'pale' | 'aerial';

interface MapLayerConfig {
  label: string;
  url: string;
  attribution: string;
  maxNativeZoom: number;
  maxZoom: number;
}

const MAP_LAYERS: Record<MapLayerKey, MapLayerConfig> = {
  standard: {
    label: '標準地図',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    maxNativeZoom: 19,
    maxZoom: 19,
  },
  pale: {
    label: '淡色',
    url: 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png',
    attribution:
      '出典：<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">国土地理院（淡色地図）</a>',
    maxNativeZoom: 18,
    maxZoom: 19,
  },
  aerial: {
    label: '航空写真',
    url: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
    attribution:
      '出典：<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">国土地理院（シームレス写真）</a>',
    maxNativeZoom: 18,
    maxZoom: 19,
  },
};

const MAP_LAYER_ORDER: MapLayerKey[] = ['standard', 'pale', 'aerial'];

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
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const currentLocLayerRef = useRef<L.LayerGroup | null>(null);
  const currentLocTimerRef = useRef<number | null>(null);
  const locateFallbackTimerRef = useRef<number | null>(null);
  const draftMarkerRef = useRef<L.Marker | null>(null);
  const tileErrorCountRef = useRef(0);

  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [mapUnlocked, setMapUnlocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [draftPin, setDraftPin] = useState<LatLng | null>(null);
  const [layerKey, setLayerKey] = useState<MapLayerKey>('standard');
  const [tileError, setTileError] = useState(false);

  // Station / town search state (ephemeral, never persisted to localStorage)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchResults, setSearchResults] = useState<PlaceSearchCandidate[]>([]);
  const [searchFeedback, setSearchFeedback] = useState<{
    message: string;
    tone: 'warn' | 'danger' | 'info';
  } | null>(null);

  // Geolocation state (ephemeral, never persisted or transmitted)
  const [locating, setLocating] = useState(false);
  const [locateNotice, setLocateNotice] = useState<{
    message: string;
    tone: 'warn' | 'info';
  } | null>(null);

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

  // Clear ephemeral search/locate UI when leaving or cleaning up
  useEffect(() => {
    return () => {
      if (currentLocTimerRef.current !== null) {
        window.clearTimeout(currentLocTimerRef.current);
      }
      if (locateFallbackTimerRef.current !== null) {
        window.clearTimeout(locateFallbackTimerRef.current);
      }
    };
  }, []);

  const createTileLayer = useCallback((key: MapLayerKey) => {
    const cfg = MAP_LAYERS[key];
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxNativeZoom: cfg.maxNativeZoom,
      maxZoom: cfg.maxZoom,
      crossOrigin: false,
    });

    layer.on('tileerror', () => {
      tileErrorCountRef.current += 1;
      if (tileErrorCountRef.current >= 2) {
        setTileError(true);
      }
    });

    layer.on('tileload', () => {
      if (tileErrorCountRef.current > 0) {
        tileErrorCountRef.current = 0;
        setTileError(false);
      }
    });

    return layer;
  }, []);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [DEFAULT_MAP_CENTER.lat, DEFAULT_MAP_CENTER.lng],
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'topleft' }).addTo(map);

    const initialLayer = createTileLayer('standard');
    initialLayer.addTo(map);
    const layerGroup = L.layerGroup().addTo(map);
    const currentLocGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = initialLayer;
    layerGroupRef.current = layerGroup;
    currentLocLayerRef.current = currentLocGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layerGroupRef.current = null;
      currentLocLayerRef.current = null;
    };
  }, [createTileLayer]);

  // Swap tile layer cleanly when user switches between Standard / Pale / Aerial
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    tileErrorCountRef.current = 0;
    setTileError(false);

    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
      tileLayerRef.current = null;
    }

    const nextLayer = createTileLayer(layerKey);
    nextLayer.addTo(map);
    nextLayer.bringToBack();
    tileLayerRef.current = nextLayer;
  }, [layerKey, createTileLayer]);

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

  // Fit bounds helper
  const fitAllPoints = useCallback(() => {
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
      map.fitBounds(L.latLngBounds(coords), { padding: [46, 46], maxZoom: 16 });
    }
  }, [helpers, visits, routeResult, selectedHelperFilter]);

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

          if (segCoords.length >= 2) {
            L.polyline(segCoords, {
              color: helper.color,
              weight: 4.5,
              opacity: 0.92,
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
        ? '#B25E00'
        : '#6C6C70';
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
            '<span style="color:#D70015;font-weight:700;">⚠ 警告あり（ルートタブで調整してください）</span>'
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
            '<span style="color:#D70015;font-weight:700;">⚠ 2人介助：あと1名不足しています</span>'
          );
        } else if (hasError) {
          popupLines.push(
            '<span style="color:#D70015;font-weight:700;">⚠ 警告あり（ルートタブで調整してください）</span>'
          );
        }
      } else if (routeResult) {
        popupLines.push(
          visit.requiredStaff === 2
            ? '<span style="color:#D70015;font-weight:700;">未割当（2人介助）</span>'
            : '<span style="color:#B25E00;font-weight:700;">未割当</span>'
        );
      }
      if (visit.memo) {
        popupLines.push(`メモ：${escapeHtml(visit.memo)}`);
      }
      marker.bindPopup(`<div style="font-size:13px;line-height:1.5;">${popupLines.join('<br/>')}</div>`);
      marker.addTo(group);
    });
  }, [helpers, visits, routeResult, helperMap, visitMap, selectedHelperFilter, selectedVisitId, isPicking, onSelectVisit]);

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

  // Jump map to a selected search candidate (does NOT save or modify any pins)
  const jumpToCandidate = useCallback((candidate: PlaceSearchCandidate) => {
    const map = mapRef.current;
    if (!map) return;
    if (!isDesktop) setMapUnlocked(true);

    if (candidate.boundingBox) {
      const [south, north, west, east] = candidate.boundingBox;
      const latSpan = Math.abs(north - south);
      const lngSpan = Math.abs(east - west);
      if (latSpan > 0.002 && latSpan < 0.3 && lngSpan > 0.002 && lngSpan < 0.3) {
        map.fitBounds(
          [
            [south, west],
            [north, east],
          ],
          { padding: [36, 36], maxZoom: 15, animate: true }
        );
      } else {
        map.flyTo([candidate.lat, candidate.lng], 15, { animate: true, duration: 0.7 });
      }
    } else {
      map.flyTo([candidate.lat, candidate.lng], 15, { animate: true, duration: 0.7 });
    }

    setSearchResults([]);
    setSearchFeedback({
      message: `「${candidate.name}」周辺へ移動しました（ピンは変更されていません）。`,
      tone: 'info',
    });
  }, [isDesktop]);

  // Submit-only station/town search (Nominatim prohibits autocomplete-on-typing)
  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearchResults([]);
    setSearchFeedback(null);
    setLocateNotice(null);
    setSearchBusy(true);

    try {
      const res = await searchPlaceArea(searchQuery);
      if (!res.ok) {
        setSearchFeedback({
          message: res.message,
          tone: res.blocked ? 'danger' : 'warn',
        });
        return;
      }

      if (res.results.length === 1) {
        jumpToCandidate(res.results[0]);
      } else {
        setSearchResults(res.results);
      }
    } finally {
      setSearchBusy(false);
    }
  };

  // Ephemeral current location jump (never stored in localStorage or sent anywhere)
  const handleLocateCurrent = () => {
    setSearchResults([]);
    if (locateFallbackTimerRef.current !== null) {
      window.clearTimeout(locateFallbackTimerRef.current);
      locateFallbackTimerRef.current = null;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocateNotice({
        message: 'お使いのブラウザは現在地取得に対応していません。手動で地図を動かしてください。',
        tone: 'warn',
      });
      return;
    }

    setLocating(true);
    setLocateNotice(null);

    let settled = false;
    locateFallbackTimerRef.current = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      locateFallbackTimerRef.current = null;
      setLocating(false);
      setLocateNotice({
        message:
          '位置情報の応答が確認できませんでした。ブラウザの許可設定をご確認のうえ、手動で地図を動かしてください。',
        tone: 'warn',
      });
    }, 10000);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        if (locateFallbackTimerRef.current !== null) {
          window.clearTimeout(locateFallbackTimerRef.current);
          locateFallbackTimerRef.current = null;
        }

        setLocating(false);
        const map = mapRef.current;
        const locGroup = currentLocLayerRef.current;
        if (!map || !locGroup) return;

        const { latitude, longitude } = pos.coords;
        if (!isDesktop) setMapUnlocked(true);
        map.flyTo([latitude, longitude], 15, { animate: true, duration: 0.7 });

        locGroup.clearLayers();
        if (currentLocTimerRef.current !== null) {
          window.clearTimeout(currentLocTimerRef.current);
        }

        const pulseIcon = L.divIcon({
          className: 'pin-icon-wrap',
          html: '<div class="map-current-loc-dot" aria-label="現在地の目安"></div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        L.marker([latitude, longitude], { icon: pulseIcon, interactive: false, zIndexOffset: 900 }).addTo(
          locGroup
        );

        currentLocTimerRef.current = window.setTimeout(() => {
          locGroup.clearLayers();
          currentLocTimerRef.current = null;
        }, 15000);

        setLocateNotice({
          message: '現在地周辺へ移動しました（座標は保存・送信されません）。',
          tone: 'info',
        });
      },
      (err) => {
        if (settled) return;
        settled = true;
        if (locateFallbackTimerRef.current !== null) {
          window.clearTimeout(locateFallbackTimerRef.current);
          locateFallbackTimerRef.current = null;
        }

        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocateNotice({
            message:
              '位置情報の利用が許可されていません。端末やブラウザの設定を確認するか、手動で地図を動かしてください。',
            tone: 'warn',
          });
        } else if (err.code === err.TIMEOUT) {
          setLocateNotice({
            message:
              '現在地の取得がタイムアウトしました。電波状況をご確認のうえ、手動で地図を動かしてください。',
            tone: 'warn',
          });
        } else {
          setLocateNotice({
            message: '現在地を取得できませんでした。手動で地図を動かして位置を確認してください。',
            tone: 'warn',
          });
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 60000,
      }
    );
  };

  return (
    <section
      className={`map-shell${showFullscreen ? ' map-shell-fullscreen' : ''}`}
      aria-label="地図表示エリア"
    >
      {isPicking && (
        <div className="map-guide-banner" role="status">
          <IconPin size={17} />
          <span>
            地図をタップして「{pinPickTarget.label}」にピンを置いてください（ドラッグで微調整可）
          </span>
        </div>
      )}

      {/* Station / Town Search Bar with strict client-side privacy blocking */}
      <div className="map-search-bar">
        <form className="map-search-form" onSubmit={handleSearchSubmit} noValidate>
          <div className="map-search-input-wrap">
            <IconSearch size={15} className="map-search-icon" />
            <input
              id="map-search-input"
              type="search"
              className="map-search-input"
              placeholder="駅名・町名で移動（番地不可）"
              aria-label="駅名・町名で地図を移動（番地不可）"
              value={searchQuery}
              autoComplete="off"
              enterKeyHint="search"
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (searchFeedback) setSearchFeedback(null);
                if (searchResults.length > 0) setSearchResults([]);
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="map-search-clear"
                onClick={() => {
                  setSearchQuery('');
                  setSearchFeedback(null);
                  setSearchResults([]);
                }}
                aria-label="検索文字を消去"
              >
                <IconClose size={14} />
              </button>
            )}
          </div>
          <button
            id="btn-map-search"
            type="submit"
            className="map-search-submit"
            disabled={searchBusy}
          >
            {searchBusy ? '検索中' : '移動'}
          </button>
        </form>

        {searchFeedback && (
          <div
            className={`map-search-feedback map-search-feedback-${searchFeedback.tone}`}
            role="alert"
          >
            <span className="map-search-feedback-content">
              {searchFeedback.tone !== 'info' && <IconAlert size={14} />}
              <span>{searchFeedback.message}</span>
            </span>
            <button
              type="button"
              className="map-inline-dismiss"
              onClick={() => setSearchFeedback(null)}
              aria-label="メッセージを閉じる"
            >
              <IconClose size={14} />
            </button>
          </div>
        )}

        {searchResults.length > 0 && (
          <div className="map-search-results" role="listbox" aria-label="検索候補">
            {searchResults.map((cand) => (
              <button
                key={cand.id}
                type="button"
                role="option"
                aria-selected={false}
                className="map-search-result-item"
                onClick={() => jumpToCandidate(cand)}
              >
                <strong>{cand.name}</strong>
                <span>{cand.displayName}</span>
              </button>
            ))}
            <div className="map-search-credit">
              検索データ：&copy; OpenStreetMap contributors
            </div>
          </div>
        )}
      </div>

      <div className="map-viewport-wrap">
        <div ref={containerRef} className="map-container" />

        {/* Top-right translucent segmented map layer switcher */}
        <div
          className="map-layer-switcher"
          role="group"
          aria-label="地図の種類"
        >
          {MAP_LAYER_ORDER.map((key) => (
            <button
              key={key}
              id={`map-layer-${key}`}
              type="button"
              aria-pressed={layerKey === key}
              className={`map-layer-btn${layerKey === key ? ' active' : ''}`}
              onClick={() => setLayerKey(key)}
            >
              {MAP_LAYERS[key].label}
            </button>
          ))}
        </div>

        {/* Right-side floating glass controls */}
        <div className="map-fab-stack">
          <button
            id="btn-map-locate"
            type="button"
            className="map-fab-btn"
            onClick={handleLocateCurrent}
            disabled={locating}
            aria-label="現在地へ移動"
            title="現在地へ移動（座標は保存・送信しません）"
          >
            <IconLocate size={18} className={locating ? 'map-spin-pulse' : undefined} />
          </button>

          <button
            id="btn-map-fit"
            type="button"
            className="map-fab-btn"
            onClick={fitAllPoints}
            aria-label="全体表示"
            title="登録ピンを全体表示"
          >
            <IconFit size={18} />
          </button>

          {!isDesktop && !isFullscreen && !isPicking && (
            <button
              id="btn-toggle-map-lock"
              type="button"
              className={`map-fab-btn${mapUnlocked ? ' active' : ''}`}
              onClick={() => setMapUnlocked((prev) => !prev)}
              aria-label={mapUnlocked ? 'スクロール優先に戻す' : '地図を動かす'}
              title={mapUnlocked ? 'スクロール優先に戻す' : '地図を動かす'}
            >
              {mapUnlocked ? <IconLock size={17} /> : <IconUnlock size={17} />}
            </button>
          )}

          {!isDesktop && !isPicking && (
            <button
              id="btn-map-fullscreen"
              type="button"
              className="map-fab-btn"
              onClick={() => {
                setIsFullscreen((prev) => !prev);
                if (!isFullscreen) setMapUnlocked(true);
              }}
              aria-label={isFullscreen ? '拡大を閉じる' : '地図を拡大'}
              title={isFullscreen ? '拡大を閉じる' : '地図を拡大'}
            >
              {isFullscreen ? <IconClose size={18} /> : <IconExpand size={17} />}
            </button>
          )}
        </div>

        {(tileError || locateNotice) && (
          <div className="map-floating-notices">
            {tileError && (
              <div className="map-tile-error" role="alert">
                背景地図（{MAP_LAYERS[layerKey].label}）を読み込めませんでした。オフラインまたは接続制限の可能性があります。ピン設置やルート計算は続けられます。
              </div>
            )}
            {locateNotice && (
              <div
                className={`map-locate-notice map-locate-notice-${locateNotice.tone}`}
                role="status"
              >
                <span>{locateNotice.message}</span>
                <button
                  type="button"
                  className="map-inline-dismiss"
                  onClick={() => setLocateNotice(null)}
                  aria-label="通知を閉じる"
                >
                  <IconClose size={14} />
                </button>
              </div>
            )}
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
              <span>地図を操作する</span>
            </button>
          </div>
        )}
      </div>

      {isPicking ? (
        <div className="map-pick-footer">
          <span className="map-pick-coords tabular">
            {draftPin
              ? `${draftPin.lat.toFixed(5)}, ${draftPin.lng.toFixed(5)}`
              : '地図上をタップしてピンを配置'}
          </span>
          <div className="map-pick-actions">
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
              全員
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
