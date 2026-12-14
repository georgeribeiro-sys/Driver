import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Lock,
  MapPin,
  Navigation,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Route,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  BAHIA_DEFAULT_COORDS,
  calculateRoute,
  computeBearingDeg,
  computeRideFare,
  distanceMeters,
  formatCurrency,
  getFastCurrentPosition,
  parseBrDecimal,
  reverseGeocode,
} from '../lib/geo';
import { isRideAuditLocked } from '../lib/cloudCleanup';
import { lookupClientProfileByPhone } from '../lib/clientLookup';
import { getInitials } from '../lib/imageUtils';
import type {
  ClientProfile,
  DriverTransferRecord,
  FarePreset,
  GeoSuggestion,
  NavIconPreference,
  PaymentMethod,
  ReceiptRecord,
  Ride,
  RideType,
} from '../types';
import { AddressAutocomplete } from './AddressAutocomplete';
import { ErrorBoundary } from './ErrorBoundary';
import {
  LeafletMap,
  type MapMarkerItem,
  type NavigationTarget,
} from './LeafletMap';
import { NavIconSvg } from './NavIconCustomizerModal';

interface LivreTabProps {
  presets: FarePreset[];
  driverUid: string | null;
  driverName: string;
  centralFeePercent: number;
  scheduledRides: Ride[];
  activeTransfers?: DriverTransferRecord[];
  navIconPref: NavIconPreference;
  onOpenIconCustomizer: () => void;
  onCreateManualRide: (ride: Omit<Ride, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onSaveReceipt: (receipt: Omit<ReceiptRecord, 'id' | 'createdAt'>) => Promise<void>;
  onUpdateScheduledRide?: (rideId: string, patch: Partial<Ride>) => Promise<void>;
  onDeleteScheduledRide?: (rideId: string) => Promise<void>;
  onClearAllScheduledRides?: () => Promise<
    { deletedCount: number; skippedLockedCount: number } | void
  >;
}

export const LivreTab: React.FC<LivreTabProps> = ({
  presets,
  driverUid,
  driverName,
  centralFeePercent,
  scheduledRides,
  activeTransfers = [],
  navIconPref,
  onOpenIconCustomizer,
  onCreateManualRide,
  onSaveReceipt,
  onUpdateScheduledRide,
  onDeleteScheduledRide,
  onClearAllScheduledRides,
}) => {
  const [selectedPresetId, setSelectedPresetId] = useState(presets[0]?.id || 'urbano');
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [stoppedSec, setStoppedSec] = useState(0);
  const [distanceKm, setDistanceKm] = useState(0);
  const [taximeterTollInput, setTaximeterTollInput] = useState('');
  const [economyMode, setEconomyMode] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('Pronto para iniciar');

  // Estado de navegação ao vivo no mapa do taxímetro
  const [driverCoords, setDriverCoords] = useState<{ lat: number; lng: number }>(
    BAHIA_DEFAULT_COORDS
  );
  const [driverHeading, setDriverHeading] = useState<number | null>(null);
  const [trailCoords, setTrailCoords] = useState<[number, number][]>([]);
  const [taximeterDestText, setTaximeterDestText] = useState('');
  const [taximeterDestCoord, setTaximeterDestCoord] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [pickingDestOnMap, setPickingDestOnMap] = useState(false);
  const [destRouteCoords, setDestRouteCoords] = useState<[number, number][]>([]);
  const [remainingKm, setRemainingKm] = useState<number | null>(null);
  const [etaMin, setEtaMin] = useState<number | null>(null);
  const [followSignal, setFollowSignal] = useState(0);

  const lastPosRef = useRef<{ lat: number; lng: number; time: number } | null>(null);
  const lastMoveAtRef = useRef<number>(Date.now());
  const watchIdRef = useRef<number | null>(null);
  const mapCardRef = useRef<HTMLDivElement | null>(null);
  const lastRouteCalcRef = useRef<{
    lat: number;
    lng: number;
    destKey: string;
    time: number;
  } | null>(null);

  // Registro avulso / agendamento / recorrente
  const [rideType, setRideType] = useState<RideType>('avulsa');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [matchedClient, setMatchedClient] = useState<ClientProfile | null>(null);
  const [originAddress, setOriginAddress] = useState('');
  const [destAddress, setDestAddress] = useState('');
  const [manualFare, setManualFare] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [scheduledAt, setScheduledAt] = useState('');
  const [recurrence, setRecurrence] = useState('Seg a Sex');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  // Edição e exclusão (individual e em lote) de agendamentos
  const [editingScheduledRide, setEditingScheduledRide] = useState<Ride | null>(null);
  const [editPassengerName, setEditPassengerName] = useState('');
  const [editPassengerPhone, setEditPassengerPhone] = useState('');
  const [editOrigin, setEditOrigin] = useState('');
  const [editDest, setEditDest] = useState('');
  const [editFare, setEditFare] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingScheduledBusy, setClearingScheduledBusy] = useState(false);
  const [deletingScheduledRide, setDeletingScheduledRide] = useState<Ride | null>(null);
  const [deletingScheduledBusy, setDeletingScheduledBusy] = useState(false);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || presets[0],
    [presets, selectedPresetId]
  );

  const taximeterToll = useMemo(
    () => parseBrDecimal(taximeterTollInput),
    [taximeterTollInput]
  );

  const taximeterFare = useMemo(() => {
    if (!activePreset || (!running && elapsedSec === 0 && distanceKm === 0)) {
      return 0;
    }
    const movingSec = Math.max(0, elapsedSec - stoppedSec);
    return computeRideFare({
      baseFare: activePreset.baseFare,
      perKm: activePreset.perKm,
      perMin: activePreset.perMin,
      minFare: activePreset.minFare,
      distanceKm,
      movingMin: movingSec / 60,
      stoppedOpenRideMin: stoppedSec / 60,
      tollAmount: taximeterToll,
    }).total;
  }, [activePreset, running, distanceKm, elapsedSec, stoppedSec, taximeterToll]);

  // Busca automática por telefone com debounce de 400ms
  useEffect(() => {
    const digits = clientPhone.replace(/\D/g, '');
    if (digits.length < 8) {
      setMatchedClient(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void lookupClientProfileByPhone(clientPhone, driverUid || undefined).then(
        (profile) => {
          if (cancelled) return;
          setMatchedClient(profile);
          if (profile && !clientName.trim()) {
            setClientName(profile.name);
          }
        }
      );
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [clientPhone, driverUid]);

  // Foco inicial na posição atual ao abrir a aba Livre (com fallback na Bahia)
  useEffect(() => {
    let cancelled = false;
    void getFastCurrentPosition({ timeoutMs: 4500, maximumAgeMs: 60000 }).then(
      (coords) => {
        if (cancelled || !coords) return;
        setDriverCoords(coords);
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Cronômetro + tempo parado + watchPosition com filtro controlado (~12m ou ~3.5s) e rastro/heading
  useEffect(() => {
    if (!running) {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    lastMoveAtRef.current = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
      if (Date.now() - lastMoveAtRef.current >= 8000) {
        setStoppedSec((prev) => prev + 1);
      }
    }, 1000);

    if ('geolocation' in navigator) {
      setGpsStatus('Navegação e GPS ativos em tempo real');
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const { latitude, longitude, heading } = pos.coords;
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

          const current = { lat: latitude, lng: longitude };
          const now = Date.now();
          const prev = lastPosRef.current;

          if (!prev) {
            lastPosRef.current = { ...current, time: now };
            lastMoveAtRef.current = now;
            setDriverCoords(current);
            if (typeof heading === 'number' && Number.isFinite(heading) && heading >= 0) {
              setDriverHeading(heading);
            }
            setTrailCoords((t) => (t.length === 0 ? [[current.lat, current.lng]] : t));
            return;
          }

          const deltaM = distanceMeters(prev.lat, prev.lng, current.lat, current.lng);
          const elapsedMs = now - prev.time;

          // Filtra ruído GPS pequeno (< 12m) ou saltos irreais (> 2km), permitindo tick suave a cada ~3.5s se >= 5m
          const validMove =
            deltaM < 2000 &&
            (deltaM >= 12 || (elapsedMs >= 3500 && deltaM >= 5));

          if (validMove) {
            const nextHeading =
              typeof heading === 'number' && Number.isFinite(heading) && heading >= 0
                ? heading
                : computeBearingDeg(prev, current);

            lastPosRef.current = { ...current, time: now };
            lastMoveAtRef.current = now;
            setDriverCoords(current);
            setDriverHeading(nextHeading);
            setDistanceKm((d) => Number((d + deltaM / 1000).toFixed(2)));
            setTrailCoords((t) => [...t, [current.lat, current.lng]]);
          }
        },
        () => {
          setGpsStatus('GPS indisponível — cronômetro ativo');
        },
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
      );
    }

    return () => {
      window.clearInterval(timer);
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [running]);

  // Calcula rota preta + ETA + distância restante quando houver destino fixo na corrida livre
  useEffect(() => {
    if (!taximeterDestCoord) {
      setDestRouteCoords([]);
      setRemainingKm(null);
      setEtaMin(null);
      lastRouteCalcRef.current = null;
      return;
    }

    const directM = distanceMeters(
      driverCoords.lat,
      driverCoords.lng,
      taximeterDestCoord.lat,
      taximeterDestCoord.lng
    );
    const approxRoadKm = Number(((directM * 1.2) / 1000).toFixed(1));
    setRemainingKm(approxRoadKm);
    setEtaMin(Math.max(1, Math.round((approxRoadKm / 30) * 60)));

    const destKey = `${taximeterDestCoord.lat.toFixed(5)},${taximeterDestCoord.lng.toFixed(5)}`;
    const lastCalc = lastRouteCalcRef.current;
    const now = Date.now();
    const movedSinceCalc = lastCalc
      ? distanceMeters(lastCalc.lat, lastCalc.lng, driverCoords.lat, driverCoords.lng)
      : 9999;

    if (
      lastCalc &&
      lastCalc.destKey === destKey &&
      (movedSinceCalc < 75 || now - lastCalc.time < 9000)
    ) {
      return;
    }

    lastRouteCalcRef.current = {
      lat: driverCoords.lat,
      lng: driverCoords.lng,
      destKey,
      time: now,
    };

    let cancelled = false;
    void calculateRoute(driverCoords, taximeterDestCoord).then((res) => {
      if (cancelled) return;
      setDestRouteCoords(res.coordinates);
      setRemainingKm(Number(res.distanceKm.toFixed(1)));
      setEtaMin(res.durationMin);
    });

    return () => {
      cancelled = true;
    };
  }, [
    driverCoords.lat,
    driverCoords.lng,
    taximeterDestCoord?.lat,
    taximeterDestCoord?.lng,
  ]);

  const handleToggleRunning = () => {
    const nextRunning = !running;
    setRunning(nextRunning);
    if (nextRunning) {
      setFollowSignal((s) => s + 1);
      if (trailCoords.length === 0) {
        setTrailCoords([[driverCoords.lat, driverCoords.lng]]);
      }
      window.requestAnimationFrame(() => {
        mapCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  };

  const handleMapClick = (lat: number, lng: number) => {
    if (!pickingDestOnMap) return;
    setPickingDestOnMap(false);
    setTaximeterDestCoord({ lat, lng });
    void reverseGeocode(lat, lng).then((addr) => {
      setTaximeterDestText(addr);
      if (!destAddress) setDestAddress(addr);
    });
  };

  const handleMarkerDragEnd = (id: string, lat: number, lng: number) => {
    if (id !== 'livre_dest') return;
    setTaximeterDestCoord({ lat, lng });
    void reverseGeocode(lat, lng).then((addr) => {
      setTaximeterDestText(addr);
    });
  };

  const mapMarkers: MapMarkerItem[] = useMemo(() => {
    const list: MapMarkerItem[] = [
      {
        id: 'driver',
        lat: driverCoords.lat,
        lng: driverCoords.lng,
        label: `Você (${driverName || 'Motorista'})`,
        kind: 'driver',
        heading: driverHeading,
        iconModel: navIconPref.model,
        iconColor: navIconPref.color,
      },
    ];
    if (trailCoords.length >= 1) {
      list.push({
        id: 'livre_origin',
        lat: trailCoords[0][0],
        lng: trailCoords[0][1],
        label: 'Início da corrida livre',
        kind: 'origin',
      });
    }
    if (taximeterDestCoord) {
      list.push({
        id: 'livre_dest',
        lat: taximeterDestCoord.lat,
        lng: taximeterDestCoord.lng,
        label: `Destino: ${taximeterDestText || 'Ponto selecionado'}`,
        kind: 'dest',
        draggable: true,
      });
    }
    return list;
  }, [
    driverCoords,
    driverHeading,
    driverName,
    trailCoords,
    taximeterDestCoord,
    taximeterDestText,
    navIconPref.model,
    navIconPref.color,
  ]);

  const activeRouteCoords = useMemo(() => {
    if (taximeterDestCoord && destRouteCoords.length >= 2) {
      return destRouteCoords;
    }
    if (trailCoords.length >= 2) {
      return trailCoords;
    }
    return [];
  }, [taximeterDestCoord, destRouteCoords, trailCoords]);

  const navTarget: NavigationTarget | null = useMemo(() => {
    if (!taximeterDestCoord) return null;
    return {
      lat: taximeterDestCoord.lat,
      lng: taximeterDestCoord.lng,
      label: taximeterDestText || 'Destino da corrida livre',
    };
  }, [taximeterDestCoord, taximeterDestText]);

  const formatTimer = (totalSec: number) => {
    const h = Math.floor(totalSec / 3600)
      .toString()
      .padStart(2, '0');
    const m = Math.floor((totalSec % 3600) / 60)
      .toString()
      .padStart(2, '0');
    const s = (totalSec % 60).toString().padStart(2, '0');
    return `${h}:${m}:${s}`;
  };

  const handleFinishTaximeter = async () => {
    setRunning(false);
    if (taximeterFare <= 0) {
      setFeedback('Inicie a corrida ou informe a distância antes de salvar o recibo.');
      return;
    }
    setSaving(true);
    setFeedback('');
    try {
      const feeAmount = Number(((taximeterFare * centralFeePercent) / 100).toFixed(2));
      const netAmount = Number((taximeterFare - feeAmount).toFixed(2));
      const today = new Date().toISOString().slice(0, 10);

      await onSaveReceipt({
        ownerUid: driverUid || 'local',
        rideId: null,
        clientName: clientName.trim() || 'Passageiro Avulso',
        clientPhone: clientPhone.trim(),
        originAddress: originAddress.trim() || 'Embarque via Corrida Avulso',
        destAddress:
          destAddress.trim() || taximeterDestText.trim() || 'Destino final',
        distanceKm: Math.max(0.5, distanceKm),
        durationMin: Math.max(1, Math.round(elapsedSec / 60)),
        stoppedOpenRideMin: Math.round(stoppedSec / 60),
        tollAmount: taximeterToll,
        fare: taximeterFare,
        paymentMethod,
        installments: 1,
        platformFeePercent: centralFeePercent,
        platformFeeAmount: feeAmount,
        netAmount,
        dateStr: today,
      });

      setElapsedSec(0);
      setStoppedSec(0);
      setDistanceKm(0);
      setTaximeterTollInput('');
      setTrailCoords([]);
      lastPosRef.current = null;
      setGpsStatus('Corrida avulso encerrada e recibo salvo!');
      setFeedback('Corrida avulso registrada nos Recibos.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Erro ao registrar corrida avulso.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRegisterQuickRide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!originAddress.trim() || !destAddress.trim()) {
      setFeedback('Informe origem e destino para registrar.');
      return;
    }
    setSaving(true);
    setFeedback('');
    try {
      const fareNum = parseFloat(manualFare) || taximeterFare || activePreset.minFare;
      const isInstantAvulsa = rideType === 'avulsa';

      const currentPos = await getFastCurrentPosition({
        timeoutMs: 2500,
        maximumAgeMs: 120000,
      });
      const baseLat = currentPos?.lat ?? BAHIA_DEFAULT_COORDS.lat;
      const baseLng = currentPos?.lng ?? BAHIA_DEFAULT_COORDS.lng;

      await onCreateManualRide({
        passengerUid: driverUid || 'local',
        passengerName: clientName.trim() || 'Cliente Particular',
        passengerPhone: clientPhone.trim() || '',
        driverUid: driverUid || 'local',
        driverName,
        driverVehicle: 'Veículo Particular',
        driverLat: baseLat,
        driverLng: baseLng,
        originAddress: originAddress.trim(),
        originLat: baseLat,
        originLng: baseLng,
        destAddress: destAddress.trim(),
        destLat: taximeterDestCoord?.lat ?? Number((baseLat - 0.008).toFixed(5)),
        destLng: taximeterDestCoord?.lng ?? Number((baseLng + 0.008).toFixed(5)),
        distanceKm: Math.max(1, distanceKm || 4.2),
        durationMin: Math.max(5, Math.round(elapsedSec / 60) || 12),
        estimatedFare: fareNum,
        finalFare: isInstantAvulsa ? fareNum : null,
        paymentMethod,
        installments: 1,
        status: isInstantAvulsa ? 'concluida' : 'aguardando',
        rideType,
        scheduledAt: rideType === 'agendada' ? scheduledAt : null,
        recurrence: rideType === 'recorrente' ? recurrence : null,
        recordingActive: false,
      });

      if (isInstantAvulsa) {
        const feeAmount = Number(((fareNum * centralFeePercent) / 100).toFixed(2));
        await onSaveReceipt({
          ownerUid: driverUid || 'local',
          rideId: null,
          clientName: clientName.trim() || 'Cliente Avulso',
          clientPhone: clientPhone.trim(),
          originAddress: originAddress.trim(),
          destAddress: destAddress.trim(),
          distanceKm: Math.max(1, distanceKm || 4.2),
          fare: fareNum,
          paymentMethod,
          installments: 1,
          platformFeePercent: centralFeePercent,
          platformFeeAmount: feeAmount,
          netAmount: Number((fareNum - feeAmount).toFixed(2)),
          dateStr: new Date().toISOString().slice(0, 10),
        });
      }

      setClientName('');
      setOriginAddress('');
      setDestAddress('');
      setManualFare('');
      setFeedback(
        isInstantAvulsa
          ? 'Corrida avulsa registrada com recibo!'
          : 'Agendamento salvo na agenda!'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao salvar registro.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start w-full max-w-full min-w-0">
      {/* Coluna esquerda: Taxímetro + Mapa de Navegação em Tempo Real */}
      <div className="lg:col-span-6 space-y-5 w-full min-w-0">
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-zinc-950 dark:text-white">
                Corrida Avulso
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                {gpsStatus}
              </p>
            </div>
            <select
              value={selectedPresetId}
              onChange={(e) => setSelectedPresetId(e.target.value)}
              className="w-full sm:w-auto max-w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 py-2 text-xs font-semibold text-zinc-950 dark:text-white"
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-2xl bg-zinc-950 p-5 text-white border border-zinc-700">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-zinc-200">
                  Valor em tempo real
                </div>
                <div className="mt-1 text-3xl sm:text-4xl font-extrabold text-emerald-300 tabular-nums font-mono">
                  {formatCurrency(taximeterFare)}
                </div>
              </div>
              {running && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <Navigation className="h-3.5 w-3.5" />
                  Em deslocamento
                </span>
              )}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-zinc-800 pt-4">
              <div>
                <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-200">
                  <Clock className="h-3.5 w-3.5" />
                  Total
                </div>
                <div className="mt-1 font-mono text-base sm:text-xl font-bold text-white tabular-nums">
                  {formatTimer(elapsedSec)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-amber-300">
                  Parado
                </div>
                <div className="mt-1 font-mono text-base sm:text-xl font-bold text-amber-300 tabular-nums">
                  {Math.round(stoppedSec / 60)}m
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-200">
                  <MapPin className="h-3.5 w-3.5" />
                  Km
                </div>
                <div className="mt-1 font-mono text-base sm:text-xl font-bold text-white tabular-nums">
                  {distanceKm.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDistanceKm((d) => Number((d + 0.5).toFixed(2)))}
                className="rounded-lg border border-zinc-600 px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-zinc-800"
              >
                +0,5 km manual
              </button>
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200">
                <span>Pedágio (R$):</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={taximeterTollInput}
                  onChange={(e) => setTaximeterTollInput(e.target.value)}
                  placeholder="0,00"
                  className="w-16 bg-transparent font-mono text-xs text-white focus:outline-none"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-2.5 w-full min-w-0">
            <button
              type="button"
              onClick={handleToggleRunning}
              className={`inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 sm:px-3 text-xs sm:text-sm font-semibold text-white transition-colors ${
                running
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {running ? <Pause className="h-4 w-4 shrink-0" /> : <Play className="h-4 w-4 shrink-0" />}
              <span className="truncate">{running ? 'Pausar' : 'Iniciar'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRunning(false);
                setElapsedSec(0);
                setStoppedSec(0);
                setDistanceKm(0);
                setTaximeterTollInput('');
                setTrailCoords([]);
                lastPosRef.current = null;
                setGpsStatus('Corrida avulso zerada');
              }}
              className="inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 px-2 sm:px-3 text-xs sm:text-sm font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <RotateCcw className="h-4 w-4 shrink-0" />
              <span className="truncate">Zerar</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleFinishTaximeter()}
              className="inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-2 sm:px-3 text-xs sm:text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span className="truncate">Salvar</span>
            </button>
          </div>
        </div>

        {/* Mapa de Navegação ao Vivo da Corrida Avulso */}
        <div
          ref={mapCardRef}
          className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 space-y-3 scroll-mt-16"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white flex items-center gap-1.5">
                <Navigation className="h-4 w-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
                <span>Mapa de Deslocamento ao Vivo</span>
              </h3>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-200">
                {taximeterDestCoord
                  ? 'Rota até o destino selecionado com ETA em tempo real'
                  : 'Exibindo rastro percorrido em tempo real (ou defina um destino opcional)'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenIconCustomizer}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                title="Trocar modelo e cor do ícone no mapa"
              >
                <NavIconSvg model={navIconPref.model} color={navIconPref.color} size={18} />
                <span>Ícone</span>
              </button>
              {taximeterDestCoord && (
                <button
                  type="button"
                  onClick={() => {
                    setTaximeterDestCoord(null);
                    setTaximeterDestText('');
                    setDestRouteCoords([]);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-red-600 dark:text-red-300 hover:bg-zinc-100 dark:hover:bg-[#18181B]"
                >
                  <X className="h-3 w-3" />
                  Limpar destino
                </button>
              )}
            </div>
          </div>

          <AddressAutocomplete
            label="Destino da corrida avulso (opcional)"
            value={taximeterDestText}
            onChangeText={setTaximeterDestText}
            onSelectLocation={(loc: GeoSuggestion) => {
              setTaximeterDestCoord({ lat: loc.lat, lng: loc.lng });
              if (!destAddress) setDestAddress(loc.displayName);
            }}
            onRequestMapPick={() => setPickingDestOnMap((v) => !v)}
            isPickingOnMap={pickingDestOnMap}
            placeholder="Deixe vazio para acompanhar só o rastro percorrido..."
          />

          {taximeterDestCoord && (
            <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="h-4 w-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
                <div>
                  <div className="text-[10px] font-medium text-zinc-600 dark:text-zinc-200">
                    ETA Estimado
                  </div>
                  <div className="text-sm font-extrabold text-zinc-950 dark:text-white tabular-nums">
                    {etaMin !== null ? `${etaMin} min` : '--'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 min-w-0">
                <Route className="h-4 w-4 text-zinc-700 dark:text-zinc-200 shrink-0" />
                <div>
                  <div className="text-[10px] font-medium text-zinc-600 dark:text-zinc-200">
                    Distância Restante
                  </div>
                  <div className="text-sm font-extrabold text-zinc-950 dark:text-white tabular-nums">
                    {remainingKm !== null ? `${remainingKm.toFixed(1)} km` : '--'}
                  </div>
                </div>
              </div>
            </div>
          )}

          <ErrorBoundary
            fallbackTitle="Mapa da corrida avulso indisponível"
            fallbackMessage="O cronômetro e o cálculo da corrida avulso continuam funcionando normalmente."
            compact
          >
            <LeafletMap
              markers={mapMarkers}
              routeCoords={activeRouteCoords}
              onMapClick={handleMapClick}
              onMarkerDragEnd={handleMarkerDragEnd}
              showFollowButton
              followSignal={followSignal}
              navigationTarget={navTarget}
              economyMode={economyMode}
              onToggleEconomyMode={() => setEconomyMode((e) => !e)}
              economyOverlayActions={
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <div className="text-xs font-extrabold text-emerald-300 tabular-nums">
                    {formatCurrency(taximeterFare)} · {distanceKm.toFixed(1)} km · {Math.round(stoppedSec / 60)}m parado
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleRunning}
                      className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      {running ? 'Pausar' : 'Iniciar'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleFinishTaximeter()}
                      className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Encerrar e Salvar
                    </button>
                  </div>
                </div>
              }
              heightClass="h-[270px] sm:h-[320px] landscape:h-[60dvh] lg:h-[350px]"
            />
          </ErrorBoundary>
        </div>
      </div>

      {/* Coluna direita: Registro rápido, agendamentos e corridas recorrentes */}
      <div className="lg:col-span-6 space-y-5 w-full min-w-0">
        <form
          onSubmit={(e) => void handleRegisterQuickRide(e)}
          className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4 w-full min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                Corrida Avulsa, Agendamento ou Recorrente
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-200">
                Registre embarques de rua ou programe viagens fixas
              </p>
            </div>

            <div className="grid grid-cols-3 w-full sm:w-auto gap-1 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-1 border border-[#E5E7EB] dark:border-zinc-700">
              {(
                [
                  { id: 'avulsa', label: 'Avulsa' },
                  { id: 'agendada', label: 'Agendada' },
                  { id: 'recorrente', label: 'Recorrente' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setRideType(t.id)}
                  className={`min-w-0 rounded-lg px-2 sm:px-3 py-1.5 text-xs font-semibold text-center truncate transition-colors ${
                    rideType === t.id
                      ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full min-w-0">
            <input
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="Nome do passageiro"
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
            <input
              type="tel"
              value={clientPhone}
              onChange={(e) => setClientPhone(e.target.value)}
              placeholder="Telefone / WhatsApp (ex: (00) 00000-0000)"
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
          </div>

          {matchedClient && (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs">
              {matchedClient.photoUrl ? (
                <img
                  src={matchedClient.photoUrl}
                  alt={matchedClient.name}
                  className="h-10 w-10 rounded-full object-cover border border-emerald-500 shrink-0"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-900 text-xs font-black text-white shrink-0">
                  {getInitials(matchedClient.name)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="font-bold text-zinc-950 dark:text-white truncate">
                  {matchedClient.name}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-700 dark:text-zinc-200">
                  <span className="inline-flex items-center gap-0.5 font-semibold text-amber-600 dark:text-amber-300">
                    <Star className="h-3 w-3 fill-current" />
                    {Number(matchedClient.rating || 5).toFixed(1)}
                  </span>
                  <span>Cadastro: {matchedClient.registeredAtStr}</span>
                </div>
              </div>
              {matchedClient.pendingDebtCount > 0 && (
                <span className="rounded-lg bg-amber-500/20 px-2 py-1 text-[10px] font-bold text-amber-800 dark:text-amber-200 shrink-0">
                  Pendência: {formatCurrency(matchedClient.pendingDebtAmount)}
                </span>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full min-w-0">
            <input
              type="text"
              value={originAddress}
              onChange={(e) => setOriginAddress(e.target.value)}
              placeholder="Endereço de origem"
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
            <input
              type="text"
              value={destAddress}
              onChange={(e) => setDestAddress(e.target.value)}
              placeholder="Endereço de destino"
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full min-w-0">
            <input
              type="number"
              step="0.5"
              value={manualFare}
              onChange={(e) => setManualFare(e.target.value)}
              placeholder="Valor combinado (R$)"
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 tabular-nums"
            />
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white"
            >
              <option value="pix">Pix</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="debito">Débito</option>
              <option value="credito">Crédito</option>
            </select>

            {rideType === 'agendada' && (
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white"
              />
            )}

            {rideType === 'recorrente' && (
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value)}
                className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white"
              >
                <option value="Todos os dias">Todos os dias</option>
                <option value="Seg a Sex">Seg a Sex</option>
                <option value="Semanal">Semanal</option>
                <option value="Fim de Semana">Fim de Semana</option>
              </select>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50 transition-colors"
          >
            <Plus className="h-4 w-4" />
            {rideType === 'avulsa'
              ? 'Registrar Corrida Avulsa'
              : rideType === 'agendada'
              ? 'Salvar Agendamento'
              : 'Salvar Corrida Recorrente'}
          </button>

          {feedback && (
            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-300">
              {feedback}
            </p>
          )}
        </form>

        {/* Lista de agendamentos e recorrentes */}
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-white">
              <CalendarClock className="h-4 w-4 text-red-600 shrink-0" />
              Agenda e Corridas Recorrentes ({scheduledRides.length})
            </div>
            {scheduledRides.length > 0 && onClearAllScheduledRides && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-red-300 dark:border-red-800 px-2.5 text-[11px] font-bold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="h-3 w-3" />
                Limpar tudo
              </button>
            )}
          </div>

          {confirmClearAll && onClearAllScheduledRides && (
            <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Excluir todos os agendamentos sem trava de repasse?
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={clearingScheduledBusy}
                  onClick={() => setConfirmClearAll(false)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-semibold disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={clearingScheduledBusy}
                  onClick={async () => {
                    setClearingScheduledBusy(true);
                    try {
                      const res = await onClearAllScheduledRides();
                      setConfirmClearAll(false);
                      if (res && typeof res.deletedCount === 'number') {
                        setFeedback(
                          res.skippedLockedCount > 0
                            ? `${res.deletedCount} agendamento(s) removido(s). ${res.skippedLockedCount} item(ns) retido(s) por pendência de repasse.`
                            : `${res.deletedCount} agendamento(s) removido(s) com sucesso.`
                        );
                      } else {
                        setFeedback('Agendamentos sem bloqueio removidos.');
                      }
                    } catch (err) {
                      setFeedback(
                        err instanceof Error
                          ? err.message
                          : 'Não foi possível limpar os agendamentos.'
                      );
                    } finally {
                      setClearingScheduledBusy(false);
                    }
                  }}
                  className="rounded-lg bg-red-600 px-2.5 py-1 font-bold text-white disabled:opacity-50"
                >
                  {clearingScheduledBusy ? 'Limpando...' : 'Confirmar'}
                </button>
              </div>
            </div>
          )}

          {scheduledRides.length === 0 ? (
            <p className="py-4 text-xs text-zinc-600 dark:text-zinc-200">
              Nenhuma corrida agendada ou recorrente cadastrada ainda.
            </p>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {scheduledRides.map((r) => {
                const locked = isRideAuditLocked(r, activeTransfers);
                return (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 py-3 min-w-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-zinc-900 dark:text-white min-w-0">
                      <span className="truncate max-w-full">{r.passengerName}</span>
                      <span className="text-xs font-normal text-zinc-600 dark:text-zinc-200">
                        ·{' '}
                        {r.rideType === 'recorrente' ? (
                          <span className="inline-flex items-center gap-1">
                            <Repeat className="h-3 w-3" /> {r.recurrence}
                          </span>
                        ) : (
                          r.scheduledAt?.replace('T', ' ') || 'Horário a confirmar'
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-200 truncate">
                      {r.originAddress} → {r.destAddress}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-sm font-bold text-emerald-600 dark:text-emerald-300 tabular-nums mr-1">
                      {formatCurrency(r.estimatedFare)}
                    </span>
                    {onUpdateScheduledRide && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingScheduledRide(r);
                          setEditPassengerName(r.passengerName);
                          setEditPassengerPhone(r.passengerPhone || '');
                          setEditOrigin(r.originAddress);
                          setEditDest(r.destAddress);
                          setEditFare(String(r.estimatedFare));
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        aria-label="Editar agendamento"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    )}
                    {onDeleteScheduledRide && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => {
                          if (locked) {
                            setFeedback('Bloqueado: vinculado a repasse pendente, em disputa ou vencido.');
                            return;
                          }
                          setDeletingScheduledRide(r);
                        }}
                        title={
                          locked
                            ? 'Bloqueado por repasse ativo'
                            : 'Remover agendamento'
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-300 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 disabled:opacity-50"
                        aria-label="Remover agendamento"
                      >
                        {locked ? (
                          <Lock className="h-4 w-4 text-amber-500" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {editingScheduledRide && onUpdateScheduledRide && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setEditingScheduledRide(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Editar Corrida Agendada / Avulsa
              </h3>
              <button
                type="button"
                onClick={() => setEditingScheduledRide(null)}
                className="p-1 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              value={editPassengerName}
              onChange={(e) => setEditPassengerName(e.target.value)}
              placeholder="Nome do passageiro"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="tel"
              value={editPassengerPhone}
              onChange={(e) => setEditPassengerPhone(e.target.value)}
              placeholder="Telefone"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editOrigin}
              onChange={(e) => setEditOrigin(e.target.value)}
              placeholder="Origem"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editDest}
              onChange={(e) => setEditDest(e.target.value)}
              placeholder="Destino"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              inputMode="decimal"
              value={editFare}
              onChange={(e) => setEditFare(e.target.value)}
              placeholder="Valor (R$)"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingScheduledRide(null)}
                className="min-h-[40px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onUpdateScheduledRide(editingScheduledRide.id, {
                    passengerName: editPassengerName.trim() || 'Passageiro',
                    passengerPhone: editPassengerPhone.trim(),
                    originAddress: editOrigin.trim(),
                    destAddress: editDest.trim(),
                    estimatedFare: parseBrDecimal(editFare) || editingScheduledRide.estimatedFare,
                  });
                  setEditingScheduledRide(null);
                  setFeedback('Agendamento atualizado!');
                }}
                className="min-h-[40px] rounded-xl bg-emerald-600 text-xs font-bold text-white"
              >
                Salvar Alterações
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingScheduledRide && onDeleteScheduledRide && (
        <div
          className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !deletingScheduledBusy && setDeletingScheduledRide(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-sm font-extrabold">Excluir Agendamento?</h3>
              </div>
              <button
                type="button"
                disabled={deletingScheduledBusy}
                onClick={() => setDeletingScheduledRide(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Deseja apagar permanentemente a corrida de{' '}
              <strong>{deletingScheduledRide.passengerName}</strong> (
              {deletingScheduledRide.originAddress} → {deletingScheduledRide.destAddress})?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={deletingScheduledBusy}
                onClick={() => setDeletingScheduledRide(null)}
                className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingScheduledBusy}
                onClick={async () => {
                  if (isRideAuditLocked(deletingScheduledRide, activeTransfers)) {
                    setDeletingScheduledRide(null);
                    setFeedback(
                      'Bloqueado: vinculado a repasse pendente, em disputa ou vencido.'
                    );
                    return;
                  }
                  setDeletingScheduledBusy(true);
                  try {
                    await onDeleteScheduledRide(deletingScheduledRide.id);
                    setFeedback(
                      `Agendamento de ${deletingScheduledRide.passengerName} removido.`
                    );
                    setDeletingScheduledRide(null);
                  } catch (err) {
                    setFeedback(
                      err instanceof Error
                        ? err.message
                        : 'Não foi possível excluir o agendamento.'
                    );
                  } finally {
                    setDeletingScheduledBusy(false);
                  }
                }}
                className="min-h-[42px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingScheduledBusy ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
