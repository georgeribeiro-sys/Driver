import type { GeoSuggestion } from '../types';

// Centro padrão na Bahia (Alagoinhas, BA) para fallback quando o GPS demorar ou for negado
export const BAHIA_DEFAULT_COORDS = {
  lat: -12.1359,
  lng: -38.4192,
} as const;

export const BAHIA_DEFAULT_CENTER: [number, number] = [
  BAHIA_DEFAULT_COORDS.lat,
  BAHIA_DEFAULT_COORDS.lng,
];

/**
 * Solicita a localização atual com timeout curto e aceitação de cache recente
 * para centralizar o mapa rapidamente sem travar a interface.
 */
export function getFastCurrentPosition(options?: {
  timeoutMs?: number;
  maximumAgeMs?: number;
}): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return Promise.resolve(null);
  }
  const timeout = options?.timeoutMs ?? 5000;
  const maximumAge = options?.maximumAgeMs ?? 60000;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (coords: { lat: number; lng: number } | null) => {
      if (settled) return;
      settled = true;
      resolve(coords);
    };

    const hardTimer = window.setTimeout(() => finish(null), timeout + 400);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(hardTimer);
        const { latitude, longitude } = pos.coords;
        if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
          finish({ lat: latitude, lng: longitude });
        } else {
          finish(null);
        }
      },
      () => {
        window.clearTimeout(hardTimer);
        finish(null);
      },
      {
        enableHighAccuracy: true,
        timeout,
        maximumAge,
      }
    );
  });
}

export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return Number((distanceMeters(lat1, lng1, lat2, lng2) / 1000).toFixed(2));
}

// Calcula o ângulo de direção (azimute 0..360°) entre duas coordenadas para rotacionar o veículo
export function computeBearingDeg(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export async function searchAddresses(query: string): Promise<GeoSuggestion[]> {
  const clean = query.trim();
  if (clean.length < 3) return [];
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      clean
    )}&countrycodes=br&limit=5&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        'Accept-Language': 'pt-BR',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
    }>;
    return data.map((item) => ({
      displayName: item.display_name,
      lat: parseFloat(item.lat),
      lng: parseFloat(item.lon),
    }));
  } catch {
    return [];
  }
}

export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18`;
    const res = await fetch(url, {
      headers: {
        'Accept-Language': 'pt-BR',
      },
    });
    if (!res.ok) return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const data = (await res.json()) as { display_name?: string };
    return data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}

export interface RouteResult {
  distanceKm: number;
  durationMin: number;
  coordinates: [number, number][];
  source: 'osrm' | 'haversine';
}

export async function calculateRoute(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  stops: Array<{ lat: number; lng: number }> = []
): Promise<RouteResult> {
  const validStops = stops.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && (Math.abs(s.lat) > 0.0001 || Math.abs(s.lng) > 0.0001)
  );
  const waypoints = [origin, ...validStops, dest];

  try {
    const coordStr = waypoints.map((pt) => `${pt.lng},${pt.lat}`).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const json = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry?: { coordinates: [number, number][] };
        }>;
      };
      const route = json.routes?.[0];
      if (route) {
        const coords: [number, number][] = (route.geometry?.coordinates || []).map(
          ([lng, lat]) => [lat, lng]
        );
        return {
          distanceKm: Number((route.distance / 1000).toFixed(2)),
          durationMin: Math.max(1, Math.round(route.duration / 60)),
          coordinates:
            coords.length >= 2
              ? coords
              : waypoints.map((p) => [p.lat, p.lng] as [number, number]),
          source: 'osrm',
        };
      }
    }
  } catch {
    // Fallback automático para Haversine multi-trecho
  }

  let totalKm = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    totalKm += haversineKm(
      waypoints[i].lat,
      waypoints[i].lng,
      waypoints[i + 1].lat,
      waypoints[i + 1].lng
    );
  }
  const roadEstimateKm = Number((totalKm * 1.25).toFixed(2));
  const durationMin = Math.max(2, Math.round((roadEstimateKm / 28) * 60));
  return {
    distanceKm: roadEstimateKm,
    durationMin,
    coordinates: waypoints.map((p) => [p.lat, p.lng] as [number, number]),
    source: 'haversine',
  };
}

export function parseBrDecimal(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, raw) : 0;
  if (!raw) return 0;
  const normalized = String(raw).trim().replace(/\s+/g, '').replace(',', '.');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : 0;
}

export function computeRideFare(params: {
  baseFare: number;
  perKm: number;
  perMin: number;
  minFare: number;
  distanceKm: number;
  movingMin: number;
  stoppedOpenRideMin?: number;
  stopsCount?: number;
  tollAmount?: number;
}): {
  baseComponent: number;
  extraStopsFee: number;
  distanceComponent: number;
  timeComponent: number;
  tollAmount: number;
  total: number;
} {
  const totalMinutes = Math.max(0, params.movingMin) + Math.max(0, params.stoppedOpenRideMin || 0);
  const baseComponent = Math.max(0, params.baseFare);
  const extraStopsFee = Math.max(0, params.stopsCount || 0) * (baseComponent * 1.1);
  const distanceComponent = Math.max(0, params.distanceKm) * Math.max(0, params.perKm);
  const timeComponent = totalMinutes * Math.max(0, params.perMin);
  const tollAmount = Math.max(0, params.tollAmount || 0);
  const rawRide = Math.max(
    params.minFare,
    baseComponent + extraStopsFee + distanceComponent + timeComponent
  );
  const total = Number((rawRide + tollAmount).toFixed(2));
  return {
    baseComponent,
    extraStopsFee: Number(extraStopsFee.toFixed(2)),
    distanceComponent: Number(distanceComponent.toFixed(2)),
    timeComponent: Number(timeComponent.toFixed(2)),
    tollAmount: Number(tollAmount.toFixed(2)),
    total,
  };
}

export function buildWhatsAppUrl(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '');
  const brPhone = digits.length >= 10 && !digits.startsWith('55') ? `55${digits}` : digits;
  const base = brPhone ? `https://wa.me/${brPhone}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(text)}`;
}

export function buildWazeUrl(lat: number, lng: number): string {
  return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
}

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

