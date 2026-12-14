import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  playChatMessageBeep,
  requestNotificationPermission,
  requestWakeLock,
  type RingtoneMode,
  startIncomingRideAlert,
  stopAllRideAlerts,
  unlockCallAudio,
} from '../lib/audioAlert';
import {
  db,
  handleFirestoreError,
  OperationType,
  translateFriendlyError,
} from '../lib/firebase';
import {
  BAHIA_DEFAULT_COORDS,
  calculateRoute,
  computeBearingDeg,
  distanceMeters,
  getFastCurrentPosition,
  haversineKm,
} from '../lib/geo';
import {
  announceArrivalBelongings,
  announceExtraStopAlert,
  announceTransferReminder,
} from '../lib/speechAlert';
import type {
  DriverPrivateProfile,
  DriverProfile,
  DriverTransferRecord,
  Ride,
  RideStop,
} from '../types';

export const CALL_RING_SECONDS = 30;
const CALL_RETRY_PAUSE_MS = 3000;
const DECLINE_RETRY_PAUSE_MS = 12000;

export interface DocumentExpiryAlert {
  docName: 'CNH' | 'CRLV';
  expiryDate: string;
  daysLeft: number;
  expired: boolean;
}

interface UseDriverCallEngineParams {
  user: User | null;
  driverProfile: DriverProfile | null;
  driverPrivate: DriverPrivateProfile | null;
  enabled: boolean;
  onRideAccepted?: () => void;
}

export interface DriverCallEngine {
  driverCoords: { lat: number; lng: number };
  driverHeading: number | null;
  activeRide: Ride | null;
  setActiveRide: React.Dispatch<React.SetStateAction<Ride | null>>;
  waitingRides: Ride[];
  incomingRide: Ride | null;
  incomingRouteCoords: [number, number][];
  callSecondsLeft: number;
  callCycleCount: number;
  busyRideId: string | null;
  movingMin: number;
  stoppedOpenRideMin: number;
  stopAlertSecondsLeft: number;
  documentAlerts: DocumentExpiryAlert[];
  documentsExpiredBlocked: boolean;
  pendingTransfers: DriverTransferRecord[];
  overdueTransferBlocked: boolean;
  soundEnabled: boolean;
  setSoundEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  vibrationEnabled: boolean;
  setVibrationEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  notificationsEnabled: boolean;
  ringtoneMode: RingtoneMode;
  setRingtoneMode: React.Dispatch<React.SetStateAction<RingtoneMode>>;
  wakeLockActive: boolean;
  toggleWakeLock: () => Promise<void>;
  handleToggleOnline: () => Promise<void>;
  handleAcceptRide: (ride: Ride) => Promise<void>;
  handleDeclineRide: (ride: Ride) => void;
  handleAcceptStopRequest: () => Promise<void>;
  handleRejectStopRequest: () => Promise<void>;
  handleCreateTestRide: () => Promise<void>;
  callError: string;
  setCallError: React.Dispatch<React.SetStateAction<string>>;
  callStatus: string;
  setCallStatus: React.Dispatch<React.SetStateAction<string>>;
}

