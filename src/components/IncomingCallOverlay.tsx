import React, { useMemo } from 'react';
import { Calendar, MapPin, PhoneCall, Star } from 'lucide-react';
import { CALL_RING_SECONDS } from '../hooks/useDriverCallEngine';
import { BRAND_EMBLEM_URL, BRAND_NAME } from '../lib/brand';
import { formatCurrency, haversineKm } from '../lib/geo';
import { getInitials } from '../lib/imageUtils';
import type { NavIconPreference, Ride } from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import { LeafletMap, type MapMarkerItem } from './LeafletMap';

interface IncomingCallOverlayProps {
  incomingRide: Ride;
  incomingRouteCoords: [number, number][];
  driverCoords: { lat: number; lng: number };
  driverHeading: number | null;
  navIconPref: NavIconPreference;
  callSecondsLeft: number;
  callCycleCount: number;
  busyRideId: string | null;
  onAccept: (ride: Ride) => Promise<void>;
  onDecline: (ride: Ride) => void;
}

export const IncomingCallOverlay: React.FC<IncomingCallOverlayProps> = ({
  incomingRide,
  incomingRouteCoords,
  driverCoords,
  driverHeading,
  navIconPref,
  callSecondsLeft,
  callCycleCount,
  busyRideId,
  onAccept,
  onDecline,
}) => {
  const incomingMarkers: MapMarkerItem[] = useMemo(() => {
    const list: MapMarkerItem[] = [
      {
        id: 'me',
        lat: driverCoords.lat,
        lng: driverCoords.lng,
        label: 'Sua posição atual',
        kind: 'driver',
        heading: driverHeading,
        iconModel: navIconPref.model,
        iconColor: navIconPref.color,
      },
    ];
    if (
      Number.isFinite(incomingRide.originLat) &&
      Number.isFinite(incomingRide.originLng)
    ) {
      list.push({
        id: 'origin',
        lat: incomingRide.originLat,
        lng: incomingRide.originLng,
        label: `Embarque: ${incomingRide.originAddress}`,
        kind: 'origin',
      });
    }
    (incomingRide.stops || []).forEach((st, idx) => {
      list.push({
        id: `stop-${st.id || idx}`,
        lat: st.lat,
        lng: st.lng,
        label: `Parada ${idx + 1}: ${st.address}`,
        kind: 'stop',
        stopOrder: idx + 1,
      });
    });
    if (
      Number.isFinite(incomingRide.destLat) &&
      Number.isFinite(incomingRide.destLng)
    ) {
      list.push({
        id: 'dest',
        lat: incomingRide.destLat,
        lng: incomingRide.destLng,
        label: `Destino: ${incomingRide.destAddress}`,
        kind: 'dest',
      });
    }
    return list;
  }, [
    incomingRide,
    driverCoords.lat,
    driverCoords.lng,
    driverHeading,
    navIconPref.model,
    navIconPref.color,
  ]);

  const incomingPickupKm = useMemo(() => {
    if (
      !Number.isFinite(incomingRide.originLat) ||
      !Number.isFinite(incomingRide.originLng)
    ) {
      return null;
    }
    return Number(
      haversineKm(
        driverCoords.lat,
        driverCoords.lng,
        incomingRide.originLat,
        incomingRide.originLng
      ).toFixed(1)
    );
  }, [incomingRide.originLat, incomingRide.originLng, driverCoords.lat, driverCoords.lng]);

  const incomingFarePerKm = useMemo(() => {
    if (!Number.isFinite(incomingRide.distanceKm) || incomingRide.distanceKm <= 0) {
      return null;
    }
    return incomingRide.estimatedFare / incomingRide.distanceKm;
  }, [incomingRide.estimatedFare, incomingRide.distanceKm]);

  const totalCombined =
    incomingRide.estimatedFare + (incomingRide.pendingDebtAmount || 0);
  const ratingText = Number(incomingRide.passengerRatingAvg ?? 5.0).toFixed(1);

  return (
    <div className="fixed inset-0 z-[1100] h-dvh w-full overflow-hidden overscroll-contain bg-white text-black dark:bg-black dark:text-white flex flex-col landscape:grid landscape:grid-cols-12 landscape:grid-rows-[auto_1fr] lg:grid lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
      {/* Cabeçalho da chamada + Valor + R$/km + temporizador 30s */}
      <div className="shrink-0 border-b border-zinc-200 dark:border-zinc-700 bg-white dark:bg-black px-3.5 sm:px-5 pt-safe py-3 space-y-2.5 landscape:col-start-8 landscape:col-span-5 lg:col-start-9 lg:col-span-4 landscape:row-start-1 lg:row-start-1 landscape:border-l lg:border-l">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-600 text-white animate-pulse">
                <PhoneCall className="h-5 w-5" />
              </div>
              <img
                src={BRAND_EMBLEM_URL}
                alt={BRAND_NAME}
                referrerPolicy="no-referrer"
                className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full object-cover border border-white dark:border-black bg-black"
              />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-xl font-extrabold text-black dark:text-white truncate">
                Nova Corrida Chamando
              </h3>
              <p className="text-xs sm:text-sm font-bold text-zinc-800 dark:text-white tabular-nums break-words">
                {incomingRide.distanceKm.toFixed(1)} km · {incomingRide.durationMin} min
                {incomingPickupKm !== null ? ` · Embarque a ${incomingPickupKm.toFixed(1)} km` : ''}
                {(incomingRide.stops?.length || 0) > 0
                  ? ` · ${incomingRide.stops!.length} parada(s)`
                  : ''}
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-3xl sm:text-4xl font-black tracking-tight text-emerald-600 dark:text-emerald-300 tabular-nums leading-none">
              {formatCurrency(totalCombined)}
            </div>
            {(incomingRide.pendingDebtAmount || 0) > 0 && (
              <div className="mt-0.5 text-[11px] font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                Corrida {formatCurrency(incomingRide.estimatedFare)} + Pend.{' '}
                {formatCurrency(incomingRide.pendingDebtAmount || 0)}
              </div>
            )}
            <div className="mt-1 text-sm sm:text-base font-extrabold text-black dark:text-white tabular-nums">
              {incomingFarePerKm !== null ? `${formatCurrency(incomingFarePerKm)}/km · ` : ''}
              <span className="uppercase">{incomingRide.paymentMethod}</span>
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs sm:text-sm font-bold text-black dark:text-white">
            <span>
              {callCycleCount > 1
                ? `Chamada repetida (#${callCycleCount})`
                : 'Tocando chamada para motoristas'}
            </span>
            <span className="text-sm sm:text-base font-mono font-black text-emerald-600 dark:text-emerald-300 tabular-nums">
              {callSecondsLeft}s
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-1000 ease-linear"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(100, (callSecondsLeft / CALL_RING_SECONDS) * 100)
                )}%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Mapa MapLibre em Tela Cheia com Embarque (E), Paradas, Destino (D) e Rota */}
      <div className="relative flex-1 min-h-[160px] w-full bg-zinc-100 dark:bg-black landscape:col-start-1 landscape:col-span-7 lg:col-start-1 lg:col-span-8 landscape:row-start-1 landscape:row-span-2 lg:row-start-1 lg:row-span-2 landscape:h-full lg:h-full">
        <div className="absolute inset-0">
          <ErrorBoundary fallbackTitle="Mapa da chamada indisponível" compact>
            <LeafletMap
              markers={incomingMarkers}
              routeCoords={incomingRouteCoords}
              autoCenterOnUser={false}
              borderless
              hideLocationButton
              heightClass="h-full w-full"
            />
          </ErrorBoundary>
        </div>
      </div>

      {/* Foto Grande do Passageiro (96x96 / 112x112px com fallback de iniciais) + Dados + Botões */}
      <div className="shrink-0 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-black px-3.5 sm:px-5 py-3 pb-safe flex flex-col justify-between gap-3 landscape:col-start-8 landscape:col-span-5 lg:col-start-9 lg:col-span-4 landscape:row-start-2 lg:row-start-2 landscape:border-t-0 lg:border-t-0 landscape:border-l lg:border-l landscape:overflow-y-auto lg:overflow-y-auto">
        <div className="space-y-3 rounded-2xl bg-[#F6F6F6] dark:bg-black p-3.5 sm:p-4 border border-zinc-300 dark:border-white/30 max-h-[36dvh] landscape:max-h-none lg:max-h-none overflow-y-auto overscroll-contain">
          <div className="flex items-center gap-3.5 min-w-0">
            {incomingRide.passengerPhotoUrl ? (
              <img
                src={incomingRide.passengerPhotoUrl}
                alt={`Foto de ${incomingRide.passengerName}`}
                className="h-24 w-24 sm:h-28 sm:w-28 rounded-2xl object-cover border-2 border-emerald-500 bg-zinc-900 shrink-0 shadow-md"
              />
            ) : (
              <div className="flex h-24 w-24 sm:h-28 sm:w-28 shrink-0 items-center justify-center rounded-2xl border-2 border-emerald-500 bg-zinc-800 text-2xl sm:text-3xl font-black text-white shadow-md">
                {getInitials(incomingRide.passengerName)}
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                Passageiro
              </div>
              <div className="text-lg sm:text-xl font-black text-black dark:text-white leading-tight break-words">
                {incomingRide.passengerName}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-zinc-700 dark:text-zinc-200">
                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-300">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  {ratingText}
                </span>
                {incomingRide.passengerRegisteredAt && (
                  <span className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-300">
                    <Calendar className="h-3.5 w-3.5" />
                    Desde {incomingRide.passengerRegisteredAt}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-xs font-extrabold tracking-wider text-[#16A34A] dark:text-emerald-300">
              EMBARQUE
            </div>
            <div className="text-sm sm:text-base font-bold leading-snug text-black dark:text-white break-words">
              {incomingRide.originAddress}
            </div>
          </div>

          {(incomingRide.stops || []).map((st, idx) => (
            <div key={st.id || idx} className="min-w-0">
              <div className="inline-flex items-center gap-1 text-xs font-extrabold tracking-wider text-amber-600 dark:text-amber-300">
                <MapPin className="h-3 w-3" /> PARADA {idx + 1}
              </div>
              <div className="text-xs sm:text-sm font-semibold leading-snug text-black dark:text-white break-words">
                {st.address}
              </div>
            </div>
          ))}

          <div className="min-w-0">
            <div className="text-xs font-extrabold tracking-wider text-[#D61F1F] dark:text-red-300">
              DESTINO
            </div>
            <div className="text-sm sm:text-base font-bold leading-snug text-black dark:text-white break-words">
              {incomingRide.destAddress}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onDecline(incomingRide)}
            className="min-h-[54px] rounded-xl border-2 border-zinc-400 dark:border-white/50 bg-zinc-100 dark:bg-black text-base font-extrabold text-black dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-900"
          >
            Recusar
          </button>
          <button
            type="button"
            disabled={busyRideId === incomingRide.id}
            onClick={() => void onAccept(incomingRide)}
            className="min-h-[54px] rounded-xl bg-emerald-600 text-base font-extrabold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50"
          >
            {busyRideId === incomingRide.id ? 'Abrindo...' : 'Aceitar Corrida'}
          </button>
        </div>
      </div>
    </div>
  );
};
