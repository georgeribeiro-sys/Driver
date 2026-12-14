import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

if (typeof window !== 'undefined' && maplibreWorkerUrl) {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
}
import {
  Box,
  Compass,
  ExternalLink,
  Layers,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  Minimize2,
  Moon,
  Navigation,
} from 'lucide-react';
import {
  BAHIA_DEFAULT_CENTER,
  BAHIA_DEFAULT_COORDS,
  buildGoogleMapsUrl,
  buildWazeUrl,
  distanceMeters,
  getFastCurrentPosition,
} from '../lib/geo';
import {
  buildNavIconSvgString,
  DEFAULT_NAV_ICON_PREF,
  sanitizeHexColor,
} from '../lib/navIcons';
import type { NavIconModel } from '../types';

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  label: string;
  kind: 'origin' | 'dest' | 'stop' | 'driver' | 'fleet';
  stopOrder?: number;
  draggable?: boolean;
  heading?: number | null;
  iconModel?: NavIconModel;
  iconColor?: string;
}

export interface NavigationTarget {
  lat: number;
  lng: number;
  label?: string;
}

interface LeafletMapProps {
  center?: [number, number];
  zoom?: number;
  markers?: MapMarkerItem[];
  routeCoords?: [number, number][];
  onMapClick?: (lat: number, lng: number) => void;
  onMarkerDragEnd?: (id: string, lat: number, lng: number) => void;
  autoCenterOnUser?: boolean;
  showFollowButton?: boolean;
  followSignal?: number;
  navigationTarget?: NavigationTarget | null;
  heightClass?: string;
  borderless?: boolean;
  hideControls?: boolean;
  hideLocationButton?: boolean;
  economyMode?: boolean;
  onToggleEconomyMode?: () => void;
  economyOverlayActions?: React.ReactNode;
}

type MapLayerMode = 'satellite' | 'streets';

function createMarkerElement(
  kind: MapMarkerItem['kind'],
  label: string,
  stopOrder?: number,
  draggable?: boolean,
  heading?: number | null,
  iconModel?: NavIconModel,
  iconColor?: string
): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.title = label;
  wrapper.style.cursor = draggable ? 'grab' : 'pointer';

  if (kind === 'origin') {
    wrapper.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;"><div style="width:30px;height:30px;border-radius:999px;background:#16A34A;border:3px solid #FFFFFF;box-shadow:0 0 0 1.5px rgba(9,9,11,0.55),0 6px 14px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:800;font-size:12px;">E</div><div style="width:4px;height:7px;margin-top:-2px;border-radius:0 0 4px 4px;background:#FFFFFF;box-shadow:0 2px 4px rgba(0,0,0,0.5);"></div></div>`;
    return wrapper;
  }

  if (kind === 'dest') {
    wrapper.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;"><div style="width:30px;height:30px;border-radius:9px;background:#DC2626;border:3px solid #FFFFFF;box-shadow:0 0 0 1.5px rgba(9,9,11,0.55),0 6px 14px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:800;font-size:12px;">D</div><div style="width:4px;height:7px;margin-top:-2px;border-radius:0 0 4px 4px;background:#FFFFFF;box-shadow:0 2px 4px rgba(0,0,0,0.5);"></div></div>`;
    return wrapper;
  }

  if (kind === 'stop') {
    const orderTxt = stopOrder ? `P${stopOrder}` : 'P';
    wrapper.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;"><div style="min-width:28px;height:28px;padding:0 5px;border-radius:999px;background:#F59E0B;border:2.5px solid #FFFFFF;box-shadow:0 0 0 1.5px rgba(9,9,11,0.55),0 5px 12px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#09090B;font-weight:900;font-size:11px;">${orderTxt}</div></div>`;
    return wrapper;
  }

  const model: NavIconModel = iconModel || DEFAULT_NAV_ICON_PREF.model;
  const color = sanitizeHexColor(iconColor, DEFAULT_NAV_ICON_PREF.color);
  const size = kind === 'fleet' ? 36 : 44;
  const deg = Number.isFinite(heading) ? Number(heading) : 0;
  const svgMarkup = buildNavIconSvgString(model, color, size);
  wrapper.style.width = `${size}px`;
  wrapper.style.height = `${size}px`;
  wrapper.innerHTML = `<div data-heading-el="1" style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;transform:rotate(${deg}deg);transition:transform 0.4s ease-out;">${svgMarkup}</div>`;
  return wrapper;
}