function diffCalendarDays(dateStr: string): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  const target = new Date(`${dateStr.trim()}T23:59:59`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

export function useDriverCallEngine({
  user,
  driverProfile,
  driverPrivate,
  enabled,
  onRideAccepted,
}: UseDriverCallEngineParams): DriverCallEngine {
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockWantedRef = useRef(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [ringtoneMode, setRingtoneMode] = useState<RingtoneMode>('music');

  const [waitingRides, setWaitingRides] = useState<Ride[]>([]);
  const [incomingRide, setIncomingRide] = useState<Ride | null>(null);
  const [callSecondsLeft, setCallSecondsLeft] = useState<number>(CALL_RING_SECONDS);
  const [callCycleCount, setCallCycleCount] = useState<number>(1);
  const [activeRide, setActiveRide] = useState<Ride | null>(null);
  const [busyRideId, setBusyRideId] = useState<string | null>(null);
  const [incomingRouteCoords, setIncomingRouteCoords] = useState<[number, number][]>([]);

  const [movingMin, setMovingMin] = useState(0);
  const [stoppedOpenRideMin, setStoppedOpenRideMin] = useState(0);
  const [stopAlertSecondsLeft, setStopAlertSecondsLeft] = useState(0);

  const [documentAlerts, setDocumentAlerts] = useState<DocumentExpiryAlert[]>([]);
  const [pendingTransfers, setPendingTransfers] = useState<DriverTransferRecord[]>([]);
  const [ruleSyncTick, setRuleSyncTick] = useState(0);

  const [driverCoords, setDriverCoords] = useState<{ lat: number; lng: number }>({
    lat: driverProfile?.lat ?? BAHIA_DEFAULT_COORDS.lat,
    lng: driverProfile?.lng ?? BAHIA_DEFAULT_COORDS.lng,
  });
  const [driverHeading, setDriverHeading] = useState<number | null>(null);

  const [callError, setCallError] = useState('');
  const [callStatus, setCallStatus] = useState('');

  const activeRideRef = useRef<Ride | null>(null);
  activeRideRef.current = activeRide;
  const driverCoordsRef = useRef(driverCoords);
  driverCoordsRef.current = driverCoords;
  const handledRideIdsRef = useRef<Set<string>>(new Set());
  const cooldownMapRef = useRef<Record<string, number>>({});
  const cycleMapRef = useRef<Record<string, number>>({});
  const announcedBelongingsRef = useRef<Set<string>>(new Set());
  const announcedStopIdsRef = useRef<Set<string>>(new Set());
  const onRideAcceptedRef = useRef(onRideAccepted);
  onRideAcceptedRef.current = onRideAccepted;

  // Revalida regras ativas (documentos, repasses e lembretes de 3h) ao abrir/retomar o app e periodicamente
  useEffect(() => {
    if (!enabled) return;
    const bumpSync = () => setRuleSyncTick((t) => t + 1);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        bumpSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', bumpSync);
    const timer = window.setInterval(bumpSync, 5 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', bumpSync);
      window.clearInterval(timer);
    };
  }, [enabled]);

  useEffect(() => {
    if (driverProfile) {
      setDriverCoords({ lat: driverProfile.lat, lng: driverProfile.lng });
    }
  }, [driverProfile?.lat, driverProfile?.lng]);

  // Monitoramento de validade de CNH e CRLV (>= 30 dias antes + lembrete a cada 2 dias + bloqueio se vencido)
  useEffect(() => {
    if (!enabled || !user?.uid || !driverPrivate) {
      setDocumentAlerts([]);
      return;
    }

    const alerts: DocumentExpiryAlert[] = [];
    const cnhDays = driverPrivate.cnhExpiryDate
      ? diffCalendarDays(driverPrivate.cnhExpiryDate)
      : null;
    if (cnhDays !== null && cnhDays <= 30) {
      alerts.push({
        docName: 'CNH',
        expiryDate: driverPrivate.cnhExpiryDate!,
        daysLeft: cnhDays,
        expired: cnhDays < 0,
      });
    }

    const crlvDays = driverPrivate.crlvExpiryDate
      ? diffCalendarDays(driverPrivate.crlvExpiryDate)
      : null;
    if (crlvDays !== null && crlvDays <= 30) {
      alerts.push({
        docName: 'CRLV',
        expiryDate: driverPrivate.crlvExpiryDate!,
        daysLeft: crlvDays,
        expired: crlvDays < 0,
      });
    }

    setDocumentAlerts(alerts);

    const anyExpired = alerts.some((a) => a.expired);
    if (
      anyExpired &&
      driverProfile &&
      (driverProfile.status !== 'bloqueado' || driverProfile.online)
    ) {
      void updateDoc(doc(db, 'drivers', user.uid), {
        status: 'bloqueado',
        online: false,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      void updateDoc(doc(db, 'drivers', user.uid, 'private', 'profile'), {
        inspectionStatus: 'bloqueado',
        notes: 'Bloqueio automático: CNH ou CRLV vencido.',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } else if (alerts.length > 0 && typeof window !== 'undefined') {
      const warnKey = `driver_doc_warn_${user.uid}`;
      const lastWarn = Number(window.localStorage.getItem(warnKey) || '0');
      const twoDaysMs = 48 * 60 * 60 * 1000;
      if (Date.now() - lastWarn >= twoDaysMs) {
        window.localStorage.setItem(warnKey, String(Date.now()));
        const summary = alerts
          .map((a) =>
            a.expired
              ? `${a.docName} vencida (${a.expiryDate})`
              : `${a.docName} vence em ${a.daysLeft} dia(s)`
          )
          .join(' · ');
        setCallStatus(`Aviso de documento: ${summary}. Renove na aba Ao Vivo.`);
      }
    }
  }, [
    enabled,
    user?.uid,
    driverPrivate?.cnhExpiryDate,
    driverPrivate?.crlvExpiryDate,
    driverProfile?.status,
    driverProfile?.online,
    ruleSyncTick,
  ]);

  // Monitoramento em tempo real de repasses 24h entre motoristas (credor ou pagador)
  useEffect(() => {
    if (!enabled || !user?.uid) {
      setPendingTransfers([]);
      return;
    }

    let asCollector: DriverTransferRecord[] = [];
    let asCreditor: DriverTransferRecord[] = [];

    const syncCombined = () => {
      const mergedMap = new Map<string, DriverTransferRecord>();
      [...asCollector, ...asCreditor].forEach((t) => {
        if (t.id) mergedMap.set(t.id, t);
      });
      const list = Array.from(mergedMap.values()).sort(
        (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
      );
      setPendingTransfers(list);
    };

    const unsubCol = onSnapshot(
      query(
        collection(db, 'driverTransfers'),
        where('collectorDriverUid', '==', user.uid),
        limit(30)
      ),
      (snap) => {
        asCollector = snap.docs.map((d) => ({
          ...(d.data() as DriverTransferRecord),
          id: d.id,
        }));
        syncCombined();
      },
      () => {}
    );

    const unsubCred = onSnapshot(
      query(
        collection(db, 'driverTransfers'),
        where('creditorDriverUid', '==', user.uid),
        limit(30)
      ),
      (snap) => {
        asCreditor = snap.docs.map((d) => ({
          ...(d.data() as DriverTransferRecord),
          id: d.id,
        }));
        syncCombined();
      },
      () => {}
    );

    return () => {
      unsubCol();
      unsubCred();
    };
  }, [enabled, user?.uid]);

  // Avalia bloqueios >24h e lembretes a cada 3h na abertura, retomada e snapshots
  useEffect(() => {
    if (!enabled || !user?.uid || pendingTransfers.length === 0) return;

    const now = Date.now();
    pendingTransfers.forEach((tr) => {
      if (
        tr.collectorDriverUid === user.uid &&
        (tr.status === 'pendente' || tr.status === 'vencido')
      ) {
        if (now > tr.dueAtMs && tr.status === 'pendente' && tr.id) {
          void updateDoc(doc(db, 'driverTransfers', tr.id), {
            status: 'vencido',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          if (driverProfile && (driverProfile.status !== 'bloqueado' || driverProfile.online)) {
            void updateDoc(doc(db, 'drivers', user.uid), {
              status: 'bloqueado',
              online: false,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        } else if (tr.status === 'pendente' && tr.id && typeof window !== 'undefined') {
          const remindKey = `driver_repasse_reminded_${tr.id}`;
          const lastReminded = Number(window.localStorage.getItem(remindKey) || '0');
          const threeHoursMs = 3 * 60 * 60 * 1000;
          if (now - lastReminded >= threeHoursMs) {
            window.localStorage.setItem(remindKey, String(now));
            const hoursLeft = Math.max(0.5, (tr.dueAtMs - now) / (1000 * 60 * 60));
            announceTransferReminder(tr.creditorDriverName, tr.amount, hoursLeft);
          }
        }
      }
    });
  }, [
    enabled,
    user?.uid,
    pendingTransfers,
    driverProfile?.status,
    driverProfile?.online,
    ruleSyncTick,
  ]);

  // Reativa WakeLock automaticamente ao voltar ao app
  useEffect(() => {
    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        driverProfile?.online &&
        wakeLockWantedRef.current
      ) {
        void requestWakeLock(true).then(setWakeLockActive);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [driverProfile?.online]);

  // 1) Listener global de corrida ativa do motorista
  useEffect(() => {
    if (!enabled || !user?.uid) {
      setActiveRide(null);
      return;
    }

    const path = 'rides';
    const q = query(
      collection(db, path),
      where('driverUid', '==', user.uid),
      where('status', 'in', [
        'aceita',
        'a_caminho',
        'em_andamento',
        'aguardando_pagamento',
      ]),
      limit(1)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          // Mantém otimismo apenas se estiver no meio do aceite (< 4s)
          setActiveRide((prev) => (prev && busyRideId === prev.id ? prev : null));
          return;
        }
        const d = snap.docs[0];
        const rideData = { ...(d.data() as Ride), id: d.id };
        handledRideIdsRef.current.add(d.id);
        stopAllRideAlerts();
        setIncomingRide(null);
        setActiveRide(rideData);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setCallError(translateFriendlyError(wrapped));
        }
      }
    );

    return unsub;
  }, [enabled, user?.uid, busyRideId]);

  // 1b) Contabiliza tempo em movimento vs tempo parado com corrida aberta + aviso de voz <250m do destino
  useEffect(() => {
    if (!enabled || !activeRide || activeRide.status !== 'em_andamento') {
      if (!activeRide) {
        setMovingMin(0);
        setStoppedOpenRideMin(0);
      }
      return;
    }

    setMovingMin(activeRide.movingMin || 0);
    setStoppedOpenRideMin(activeRide.stoppedOpenRideMin || 0);

    let lastCheckCoords = { ...driverCoordsRef.current };
    let ticksSinceSync = 0;

    const intervalId = window.setInterval(() => {
      const cur = driverCoordsRef.current;
      const stepDistM = distanceMeters(
        lastCheckCoords.lat,
        lastCheckCoords.lng,
        cur.lat,
        cur.lng
      );
      lastCheckCoords = { ...cur };

      const deltaMin = 5 / 60;
      if (stepDistM < 12) {
        setStoppedOpenRideMin((prev) => Number((prev + deltaMin).toFixed(2)));
      } else {
        setMovingMin((prev) => Number((prev + deltaMin).toFixed(2)));
      }

      // Alerta em português quando a < 250m do destino
      const ride = activeRideRef.current;
      if (
        ride &&
        Number.isFinite(ride.destLat) &&
        Number.isFinite(ride.destLng) &&
        !announcedBelongingsRef.current.has(ride.id)
      ) {
        const distToDestM = distanceMeters(cur.lat, cur.lng, ride.destLat, ride.destLng);
        if (distToDestM <= 250) {
          announcedBelongingsRef.current.add(ride.id);
          announceArrivalBelongings(ride.id);
        }
      }

      ticksSinceSync += 1;
      if (ticksSinceSync >= 6 && ride) {
        ticksSinceSync = 0;
        // Sincronização leve a cada 30s
        setMovingMin((mVal) => {
          setStoppedOpenRideMin((sVal) => {
            void updateDoc(doc(db, 'rides', ride.id), {
              movingMin: mVal,
              stoppedOpenRideMin: sVal,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            return sVal;
          });
          return mVal;
        });
      }
    }, 5000);

    return () => window.clearInterval(intervalId);
  }, [enabled, activeRide?.id, activeRide?.status]);

  // 1c) Alerta sonoro 30 segundos para parada extra / alteração de destino solicitada durante a corrida
  const handleRejectStopRequestInternal = async (
    ride: Ride,
    reasonStatus: 'recusada' | 'expirada' = 'recusada'
  ) => {
    if (!ride.pendingStopRequest) return;
    try {
      await updateDoc(doc(db, 'rides', ride.id), {
        pendingStopRequest: {
          ...ride.pendingStopRequest,
          status: reasonStatus,
        },
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setCallError(translateFriendlyError(err));
    }
  };

  useEffect(() => {
    const req = activeRide?.pendingStopRequest;
    if (!enabled || !activeRide || !req || req.status !== 'pendente') {
      setStopAlertSecondsLeft(0);
      return;
    }

    if (!announcedStopIdsRef.current.has(req.id)) {
      announcedStopIdsRef.current.add(req.id);
      playChatMessageBeep();
      announceExtraStopAlert(req.type, req.address);
    }

    const updateRemaining = () => {
      const left = Math.max(0, Math.ceil((req.expiresAtMs - Date.now()) / 1000));
      setStopAlertSecondsLeft(left);
      if (left <= 0) {
        void handleRejectStopRequestInternal(activeRide, 'expirada');
        return false;
      }
      if (left % 4 === 0 && soundEnabled) {
        playChatMessageBeep();
      }
      return true;
    };

    if (!updateRemaining()) return;
    const timer = window.setInterval(() => {
      if (!updateRemaining()) {
        window.clearInterval(timer);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [
    enabled,
    activeRide?.id,
    activeRide?.pendingStopRequest?.id,
    activeRide?.pendingStopRequest?.status,
    soundEnabled,
  ]);

  // 2) Listener global de chamadas aguardando
  useEffect(() => {
    if (
      !enabled ||
      !user?.uid ||
      !driverProfile ||
      driverProfile.status !== 'aprovado' ||
      !driverProfile.online ||
      activeRide
    ) {
      stopAllRideAlerts();
      setWaitingRides([]);
      setIncomingRide(null);
      return;
    }

    const path = 'rides';
    const q = query(
      collection(db, path),
      where('status', '==', 'aguardando'),
      orderBy('createdAt', 'desc'),
      limit(5)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (activeRideRef.current) {
          stopAllRideAlerts();
          setWaitingRides([]);
          setIncomingRide(null);
          return;
        }

        const blockedList = driverPrivate?.blockedClients || [];
        const eligible = snap.docs
          .map((d) => ({ ...(d.data() as Ride), id: d.id }))
          .filter(
            (r) =>
              !r.driverUid &&
              r.status === 'aguardando' &&
              !handledRideIdsRef.current.has(r.id) &&
              !blockedList.includes(r.passengerUid) &&
              !blockedList.includes(r.passengerPhone)
          );

        setWaitingRides(eligible);

        if (eligible.length === 0) {
          stopAllRideAlerts();
          setIncomingRide(null);
        }
      },
      (err) => {
        setCallError(translateFriendlyError(err));
      }
    );

    return () => {
      unsub();
      stopAllRideAlerts();
    };
  }, [
    enabled,
    user?.uid,
    driverProfile?.status,
    driverProfile?.online,
    activeRide,
    driverPrivate?.blockedClients,
  ]);

  // 3) Ciclo repetitivo de chamadas (30s tocando -> pausa -> repete até aceite)
  useEffect(() => {
    if (
      !enabled ||
      !driverProfile?.online ||
      driverProfile.status !== 'aprovado' ||
      activeRide
    ) {
      if (incomingRide) {
        stopAllRideAlerts();
        setIncomingRide(null);
      }
      return;
    }

    if (incomingRide) {
      const updated = waitingRides.find((r) => r.id === incomingRide.id);
      if (!updated) {
        stopAllRideAlerts();
        setIncomingRide(null);
      }
      return;
    }

    if (waitingRides.length === 0) return;

    const pickReadyRide = (): boolean => {
      const now = Date.now();
      const ready = waitingRides.find(
        (r) => (cooldownMapRef.current[r.id] ?? 0) <= now
      );
      if (!ready) return false;

      const nextCycle = (cycleMapRef.current[ready.id] ?? 0) + 1;
      cycleMapRef.current[ready.id] = nextCycle;
      setCallCycleCount(nextCycle);
      setCallSecondsLeft(CALL_RING_SECONDS);
      setIncomingRide(ready);
      return true;
    };

    if (pickReadyRide()) return;

    const timer = window.setInterval(() => {
      if (pickReadyRide()) {
        window.clearInterval(timer);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [
    enabled,
    waitingRides,
    incomingRide,
    activeRide,
    driverProfile?.online,
    driverProfile?.status,
  ]);

  // 4) Temporizador de 30s por rodada de chamada
  useEffect(() => {
    if (!enabled || !incomingRide || activeRide) return;

    const rideId = incomingRide.id;
    let remaining = CALL_RING_SECONDS;
    setCallSecondsLeft(remaining);

    const countdownId = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(countdownId);
        stopAllRideAlerts();
        cooldownMapRef.current[rideId] = Date.now() + CALL_RETRY_PAUSE_MS;
        setCallSecondsLeft(0);
        setIncomingRide((prev) => (prev?.id === rideId ? null : prev));
        return;
      }
      setCallSecondsLeft(remaining);
    }, 1000);

    return () => window.clearInterval(countdownId);
  }, [enabled, incomingRide?.id, callCycleCount, activeRide]);

  // 5) Alertas sonoros, vibração e notificação PWA
  useEffect(() => {
    if (!enabled || !incomingRide || activeRide) {
      stopAllRideAlerts();
      return;
    }

    startIncomingRideAlert({
      passengerName: incomingRide.passengerName,
      originAddress: incomingRide.originAddress,
      estimatedFare: incomingRide.estimatedFare,
      ringtoneMode,
      soundEnabled,
      vibrationEnabled,
      notificationsEnabled,
    });

    return () => {
      stopAllRideAlerts();
    };
  }, [
    enabled,
    incomingRide?.id,
    callCycleCount,
    activeRide,
    ringtoneMode,
    soundEnabled,
    vibrationEnabled,
    notificationsEnabled,
  ]);

  // 6) Calcula rota da chamada recebida (incluindo paradas)
  useEffect(() => {
    if (!enabled || !incomingRide || activeRide) {
      setIncomingRouteCoords([]);
      return;
    }
    const hasCoords =
      Number.isFinite(incomingRide.originLat) &&
      Number.isFinite(incomingRide.originLng) &&
      Number.isFinite(incomingRide.destLat) &&
      Number.isFinite(incomingRide.destLng) &&
      (Math.abs(incomingRide.originLat) > 0.0001 ||
        Math.abs(incomingRide.originLng) > 0.0001) &&
      (Math.abs(incomingRide.destLat) > 0.0001 ||
        Math.abs(incomingRide.destLng) > 0.0001);
    if (!hasCoords) {
      setIncomingRouteCoords([]);
      return;
    }

    let cancelled = false;
    void calculateRoute(
      { lat: incomingRide.originLat, lng: incomingRide.originLng },
      { lat: incomingRide.destLat, lng: incomingRide.destLng },
      incomingRide.stops || []
    )
      .then((res) => {
        if (!cancelled) {
          setIncomingRouteCoords(res.coordinates);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    incomingRide?.id,
    incomingRide?.originLat,
    incomingRide?.originLng,
    incomingRide?.destLat,
    incomingRide?.destLng,
    activeRide,
  ]);

  // 7) Foco rápido inicial do motorista
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void getFastCurrentPosition({ timeoutMs: 5000, maximumAgeMs: 60000 }).then(
      (coords) => {
        if (cancelled || !coords) return;
        setDriverCoords((prev) => {
          if (haversineKm(prev.lat, prev.lng, coords.lat, coords.lng) < 0.01) {
            return prev;
          }
          return coords;
        });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  // 8) Acompanhamento GPS contínuo global
  useEffect(() => {
    const shouldWatch = Boolean(
      enabled && user?.uid && (driverProfile?.online || activeRide)
    );
    if (!shouldWatch || !('geolocation' in navigator)) return;

    let lastSavedAt = 0;
    let lastUiAt = 0;
    let lastUiCoords: { lat: number; lng: number } | null = null;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, heading } = pos.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

        const coords = { lat: latitude, lng: longitude };
        const now = Date.now();
        const movedMeters = lastUiCoords
          ? distanceMeters(lastUiCoords.lat, lastUiCoords.lng, coords.lat, coords.lng)
          : 999;

        const shouldUpdateUi =
          !lastUiCoords ||
          movedMeters >= 12 ||
          (now - lastUiAt >= 3500 && movedMeters >= 4);

        if (shouldUpdateUi) {
          let nextHeading: number | null = null;
          if (typeof heading === 'number' && Number.isFinite(heading) && heading >= 0) {
            nextHeading = heading;
          } else if (lastUiCoords && movedMeters >= 8) {
            nextHeading = computeBearingDeg(lastUiCoords, coords);
          }

          lastUiCoords = coords;
          lastUiAt = now;
          setDriverCoords(coords);
          if (nextHeading !== null) {
            setDriverHeading(nextHeading);
          }
        }

        if (user?.uid && now - lastSavedAt > 7000) {
          lastSavedAt = now;
          void updateDoc(doc(db, 'drivers', user.uid), {
            lat: coords.lat,
            lng: coords.lng,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          if (activeRideRef.current) {
            void updateDoc(doc(db, 'rides', activeRideRef.current.id), {
              driverLat: coords.lat,
              driverLng: coords.lng,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [enabled, user?.uid, driverProfile?.online, activeRide?.id]);

  const documentsExpiredBlocked = documentAlerts.some((a) => a.expired);
  const overdueTransferBlocked = pendingTransfers.some(
    (t) =>
      t.collectorDriverUid === user?.uid &&
      (t.status === 'vencido' ||
        (t.status === 'pendente' && Date.now() > t.dueAtMs))
  );

  const toggleWakeLock = async () => {
    const next = !wakeLockActive;
    wakeLockWantedRef.current = next;
    const ok = await requestWakeLock(next);
    setWakeLockActive(ok);
  };

  const handleToggleOnline = async () => {
    if (!user || !driverProfile) return;
    if (documentsExpiredBlocked) {
      setCallError(
        'CNH ou CRLV vencido! Atualize o documento na vistoria da aba Ao Vivo para desbloquear.'
      );
      return;
    }
    if (overdueTransferBlocked) {
      setCallError(
        'Você possui repasse em aberto vencido há mais de 24h. Realize a transferência e aguarde confirmação para liberar.'
      );
      return;
    }
    if (driverProfile.status !== 'aprovado') {
      setCallError(
        'Seu cadastro precisa estar aprovado pela central para ficar online.'
      );
      return;
    }

    const nextOnline = !driverProfile.online;
    setCallError('');
    if (nextOnline) {
      unlockCallAudio(true);
    }
    try {
      if (nextOnline) {
        const perm = await requestNotificationPermission();
        if (perm === 'granted') setNotificationsEnabled(true);
        wakeLockWantedRef.current = true;
        const locked = await requestWakeLock(true);
        setWakeLockActive(locked);
      } else {
        stopAllRideAlerts();
        wakeLockWantedRef.current = false;
        await requestWakeLock(false);
        setWakeLockActive(false);
      }

      await updateDoc(doc(db, 'drivers', user.uid), {
        online: nextOnline,
        lat: driverCoords.lat,
        lng: driverCoords.lng,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setCallError(translateFriendlyError(err));
    }
  };

  // ACEITE INSTANTÂNEO NO PRIMEIRO CLIQUE (sem esperar confirmação de rede)
  const handleAcceptRide = async (ride: Ride) => {
    stopAllRideAlerts();
    if (!user || !driverProfile || busyRideId) return;

    handledRideIdsRef.current.add(ride.id);
    setBusyRideId(ride.id);
    setIncomingRide(null);
    setCallError('');

    const optimisticRide: Ride = {
      ...ride,
      status: 'a_caminho',
      driverUid: user.uid,
      driverName: driverProfile.name,
      driverVehicle: `${driverProfile.vehicleModel} (${driverProfile.vehiclePlate})`,
      driverPlate: driverProfile.vehiclePlate,
      driverPhone: null,
      driverPixKey: driverProfile.pixKey || '',
      driverLat: driverCoords.lat,
      driverLng: driverCoords.lng,
    };

    // Abre tela da corrida ativa IMEDIATAMENTE antes da resposta da rede
    setActiveRide(optimisticRide);
    setCallStatus('Corrida aceita! Navegue até o ponto de embarque.');
    onRideAcceptedRef.current?.();

    try {
      const rideRef = doc(db, 'rides', ride.id);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(rideRef);
        if (!snap.exists()) {
          throw new Error('Corrida não encontrada.');
        }
        const current = snap.data() as Ride;
        if (current.status !== 'aguardando' || current.driverUid) {
          throw new Error('already-accepted');
        }
        tx.update(rideRef, {
          status: 'a_caminho',
          driverUid: user.uid,
          driverName: driverProfile.name,
          driverVehicle: `${driverProfile.vehicleModel} (${driverProfile.vehiclePlate})`,
          driverPlate: driverProfile.vehiclePlate,
          driverPhone: null,
          driverPixKey: driverProfile.pixKey || '',
          driverLat: driverCoords.lat,
          driverLng: driverCoords.lng,
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      // Reverte estado otimista caso outro motorista tenha aceitado primeiro
      setActiveRide(null);
      setCallError(translateFriendlyError(err));
    } finally {
      setBusyRideId(null);
    }
  };

  const handleDeclineRide = (ride: Ride) => {
    stopAllRideAlerts();
    cooldownMapRef.current[ride.id] = Date.now() + DECLINE_RETRY_PAUSE_MS;
    setIncomingRide(null);
  };

  const handleAcceptStopRequest = async () => {
    const ride = activeRideRef.current;
    const req = ride?.pendingStopRequest;
    if (!ride || !req || req.status !== 'pendente') return;

    const currentStops: RideStop[] = Array.isArray(ride.stops) ? [...ride.stops] : [];
    let nextDestAddress = ride.destAddress;
    let nextDestLat = ride.destLat;
    let nextDestLng = ride.destLng;

    if (req.type === 'add_stop') {
      currentStops.push({
        id: req.id,
        address: req.address,
        lat: req.lat,
        lng: req.lng,
        addedDuringRide: true,
      });
    } else {
      nextDestAddress = req.address;
      nextDestLat = req.lat;
      nextDestLng = req.lng;
    }

    try {
      const route = await calculateRoute(
        { lat: ride.originLat, lng: ride.originLng },
        { lat: nextDestLat, lng: nextDestLng },
        currentStops
      );

      await updateDoc(doc(db, 'rides', ride.id), {
        stops: currentStops,
        destAddress: nextDestAddress,
        destLat: nextDestLat,
        destLng: nextDestLng,
        distanceKm: route.distanceKm,
        durationMin: route.durationMin,
        estimatedFare: req.newEstimatedFare,
        pendingStopRequest: {
          ...req,
          status: 'aceita',
        },
        updatedAt: serverTimestamp(),
      });
      setStopAlertSecondsLeft(0);
      setCallStatus(
        req.type === 'add_stop'
          ? 'Parada extra aplicada e rota recalculada!'
          : 'Novo destino aplicado e rota recalculada!'
      );
    } catch (err) {
      setCallError(translateFriendlyError(err));
    }
  };

  const handleRejectStopRequest = async () => {
    const ride = activeRideRef.current;
    if (!ride || !ride.pendingStopRequest) return;
    setStopAlertSecondsLeft(0);
    await handleRejectStopRequestInternal(ride, 'recusada');
    setCallStatus('Solicitação recusada. Rota e valor originais mantidos.');
  };

  const handleCreateTestRide = async () => {
    if (!user) return;
    unlockCallAudio(true);
    setCallError('');
    try {
      const rideRef = doc(collection(db, 'rides'));
      const boardingCode = Math.floor(1000 + Math.random() * 9000).toString();
      await setDoc(rideRef, {
        id: rideRef.id,
        passengerUid: user.uid,
        passengerName: 'Passageiro Teste (Simulação)',
        passengerPhone: '71999990000',
        passengerRatingAvg: 4.9,
        passengerRegisteredAt: new Date().toLocaleDateString('pt-BR'),
        driverUid: null,
        driverName: null,
        driverVehicle: null,
        driverLat: null,
        driverLng: null,
        originAddress: 'Av. Antônio Carlos Magalhães, 500 — Centro, Alagoinhas, BA',
        originLat: -12.1359,
        originLng: -38.4192,
        destAddress: 'Praça Ruy Barbosa — Centro, Alagoinhas, BA',
        destLat: -12.1425,
        destLng: -38.411,
        stops: [],
        distanceKm: 3.4,
        durationMin: 11,
        estimatedFare: 18.5,
        finalFare: null,
        boardingCode,
        paymentMethod: 'pix',
        installments: 1,
        status: 'aguardando',
        rideType: 'padrao',
        scheduledAt: null,
        recurrence: null,
        recordingActive: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setCallError(translateFriendlyError(err));
    }
  };

  return {
    driverCoords,
    driverHeading,
    activeRide,
    setActiveRide,
    waitingRides,
    incomingRide,
    incomingRouteCoords,
    callSecondsLeft,
    callCycleCount,
    busyRideId,
    movingMin,
    stoppedOpenRideMin,
    stopAlertSecondsLeft,
    documentAlerts,
    documentsExpiredBlocked,
    pendingTransfers,
    overdueTransferBlocked,
    soundEnabled,
    setSoundEnabled,
    vibrationEnabled,
    setVibrationEnabled,
    notificationsEnabled,
    ringtoneMode,
    setRingtoneMode,
    wakeLockActive,
    toggleWakeLock,
    handleToggleOnline,
    handleAcceptRide,
    handleDeclineRide,
    handleAcceptStopRequest,
    handleRejectStopRequest,
    handleCreateTestRide,
    callError,
    setCallError,
    callStatus,
    setCallStatus,
  };
}