function getRouteSignature(coords: [number, number][]): string {
  if (coords.length === 0) return '';
  const first = coords[0];
  const mid = coords[Math.floor(coords.length / 2)];
  const last = coords[coords.length - 1];
  return `${coords.length}:${first[0].toFixed(5)},${first[1].toFixed(5)}|${mid[0].toFixed(
    5
  )},${mid[1].toFixed(5)}|${last[0].toFixed(5)},${last[1].toFixed(5)}`;
}

export const LeafletMap: React.FC<LeafletMapProps> = ({
  center = BAHIA_DEFAULT_CENTER,
  zoom = 13,
  markers = [],
  routeCoords = [],
  onMapClick,
  onMarkerDragEnd,
  autoCenterOnUser = true,
  showFollowButton = false,
  followSignal = 0,
  navigationTarget = null,
  heightClass = 'h-64',
  borderless = false,
  hideControls = false,
  hideLocationButton = false,
  economyMode,
  onToggleEconomyMode,
  economyOverlayActions,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);

  const markersMapRef = useRef<
    Map<
      string,
      {
        marker: maplibregl.Marker;
        popup: maplibregl.Popup;
        lat: number;
        lng: number;
        kind: MapMarkerItem['kind'];
        stopOrder?: number;
        label: string;
        draggable: boolean;
        heading: number | null;
        iconModel?: NavIconModel;
        iconColor?: string;
        animFrameId?: number;
      }
    >
  >(new Map());
  const userGpsDotRef = useRef<maplibregl.Marker | null>(null);
  const lastRouteSigRef = useRef<string>('');
  const lastStaticBoundsKeyRef = useRef<string>('');
  const userDraggedMapRef = useRef<boolean>(false);
  const gpsFocusedOnceRef = useRef<boolean>(false);

  const [isFollowingVehicle, setIsFollowingVehicle] = useState<boolean>(showFollowButton);
  const isFollowingRef = useRef<boolean>(showFollowButton);
  isFollowingRef.current = isFollowingVehicle;

  const [is3D, setIs3D] = useState<boolean>(false);
  const is3DRef = useRef<boolean>(false);
  is3DRef.current = is3D;

  const [internalEconomy, setInternalEconomy] = useState(false);
  const isEconomyActive = economyMode !== undefined ? economyMode : internalEconomy;

  const [weakSignalWarning, setWeakSignalWarning] = useState(false);
  const [layerMode, setLayerMode] = useState<MapLayerMode>('satellite');
  const layerModeRef = useRef<MapLayerMode>('satellite');
  layerModeRef.current = layerMode;

  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsToast, setGpsToast] = useState('');

  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const onMarkerDragEndRef = useRef(onMarkerDragEnd);
  onMarkerDragEndRef.current = onMarkerDragEnd;
  const markersCountRef = useRef(markers.length);
  markersCountRef.current = markers.length;
  const routeCountRef = useRef(routeCoords.length);
  routeCountRef.current = routeCoords.length;
  const markersRef = useRef(markers);
  markersRef.current = markers;
  const routeCoordsRef = useRef(routeCoords);
  routeCoordsRef.current = routeCoords;

  const upsertUserGpsDot = useCallback((map: maplibregl.Map, lat: number, lng: number) => {
    if (!userGpsDotRef.current) {
      const el = document.createElement('div');
      el.style.width = '16px';
      el.style.height = '16px';
      el.style.borderRadius = '999px';
      el.style.backgroundColor = '#2563EB';
      el.style.border = '3px solid #FFFFFF';
      el.style.boxShadow = '0 0 0 2px rgba(37,99,235,0.45)';
      userGpsDotRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(new maplibregl.Popup({ offset: 12 }).setText('Sua localização atual'))
        .addTo(map);
    } else {
      userGpsDotRef.current.setLngLat([lng, lat]);
    }
  }, []);

  const syncRouteSource = useCallback((map: maplibregl.Map, coords: [number, number][]) => {
    if (!mapLoadedRef.current) return;
    const src = map.getSource('driver-route-src') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (coords.length >= 2) {
      src.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: coords.map(([lat, lng]) => [lng, lat]),
            },
          },
        ],
      });
    } else {
      src.setData({
        type: 'FeatureCollection',
        features: [],
      });
    }
  }, []);

  const animateMarkerPosition = useCallback(
    (
      entry: {
        marker: maplibregl.Marker;
        lat: number;
        lng: number;
        animFrameId?: number;
      },
      toLat: number,
      toLng: number,
      smooth: boolean
    ) => {
      if (entry.animFrameId) {
        cancelAnimationFrame(entry.animFrameId);
        entry.animFrameId = undefined;
      }

      const currentLngLat = entry.marker.getLngLat();
      const fromLat = currentLngLat.lat;
      const fromLng = currentLngLat.lng;
      const distM = distanceMeters(fromLat, fromLng, toLat, toLng);

      entry.lat = toLat;
      entry.lng = toLng;

      if (!smooth || distM < 1 || distM > 1200) {
        entry.marker.setLngLat([toLng, toLat]);
        return;
      }

      const durationMs = 500;
      const start = performance.now();

      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        const curLat = fromLat + (toLat - fromLat) * eased;
        const curLng = fromLng + (toLng - fromLng) * eased;
        entry.marker.setLngLat([curLng, curLat]);
        if (progress < 1) {
          entry.animFrameId = requestAnimationFrame(step);
        } else {
          entry.animFrameId = undefined;
        }
      };

      entry.animFrameId = requestAnimationFrame(step);
    },
    []
  );

  // Inicialização MapLibre GL JS
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: [center[1], center[0]],
      zoom,
      maxZoom: 19,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
      style: {
        version: 8,
        sources: {
          'esri-imagery': {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 18,
            attribution: '© Esri',
          },
          'esri-transport': {
            type: 'raster',
            tiles: [
              'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 18,
          },
          'esri-labels': {
            type: 'raster',
            tiles: [
              'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 18,
          },
          'osm-streets': {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© OpenStreetMap',
          },
        },
        layers: [
          {
            id: 'layer-osm-streets',
            type: 'raster',
            source: 'osm-streets',
            layout: { visibility: layerModeRef.current === 'streets' ? 'visible' : 'none' },
          },
          {
            id: 'layer-esri-imagery',
            type: 'raster',
            source: 'esri-imagery',
            layout: { visibility: layerModeRef.current === 'satellite' ? 'visible' : 'none' },
          },
          {
            id: 'layer-esri-transport',
            type: 'raster',
            source: 'esri-transport',
            layout: { visibility: layerModeRef.current === 'satellite' ? 'visible' : 'none' },
            paint: { 'raster-opacity': 0.9 },
          },
          {
            id: 'layer-esri-labels',
            type: 'raster',
            source: 'esri-labels',
            layout: { visibility: layerModeRef.current === 'satellite' ? 'visible' : 'none' },
            paint: { 'raster-opacity': 0.95 },
          },
        ],
      },
    });

    if (!hideControls) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-left');
    }

    map.on('load', () => {
      mapLoadedRef.current = true;
      if (!map.getSource('driver-route-src')) {
        map.addSource('driver-route-src', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'driver-route-casing',
          type: 'line',
          source: 'driver-route-src',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': 9,
            'line-opacity': 0.92,
          },
        });
        map.addLayer({
          id: 'driver-route-line',
          type: 'line',
          source: 'driver-route-src',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#10B981',
            'line-width': 5,
            'line-opacity': 0.98,
          },
        });
      }
      syncRouteSource(map, routeCoordsRef.current);
      setWeakSignalWarning(false);
    });

    map.on('error', () => {
      // Falhas eventuais de tiles em rede móvel não interrompem a navegação
    });

    map.on('dragstart', () => {
      userDraggedMapRef.current = true;
      setIsFollowingVehicle(false);
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
      }
    });

    mapRef.current = map;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(() => {
        map.resize();
      });
      resizeObserver.observe(containerRef.current);
    }

    let cancelled = false;
    if (autoCenterOnUser) {
      void getFastCurrentPosition({ timeoutMs: 4500, maximumAgeMs: 60000 }).then((coords) => {
        if (cancelled || !coords || !mapRef.current) return;
        const currentMap = mapRef.current;
        if (markersCountRef.current === 0) {
          upsertUserGpsDot(currentMap, coords.lat, coords.lng);
        }
        if (!userDraggedMapRef.current && routeCountRef.current < 2 && markersCountRef.current < 2) {
          gpsFocusedOnceRef.current = true;
          currentMap.easeTo({ center: [coords.lng, coords.lat], zoom: 15, duration: 500 });
        }
      });
    }

    return () => {
      cancelled = true;
      mapLoadedRef.current = false;
      resizeObserver?.disconnect();
      markersMapRef.current.forEach((entry) => {
        if (entry.animFrameId) cancelAnimationFrame(entry.animFrameId);
        entry.marker.remove();
      });
      markersMapRef.current.clear();
      userGpsDotRef.current?.remove();
      userGpsDotRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [autoCenterOnUser, hideControls, syncRouteSource, upsertUserGpsDot]);

  // Alterna visibilidade das camadas Satélite vs Mapa de Ruas no MapLibre
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;
    const isSat = layerMode === 'satellite';
    if (map.getLayer('layer-osm-streets')) {
      map.setLayoutProperty('layer-osm-streets', 'visibility', isSat ? 'none' : 'visible');
    }
    ['layer-esri-imagery', 'layer-esri-transport', 'layer-esri-labels'].forEach((layerId) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', isSat ? 'visible' : 'none');
      }
    });
  }, [layerMode]);

  // Atualiza 2D vs 3D (pitch + rotação no sentido do veículo)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const driver = markersRef.current.find((m) => m.kind === 'driver');
    map.easeTo({
      pitch: is3D ? 55 : 0,
      bearing: is3D && driver && Number.isFinite(driver.heading) ? Number(driver.heading) : 0,
      duration: 500,
    });
  }, [is3D]);

  // Redimensiona mapa ao entrar/sair do Modo Economia em tela cheia
  useEffect(() => {
    const t = window.setTimeout(() => {
      mapRef.current?.resize();
    }, 120);
    return () => window.clearTimeout(t);
  }, [isEconomyActive]);

  // Ativa auto-follow quando uma corrida é aceita/iniciada
  useEffect(() => {
    if (!followSignal) return;
    userDraggedMapRef.current = false;
    setIsFollowingVehicle(true);
    const map = mapRef.current;
    if (!map) return;
    const driver = markersRef.current.find((m) => m.kind === 'driver');
    if (
      driver &&
      Number.isFinite(driver.lat) &&
      Number.isFinite(driver.lng) &&
      (Math.abs(driver.lat) > 0.0001 || Math.abs(driver.lng) > 0.0001)
    ) {
      map.easeTo({
        center: [driver.lng, driver.lat],
        zoom: Math.max(map.getZoom(), 16.2),
        pitch: is3DRef.current ? 55 : map.getPitch(),
        bearing:
          is3DRef.current && Number.isFinite(driver.heading)
            ? Number(driver.heading)
            : map.getBearing(),
        duration: 500,
      });
    }
  }, [followSignal]);

  // Sincronização de marcadores, rotação de veículo e linha de rota GeoJSON
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const validMarkers = markers.filter(
      (m) =>
        Number.isFinite(m.lat) &&
        Number.isFinite(m.lng) &&
        (Math.abs(m.lat) > 0.0001 || Math.abs(m.lng) > 0.0001)
    );

    markersMapRef.current.forEach((entry, id) => {
      if (!validMarkers.some((m) => m.id === id)) {
        if (entry.animFrameId) cancelAnimationFrame(entry.animFrameId);
        entry.marker.remove();
        markersMapRef.current.delete(id);
      }
    });

    let driverMoved: { lat: number; lng: number; heading: number | null } | null = null;

    for (const m of validMarkers) {
      const isDraggable = Boolean(m.draggable);
      const nextHeading =
        typeof m.heading === 'number' && Number.isFinite(m.heading) ? m.heading : null;
      const existing = markersMapRef.current.get(m.id);

      if (!existing) {
        const el = createMarkerElement(
          m.kind,
          m.label,
          m.stopOrder,
          isDraggable,
          nextHeading,
          m.iconModel,
          m.iconColor
        );
        const popup = new maplibregl.Popup({ offset: 18 }).setText(m.label);
        const marker = new maplibregl.Marker({
          element: el,
          draggable: isDraggable,
          anchor: m.kind === 'origin' || m.kind === 'dest' ? 'bottom' : 'center',
        })
          .setLngLat([m.lng, m.lat])
          .setPopup(popup)
          .addTo(map);

        marker.on('dragend', () => {
          const pos = marker.getLngLat();
          const current = markersMapRef.current.get(m.id);
          if (current) {
            current.lat = pos.lat;
            current.lng = pos.lng;
          }
          onMarkerDragEndRef.current?.(m.id, pos.lat, pos.lng);
        });

        markersMapRef.current.set(m.id, {
          marker,
          popup,
          lat: m.lat,
          lng: m.lng,
          kind: m.kind,
          stopOrder: m.stopOrder,
          label: m.label,
          draggable: isDraggable,
          heading: nextHeading,
          iconModel: m.iconModel,
          iconColor: m.iconColor,
        });
      } else {
        const moved =
          Math.abs(existing.lat - m.lat) > 0.00001 ||
          Math.abs(existing.lng - m.lng) > 0.00001;
        if (moved) {
          animateMarkerPosition(existing, m.lat, m.lng, m.kind === 'driver');
          if (m.kind === 'driver') {
            driverMoved = { lat: m.lat, lng: m.lng, heading: nextHeading };
          }
        }

        const styleChanged =
          existing.kind !== m.kind ||
          existing.stopOrder !== m.stopOrder ||
          existing.draggable !== isDraggable ||
          existing.iconModel !== m.iconModel ||
          existing.iconColor !== m.iconColor;

        if (styleChanged) {
          existing.marker.remove();
          const newEl = createMarkerElement(
            m.kind,
            m.label,
            m.stopOrder,
            isDraggable,
            nextHeading ?? existing.heading,
            m.iconModel,
            m.iconColor
          );
          const popup = new maplibregl.Popup({ offset: 18 }).setText(m.label);
          const newMarker = new maplibregl.Marker({
            element: newEl,
            draggable: isDraggable,
            anchor: m.kind === 'origin' || m.kind === 'dest' ? 'bottom' : 'center',
          })
            .setLngLat([m.lng, m.lat])
            .setPopup(popup)
            .addTo(map);
          newMarker.on('dragend', () => {
            const pos = newMarker.getLngLat();
            const cur = markersMapRef.current.get(m.id);
            if (cur) {
              cur.lat = pos.lat;
              cur.lng = pos.lng;
            }
            onMarkerDragEndRef.current?.(m.id, pos.lat, pos.lng);
          });
          existing.marker = newMarker;
          existing.popup = popup;
          existing.kind = m.kind;
          existing.stopOrder = m.stopOrder;
          existing.draggable = isDraggable;
          existing.iconModel = m.iconModel;
          existing.iconColor = m.iconColor;
          existing.heading = nextHeading ?? existing.heading;
        } else if (
          m.kind === 'driver' &&
          nextHeading !== null &&
          existing.heading !== nextHeading
        ) {
          existing.heading = nextHeading;
          const el = existing.marker
            .getElement()
            .querySelector('[data-heading-el="1"]') as HTMLElement | null;
          if (el) {
            el.style.transform = `rotate(${nextHeading}deg)`;
          }
        }

        if (existing.label !== m.label) {
          existing.popup.setText(m.label);
          existing.label = m.label;
        }
      }
    }

    const routeSig = getRouteSignature(routeCoords);
    if (routeSig !== lastRouteSigRef.current) {
      lastRouteSigRef.current = routeSig;
      syncRouteSource(map, routeCoords);
    }

    const staticBoundsKey = validMarkers
      .filter((m) => m.kind !== 'driver')
      .map((m) => `${m.id}:${m.lat.toFixed(4)},${m.lng.toFixed(4)}`)
      .join('|');
    const routeKeyIfStatic = staticBoundsKey ? `${staticBoundsKey}#${routeSig}` : '';

    if (staticBoundsKey && routeKeyIfStatic !== lastStaticBoundsKeyRef.current) {
      lastStaticBoundsKeyRef.current = routeKeyIfStatic;
      if (!isFollowingRef.current) {
        const bounds = new maplibregl.LngLatBounds();
        validMarkers.forEach((m) => bounds.extend([m.lng, m.lat]));
        routeCoords.forEach(([lat, lng]) => bounds.extend([lng, lat]));
        if (!bounds.isEmpty()) {
          map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 450 });
        }
      } else {
        const driver = validMarkers.find((m) => m.kind === 'driver');
        if (driver) {
          map.easeTo({
            center: [driver.lng, driver.lat],
            zoom: Math.max(map.getZoom(), 16),
            duration: 450,
          });
        }
      }
    } else if (driverMoved && isFollowingRef.current && !userDraggedMapRef.current) {
      map.easeTo({
        center: [driverMoved.lng, driverMoved.lat],
        pitch: is3DRef.current ? 55 : map.getPitch(),
        bearing:
          is3DRef.current && driverMoved.heading !== null
            ? driverMoved.heading
            : map.getBearing(),
        duration: 450,
      });
    } else if (
      validMarkers.length === 1 &&
      validMarkers[0].kind === 'driver' &&
      routeCoords.length === 0 &&
      !userDraggedMapRef.current
    ) {
      const single = validMarkers[0];
      const isBahiaFallback =
        Math.abs(single.lat - BAHIA_DEFAULT_COORDS.lat) < 0.001 &&
        Math.abs(single.lng - BAHIA_DEFAULT_COORDS.lng) < 0.001;
      if (!isBahiaFallback && !gpsFocusedOnceRef.current) {
        gpsFocusedOnceRef.current = true;
        map.easeTo({ center: [single.lng, single.lat], zoom: 16, duration: 450 });
      } else if (isFollowingRef.current || !isBahiaFallback) {
        map.easeTo({ center: [single.lng, single.lat], duration: 450 });
      }
    }
  }, [markers, routeCoords, animateMarkerPosition, syncRouteSource]);

  const handleRecenterMyLocation = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const map = mapRef.current;
    if (!map || locatingGps) return;
    setLocatingGps(true);
    userDraggedMapRef.current = false;

    if (showFollowButton) {
      setIsFollowingVehicle(true);
    }

    const driverMarker = markers.find((m) => m.kind === 'driver');
    if (
      driverMarker &&
      showFollowButton &&
      !(
        Math.abs(driverMarker.lat - BAHIA_DEFAULT_COORDS.lat) < 0.001 &&
        Math.abs(driverMarker.lng - BAHIA_DEFAULT_COORDS.lng) < 0.001
      )
    ) {
      map.easeTo({
        center: [driverMarker.lng, driverMarker.lat],
        zoom: Math.max(map.getZoom(), 16),
        pitch: is3DRef.current ? 55 : 0,
        bearing:
          is3DRef.current && Number.isFinite(driverMarker.heading)
            ? Number(driverMarker.heading)
            : 0,
        duration: 450,
      });
    }

    const coords = await getFastCurrentPosition({ timeoutMs: 6000, maximumAgeMs: 25000 });
    if (coords && mapRef.current) {
      const hasDriverPin = markers.some((m) => m.kind === 'driver');
      if (!hasDriverPin) {
        upsertUserGpsDot(mapRef.current, coords.lat, coords.lng);
      }
      gpsFocusedOnceRef.current = true;
      mapRef.current.easeTo({
        center: [coords.lng, coords.lat],
        zoom: 16,
        duration: 450,
      });
      setGpsToast('');
    } else if (mapRef.current && !driverMarker) {
      mapRef.current.easeTo({
        center: [BAHIA_DEFAULT_COORDS.lng, BAHIA_DEFAULT_COORDS.lat],
        zoom: 14,
        duration: 450,
      });
      setGpsToast('GPS indisponível — exibindo Alagoinhas, BA');
      window.setTimeout(() => setGpsToast(''), 3500);
    }

    setLocatingGps(false);
  };

  const activateInternalDriverNav = (e: React.MouseEvent) => {
    e.stopPropagation();
    userDraggedMapRef.current = false;
    setIsFollowingVehicle(true);
    setIs3D(true);
    const map = mapRef.current;
    const driver = markers.find((m) => m.kind === 'driver');
    if (map && driver) {
      map.easeTo({
        center: [driver.lng, driver.lat],
        zoom: 17,
        pitch: 55,
        bearing: Number.isFinite(driver.heading) ? Number(driver.heading) : 0,
        duration: 500,
      });
    }
  };

  const toggleEconomy = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onToggleEconomyMode) {
      onToggleEconomyMode();
    } else {
      setInternalEconomy((prev) => !prev);
    }
  };

  const hasValidNavTarget =
    navigationTarget &&
    Number.isFinite(navigationTarget.lat) &&
    Number.isFinite(navigationTarget.lng) &&
    (Math.abs(navigationTarget.lat) > 0.0001 || Math.abs(navigationTarget.lng) > 0.0001);

  return (
    <div
      className={
        isEconomyActive
          ? 'fixed inset-0 z-[1050] bg-black flex flex-col'
          : `isolate relative z-0 w-full max-w-full min-w-0 overflow-hidden ${
              borderless
                ? 'rounded-none border-0'
                : 'rounded-2xl border border-[#E5E7EB] dark:border-zinc-700'
            } ${heightClass}`
      }
    >
      <div
        ref={containerRef}
        className={`h-full w-full max-w-full ${isEconomyActive ? 'driver-economy-dim flex-1' : ''}`}
      />

      {/* Barra superior direita: 2D/3D, Satélite/Ruas, Modo Economia */}
      {!hideControls && (
        <div className="absolute top-3 right-3 z-[400] flex flex-wrap items-center justify-end gap-1.5 max-w-[calc(100%-4rem)]">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIs3D((prev) => !prev);
            }}
            className={`inline-flex min-h-[34px] items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold shadow-lg backdrop-blur-md transition-colors whitespace-nowrap ${
              is3D
                ? 'border-emerald-400/50 bg-emerald-600/95 text-white'
                : 'border-white/25 bg-zinc-950/90 text-white hover:bg-zinc-900'
            }`}
            title="Alternar visão 2D e 3D inclinada"
          >
            <Box className="h-3.5 w-3.5 shrink-0" />
            <span>{is3D ? '3D' : '2D'}</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLayerMode((prev) => (prev === 'satellite' ? 'streets' : 'satellite'));
            }}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/25 bg-zinc-950/90 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg backdrop-blur-md hover:bg-zinc-900 transition-colors whitespace-nowrap"
            title="Alternar camada do mapa"
          >
            {layerMode === 'satellite' ? (
              <>
                <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="hidden sm:inline">Satélite + Ruas</span>
                <span className="sm:hidden">Satélite</span>
              </>
            ) : (
              <>
                <MapIcon className="h-3.5 w-3.5 shrink-0 text-white" />
                <span>Ruas</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={toggleEconomy}
            className={`inline-flex min-h-[34px] items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold shadow-lg backdrop-blur-md transition-colors whitespace-nowrap ${
              isEconomyActive
                ? 'border-amber-400/60 bg-amber-500 text-zinc-950'
                : 'border-white/25 bg-zinc-950/90 text-zinc-200 hover:bg-zinc-900'
            }`}
            title="Modo Economia: tela cheia escura com acesso rápido"
          >
            {isEconomyActive ? (
              <>
                <Minimize2 className="h-3.5 w-3.5 shrink-0" />
                <span>Sair Economia</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="hidden sm:inline">Economia</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Ações extras exibidas em Modo Economia (ex: encerramento rápido / alertas) */}
      {isEconomyActive && economyOverlayActions && (
        <div className="pointer-events-auto absolute top-14 left-3 right-3 z-[410] flex flex-wrap items-center justify-between gap-2">
          {economyOverlayActions}
        </div>
      )}

      {/* Controles inferiores: Mapa do Driver, Waze, Google Maps + Localização */}
      {!hideControls && (
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 z-[400] flex flex-col gap-1.5">
          {(weakSignalWarning || gpsToast) && (
            <div className="self-start max-w-full rounded-lg bg-zinc-950/90 px-2.5 py-1 text-[11px] font-medium text-amber-300 border border-amber-500/30 shadow break-words">
              {gpsToast || 'Sinal fraco: mapa em carregamento parcial'}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-1.5 w-full">
            {hasValidNavTarget && navigationTarget ? (
              <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 max-w-full">
                <button
                  type="button"
                  onClick={activateInternalDriverNav}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-red-400/40 bg-[#D61F1F] px-2.5 py-1 text-[11px] font-bold text-white shadow-lg hover:bg-red-700 transition-colors whitespace-nowrap"
                  title="Seguir rota no Mapa 3D do Driver"
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span>Mapa do Driver</span>
                </button>
                <a
                  href={buildWazeUrl(navigationTarget.lat, navigationTarget.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-white/25 bg-zinc-950/90 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg backdrop-blur-md hover:bg-zinc-900 transition-colors whitespace-nowrap"
                  title={`Abrir ${navigationTarget.label || 'destino'} no Waze`}
                >
                  <Navigation className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Waze</span>
                </a>
                <a
                  href={buildGoogleMapsUrl(navigationTarget.lat, navigationTarget.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-white/25 bg-zinc-950/90 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg backdrop-blur-md hover:bg-zinc-900 transition-colors whitespace-nowrap"
                  title={`Abrir ${navigationTarget.label || 'destino'} no Google Maps`}
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>Google Maps</span>
                </a>
              </div>
            ) : (
              <span />
            )}

            {!hideLocationButton && (
              <button
                type="button"
                onClick={(e) => void handleRecenterMyLocation(e)}
                disabled={locatingGps}
                className={`pointer-events-auto ml-auto inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-xl px-2.5 sm:px-3 py-1 text-[11px] font-semibold shadow-lg backdrop-blur-md transition-colors disabled:opacity-70 whitespace-nowrap ${
                  showFollowButton && isFollowingVehicle
                    ? 'border border-emerald-400/50 bg-emerald-600/95 text-white hover:bg-emerald-500'
                    : 'border border-[#E5E7EB] dark:border-white/20 bg-white/95 dark:bg-zinc-950/90 text-zinc-950 dark:text-white hover:bg-zinc-100 dark:hover:bg-zinc-900'
                }`}
                title="Centralizar localização"
              >
                {locatingGps ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-current" />
                ) : (
                  <LocateFixed
                    className={`h-3.5 w-3.5 shrink-0 ${
                      showFollowButton && isFollowingVehicle
                        ? 'text-white'
                        : 'text-[#16A34A] dark:text-emerald-400'
                    }`}
                  />
                )}
                <span className="truncate">
                  {showFollowButton ? 'Centralizar em Mim' : 'Minha Localização'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
