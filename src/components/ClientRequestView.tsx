import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  FileText,
  Headset,
  KeyRound,
  LogIn,
  MapPin,
  Moon,
  Navigation,
  PhoneCall,
  Plus,
  QrCode,
  Send,
  Star,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import { playChatMessageBeep, unlockCallAudio } from '../lib/audioAlert';
import {
  BRAND_EMBLEM_URL,
  BRAND_NAME,
  BRAND_PASSENGER_SUBTITLE,
} from '../lib/brand';
import {
  lookupClientProfileByPhone,
  normalizePhoneDigits,
  upsertClientProfile,
} from '../lib/clientLookup';
import { db, ensurePassengerAuth, translateFriendlyError } from '../lib/firebase';
import {
  calculateRoute,
  computeBearingDeg,
  computeRideFare,
  distanceMeters,
  formatCurrency,
  reverseGeocode,
} from '../lib/geo';
import { compressPhotoFile, getInitials } from '../lib/imageUtils';
import {
  answerMaskedRideCall,
  endMaskedRideCall,
  startMaskedRideCall,
} from '../lib/maskedCall';
import { normalizeNavIconModel, sanitizeHexColor } from '../lib/navIcons';
import { downloadReceiptPdf } from '../lib/receiptPdf';
import { DEFAULT_PRESETS } from '../lib/storageSync';
import type {
  ActiveRideCall,
  CentralSettings,
  ClientProfile,
  DriverProfile,
  GeoSuggestion,
  MaskedCallTarget,
  NavIconPreference,
  PaymentMethod,
  PendingStopRequest,
  ReceiptRecord,
  Ride,
  RideMessage,
  RideStop,
  ThemeMode,
} from '../types';
import { AddressAutocomplete } from './AddressAutocomplete';
import { ErrorBoundary } from './ErrorBoundary';
import { LeafletMap, type MapMarkerItem } from './LeafletMap';
import { MaskedCallModal } from './MaskedCallModal';
import { PixModal } from './PixModal';
import { PWAInstallButton } from './PWAInstallButton';

interface ClientRequestViewProps {
  user: User | null;
  centralSettings: CentralSettings;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onGoogleLogin: () => Promise<void>;
  onOpenSupport: () => void;
  onExitClientMode?: () => void;
}

const PASSENGER_PROFILE_STORAGE_KEY = 'driver_passenger_profile';

function getInitialPassengerProfile(fallbackName: string): {
  name: string;
  phone: string;
  photoUrl: string;
} {
  let savedName = '';
  let savedPhone = '';
  let savedPhoto = '';
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(PASSENGER_PROFILE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          name?: string;
          phone?: string;
          photoUrl?: string;
        };
        savedName = parsed.name || '';
        savedPhone = parsed.phone || '';
        savedPhoto = parsed.photoUrl || '';
      }
    } catch {
      // ignore
    }
    const params = new URLSearchParams(window.location.search);
    const urlNome = params.get('nome')?.trim();
    const urlTel = params.get('tel')?.trim();
    if (urlNome) savedName = urlNome;
    if (urlTel) savedPhone = urlTel;
  }
  return {
    name: savedName || fallbackName,
    phone: savedPhone,
    photoUrl: savedPhoto,
  };
}

function buildPassengerReceiptRecord(ride: Ride): ReceiptRecord {
  const basePlusExtras = Number((ride.finalFare ?? ride.estimatedFare ?? 0).toFixed(2));
  const pendingDebtAmount = Number((ride.pendingDebtAmount || 0).toFixed(2));
  const totalFare = Number((basePlusExtras + pendingDebtAmount).toFixed(2));
  return {
    id: ride.id,
    ownerUid: ride.passengerUid,
    rideId: ride.id,
    clientName: ride.passengerName || 'Passageiro',
    clientPhone: ride.passengerPhone || '',
    originAddress: ride.originAddress,
    destAddress: ride.destAddress,
    stopsCount: ride.stops?.length || 0,
    distanceKm: ride.distanceKm || 0,
    durationMin: (ride.movingMin || ride.durationMin || 0) + (ride.stoppedOpenRideMin || 0),
    stoppedOpenRideMin: ride.stoppedOpenRideMin || 0,
    tollAmount: ride.tollAmount || 0,
    pendingDebtAmount,
    debitFeePercent: ride.debitFeePercent || 0,
    fare: totalFare,
    paymentMethod: ride.paymentMethod || 'pix',
    installments: ride.installments || 1,
    platformFeePercent: 0,
    platformFeeAmount: 0,
    netAmount: totalFare,
    dateStr: new Date().toISOString().slice(0, 10),
    statusLabel: 'Concluída',
  };
}

export const ClientRequestView: React.FC<ClientRequestViewProps> = ({
  user,
  centralSettings,
  theme,
  onToggleTheme,
  onGoogleLogin,
  onOpenSupport,
  onExitClientMode,
}) => {
  const initialProfile = useMemo(
    () => getInitialPassengerProfile(user?.displayName || ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [passengerName, setPassengerName] = useState(initialProfile.name);
  const [passengerPhone, setPassengerPhone] = useState(initialProfile.phone);
  const [passengerPhotoUrl, setPassengerPhotoUrl] = useState(initialProfile.photoUrl);
  const [lookedUpProfile, setLookedUpProfile] = useState<ClientProfile | null>(null);
  const [lookingUpPhone, setLookingUpPhone] = useState(false);

  const [originText, setOriginText] = useState('');
  const [destText, setDestText] = useState('');
  const [originCoord, setOriginCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [destCoord, setDestCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [stops, setStops] = useState<RideStop[]>([]);
  const [newStopText, setNewStopText] = useState('');
  const [newStopCoord, setNewStopCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [showAddStopBox, setShowAddStopBox] = useState(false);

  const [pickingMode, setPickingMode] = useState<'origin' | 'dest' | null>(null);
  const [routeCoords, setRouteCoords] = useState<[number, number][]>([]);
  const [distanceKm, setDistanceKm] = useState(0);
  const [durationMin, setDurationMin] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');

  const [activeRide, setActiveRide] = useState<Ride | null>(null);
  const activeRideRef = useRef<Ride | null>(null);
  activeRideRef.current = activeRide;

  // Solicitação de parada extra / troca de destino durante a corrida ativa
  const [inRideChangeMode, setInRideChangeMode] = useState<'add_stop' | 'change_dest' | null>(null);
  const [inRideAddrText, setInRideAddrText] = useState('');
  const [inRideAddrCoord, setInRideAddrCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [sendingStopReq, setSendingStopReq] = useState(false);

  const [driverIconPref, setDriverIconPref] = useState<NavIconPreference | null>(null);
  const [driverHeading, setDriverHeading] = useState<number | null>(null);
  const prevDriverPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastPassengerRouteRef = useRef<{
    lat: number;
    lng: number;
    key: string;
    time: number;
  } | null>(null);

  const [chatMessages, setChatMessages] = useState<RideMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const chatBoxRef = useRef<HTMLDivElement | null>(null);
  const chatSeenIdsRef = useRef<Set<string>>(new Set());
  const chatInitialLoadedRef = useRef(false);

  const [showPixModal, setShowPixModal] = useState(false);
  const [ratingRide, setRatingRide] = useState<Ride | null>(null);
  const [lastCompletedRide, setLastCompletedRide] = useState<Ride | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [showGoogleFallback, setShowGoogleFallback] = useState(false);

  // Chamada mascarada direta no app (sem expor telefones)
  const [localCall, setLocalCall] = useState<ActiveRideCall | null>(null);
  const [callStarting, setCallStarting] = useState(false);
  const [callMuted, setCallMuted] = useState(false);
  const [callError, setCallError] = useState('');
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());

  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const syncedCall = activeRide?.activeCall || null;
  const displayCall =
    syncedCall && !dismissedCallIdsRef.current.has(syncedCall.callId)
      ? syncedCall
      : localCall && !dismissedCallIdsRef.current.has(localCall.callId)
      ? localCall
      : null;

  useEffect(() => {
    if (!syncedCall) {
      setLocalCall(null);
      return;
    }
    if (syncedCall.status === 'encerrada') {
      dismissedCallIdsRef.current.add(syncedCall.callId);
      setLocalCall(null);
      setCallMuted(false);
      return;
    }
    setLocalCall(syncedCall);
  }, [syncedCall?.callId, syncedCall?.status, syncedCall?.connectedAtMs]);

  useEffect(() => {
    if (
      !activeRide ||
      !displayCall ||
      displayCall.target !== 'central' ||
      displayCall.status !== 'chamando' ||
      displayCall.callerUid !== user?.uid
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void answerMaskedRideCall(activeRide.id, displayCall)
        .then(setLocalCall)
        .catch(() => {});
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [
    activeRide?.id,
    displayCall?.callId,
    displayCall?.target,
    displayCall?.status,
    displayCall?.callerUid,
    user?.uid,
  ]);

  const handleStartProtectedCall = async (target: MaskedCallTarget) => {
    if (!activeRide || callStarting) return;
    unlockCallAudio(false);
    setCallStarting(true);
    setCallError('');
    setCallMuted(false);
    try {
      const activeUser = user || (await ensurePassengerAuth().catch(() => null));
      if (!activeUser) {
        throw new Error('Autenticação necessária para iniciar chamada no aplicativo.');
      }
      const started = await startMaskedRideCall({
        rideId: activeRide.id,
        target,
        callerRole: 'passenger',
        callerUid: activeUser.uid,
      });
      dismissedCallIdsRef.current.delete(started.callId);
      setLocalCall(started);
    } catch (err) {
      const msg = translateFriendlyError(err);
      setCallError(msg);
      setErrorMsg(msg);
    } finally {
      setCallStarting(false);
    }
  };

  const handleAnswerProtectedCall = async () => {
    if (!activeRide || !displayCall) return;
    try {
      const answered = await answerMaskedRideCall(activeRide.id, displayCall);
      setLocalCall(answered);
    } catch (err) {
      setCallError(translateFriendlyError(err));
    }
  };

  const handleEndProtectedCall = async () => {
    const targetCall = displayCall;
    if (targetCall) {
      dismissedCallIdsRef.current.add(targetCall.callId);
    }
    setLocalCall(null);
    setCallMuted(false);
    setCallError('');
    if (activeRide && targetCall) {
      await endMaskedRideCall(activeRide.id, targetCall).catch(() => {});
    }
  };

  useEffect(() => {
    if (user) {
      setShowGoogleFallback(false);
      return;
    }
    void ensurePassengerAuth().catch(() => {});
  }, [user]);

  useEffect(() => {
    if (user?.displayName && !passengerName) {
      setPassengerName(user.displayName);
    }
  }, [user?.displayName, passengerName]);

  useEffect(() => {
    try {
      localStorage.setItem(
        PASSENGER_PROFILE_STORAGE_KEY,
        JSON.stringify({
          name: passengerName,
          phone: passengerPhone,
          photoUrl: passengerPhotoUrl,
        })
      );
    } catch {
      // ignore
    }
  }, [passengerName, passengerPhone, passengerPhotoUrl]);

  // Busca automática por telefone com debounce de 400ms e cache local
  useEffect(() => {
    const digits = normalizePhoneDigits(passengerPhone);
    if (digits.length < 8) {
      setLookedUpProfile(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLookingUpPhone(true);
      void lookupClientProfileByPhone(passengerPhone)
        .then((profile) => {
          if (cancelled) return;
          setLookedUpProfile(profile);
          if (profile) {
            if (profile.name && !passengerName.trim()) {
              setPassengerName(profile.name);
            }
            if (profile.photoUrl && !passengerPhotoUrl) {
              setPassengerPhotoUrl(profile.photoUrl);
            }
          }
        })
        .finally(() => {
          if (!cancelled) setLookingUpPhone(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [passengerPhone]);

  useEffect(() => {
    if (activeRide && activeRide.status !== 'aguardando') {
      setStatusMsg('');
    }
  }, [activeRide?.id, activeRide?.status]);

  const preset = DEFAULT_PRESETS[0];

  const estimatedFare = useMemo(() => {
    if (!originCoord || !destCoord || distanceKm <= 0) return 0;
    return computeRideFare({
      baseFare: preset.baseFare,
      perKm: preset.perKm,
      perMin: preset.perMin,
      minFare: preset.minFare,
      distanceKm,
      movingMin: durationMin,
      stopsCount: stops.length,
    }).total;
  }, [originCoord, destCoord, distanceKm, durationMin, stops.length, preset]);

  const pendingDebtAmount = lookedUpProfile?.pendingDebtAmount || 0;
  const pendingDebtCount = lookedUpProfile?.pendingDebtCount || 0;
  const isBlockedByDebt = Boolean(
    lookedUpProfile?.blockedByDebt || pendingDebtCount >= 2
  );
  const totalWithPending = Number((estimatedFare + pendingDebtAmount).toFixed(2));

  useEffect(() => {
    if (!originCoord || !destCoord) {
      setDistanceKm(0);
      setDurationMin(0);
      setRouteCoords([]);
      return;
    }
    void calculateRoute(originCoord, destCoord, stops).then((res) => {
      setDistanceKm(res.distanceKm);
      setDurationMin(res.durationMin);
      setRouteCoords(res.coordinates);
    });
  }, [originCoord, destCoord, stops]);

  // Calcula rota ao vivo e direção do veículo durante corrida ativa
  useEffect(() => {
    if (!activeRide) {
      prevDriverPosRef.current = null;
      lastPassengerRouteRef.current = null;
      return;
    }

    const hasDriver =
      typeof activeRide.driverLat === 'number' &&
      typeof activeRide.driverLng === 'number';
    if (hasDriver) {
      const curr = { lat: activeRide.driverLat!, lng: activeRide.driverLng! };
      if (
        prevDriverPosRef.current &&
        distanceMeters(
          prevDriverPosRef.current.lat,
          prevDriverPosRef.current.lng,
          curr.lat,
          curr.lng
        ) >= 8
      ) {
        setDriverHeading(computeBearingDeg(prevDriverPosRef.current, curr));
      }
      prevDriverPosRef.current = curr;
    }

    const isGoingToPickup =
      activeRide.status === 'a_caminho' || activeRide.status === 'aceita';
    const start =
      hasDriver && activeRide.status !== 'aguardando'
        ? { lat: activeRide.driverLat!, lng: activeRide.driverLng! }
        : { lat: activeRide.originLat, lng: activeRide.originLng };
    const end = isGoingToPickup
      ? { lat: activeRide.originLat, lng: activeRide.originLng }
      : { lat: activeRide.destLat, lng: activeRide.destLng };

    const routeStops = isGoingToPickup ? [] : activeRide.stops || [];
    const routeKey = `${activeRide.id}:${activeRide.status}:${routeStops.length}:${activeRide.destLat}`;
    const last = lastPassengerRouteRef.current;
    const now = Date.now();
    const moved = last ? distanceMeters(last.lat, last.lng, start.lat, start.lng) : 9999;
    if (last && last.key === routeKey && (moved < 75 || now - last.time < 9000)) {
      return;
    }
    lastPassengerRouteRef.current = {
      lat: start.lat,
      lng: start.lng,
      key: routeKey,
      time: now,
    };

    void calculateRoute(start, end, routeStops).then((res) => {
      setRouteCoords(res.coordinates);
    });
  }, [
    activeRide?.id,
    activeRide?.status,
    activeRide?.driverLat,
    activeRide?.driverLng,
    activeRide?.originLat,
    activeRide?.originLng,
    activeRide?.destLat,
    activeRide?.destLng,
    activeRide?.stops?.length,
  ]);

  // Acompanha corrida ativa do passageiro
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(
      collection(db, 'rides'),
      where('passengerUid', '==', user.uid),
      where('status', 'in', [
        'aguardando',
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
          const prev = activeRideRef.current;
          setActiveRide(null);
          if (prev) {
            void getDoc(doc(db, 'rides', prev.id))
              .then((finishedSnap) => {
                if (finishedSnap.exists()) {
                  const data = { ...(finishedSnap.data() as Ride), id: finishedSnap.id };
                  if (data.status === 'concluida') {
                    setRatingRide(data);
                    setLastCompletedRide(data);
                  }
                } else if (prev.status === 'aguardando_pagamento') {
                  setRatingRide(prev);
                  setLastCompletedRide(prev);
                }
              })
              .catch(() => {
                if (prev.status === 'aguardando_pagamento') {
                  setRatingRide(prev);
                  setLastCompletedRide(prev);
                }
              });
          }
          return;
        }
        const d = snap.docs[0];
        setActiveRide({ ...(d.data() as Ride), id: d.id });
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );
    return unsub;
  }, [user?.uid]);

  // Chat em tempo real ordenado com auto-rolagem e bip
  useEffect(() => {
    chatSeenIdsRef.current.clear();
    chatInitialLoadedRef.current = false;
    if (!activeRide?.id) {
      setChatMessages([]);
      return;
    }
    const q = query(
      collection(db, 'rides', activeRide.id, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsub = onSnapshot(q, (snap) => {
      const newestFirst = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as RideMessage),
      }));
      const list = [...newestFirst].reverse();

      if (!chatInitialLoadedRef.current) {
        list.forEach((m) => chatSeenIdsRef.current.add(m.id));
        chatInitialLoadedRef.current = true;
      } else {
        let hasIncomingFromDriver = false;
        list.forEach((m) => {
          if (!chatSeenIdsRef.current.has(m.id)) {
            chatSeenIdsRef.current.add(m.id);
            if (m.senderUid !== user?.uid) {
              hasIncomingFromDriver = true;
            }
          }
        });
        if (hasIncomingFromDriver) {
          playChatMessageBeep();
        }
      }
      setChatMessages(list);
    });
    return unsub;
  }, [activeRide?.id, user?.uid]);

  useEffect(() => {
    const el = chatBoxRef.current;
    if (!el) return;
    window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [chatMessages.length, chatMessages[chatMessages.length - 1]?.id]);

  // Preferência visual do veículo do motorista
  useEffect(() => {
    const dUid = activeRide?.driverUid;
    if (!dUid || !user) {
      setDriverIconPref(null);
      return;
    }
    let cancelled = false;
    void getDoc(doc(db, 'drivers', dUid))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const data = snap.data() as DriverProfile;
        setDriverIconPref({
          model: normalizeNavIconModel(data.navIconModel),
          color: sanitizeHexColor(data.navIconColor, '#10B981'),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeRide?.driverUid, user]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressPhotoFile(file, 400, 0.78);
      setPassengerPhotoUrl(compressed);
    } catch {
      setErrorMsg('Não foi possível processar a imagem selecionada.');
    }
  };

  const handleAddPreRideStop = () => {
    if (!newStopCoord || !newStopText.trim()) return;
    setStops((prev) => [
      ...prev,
      {
        id: `st-${Date.now()}`,
        address: newStopText.trim(),
        lat: newStopCoord.lat,
        lng: newStopCoord.lng,
      },
    ]);
    setNewStopText('');
    setNewStopCoord(null);
    setShowAddStopBox(false);
  };

  const handleMapClick = (lat: number, lng: number) => {
    if (!pickingMode) return;
    const target = pickingMode;
    setPickingMode(null);
    void reverseGeocode(lat, lng).then((addr) => {
      if (target === 'origin') {
        setOriginText(addr);
        setOriginCoord({ lat, lng });
      } else {
        setDestText(addr);
        setDestCoord({ lat, lng });
      }
    });
  };

  const handleMarkerDragEnd = (id: string, lat: number, lng: number) => {
    if (activeRide) return;
    void reverseGeocode(lat, lng).then((addr) => {
      if (id === 'orig') {
        setOriginText(addr);
        setOriginCoord({ lat, lng });
      } else if (id === 'dest') {
        setDestText(addr);
        setDestCoord({ lat, lng });
      }
    });
  };

  const handleRequestLiveRide = async () => {
    unlockCallAudio(false);
    setErrorMsg('');
    setStatusMsg('');

    const cleanName = passengerName.trim() || user?.displayName?.trim() || '';
    const cleanPhoneDigits = passengerPhone.replace(/\D/g, '');
    if (!cleanName || cleanPhoneDigits.length < 8) {
      setErrorMsg('Informe seu nome completo e telefone com DDD para chamar o motorista.');
      return;
    }

    if (isBlockedByDebt) {
      setErrorMsg(
        'Você atingiu o limite de pendências em aberto (2 ou mais). Regularize com o motorista ou via Central antes de chamar uma nova corrida.'
      );
      return;
    }

    if (!originCoord || !destCoord || !originText.trim() || !destText.trim()) {
      setErrorMsg('Informe o endereço de origem e destino para chamar o motorista.');
      return;
    }

    setSubmitting(true);
    try {
      let activeUser = user;
      if (!activeUser) {
        try {
          activeUser = await ensurePassengerAuth();
          setShowGoogleFallback(false);
        } catch (authErr) {
          const raw = authErr instanceof Error ? authErr.message : String(authErr);
          if (
            raw.includes('operation-not-allowed') ||
            raw.includes('admin-restricted-operation')
          ) {
            setShowGoogleFallback(true);
          }
          setErrorMsg(translateFriendlyError(authErr));
          return;
        }
      }

      const savedProfile = await upsertClientProfile({
        phone: passengerPhone.trim(),
        name: cleanName,
        photoUrl: passengerPhotoUrl || null,
      }).catch(() => lookedUpProfile);

      const boardingCode = Math.floor(1000 + Math.random() * 9000).toString();
      const rideRef = doc(collection(db, 'rides'));

      await setDoc(rideRef, {
        id: rideRef.id,
        passengerUid: activeUser.uid,
        passengerName: cleanName,
        passengerPhone: passengerPhone.trim() || '',
        passengerPhotoUrl: passengerPhotoUrl || savedProfile?.photoUrl || null,
        passengerRatingAvg: savedProfile?.rating ?? 5.0,
        passengerRegisteredAt:
          savedProfile?.registeredAtStr || new Date().toLocaleDateString('pt-BR'),
        driverUid: null,
        driverName: null,
        driverVehicle: null,
        driverLat: null,
        driverLng: null,
        originAddress: originText.trim(),
        originLat: originCoord.lat,
        originLng: originCoord.lng,
        destAddress: destText.trim(),
        destLat: destCoord.lat,
        destLng: destCoord.lng,
        stops,
        distanceKm,
        durationMin,
        estimatedFare,
        pendingDebtAmount: savedProfile?.pendingDebtAmount || 0,
        pendingDebtRideId: savedProfile?.pendingRideId || null,
        creditorDriverUid: savedProfile?.creditorDriverUid || null,
        creditorDriverName: savedProfile?.creditorDriverName || null,
        creditorPixKey: savedProfile?.creditorPixKey || null,
        pendingSettled: false,
        boardingCode,
        finalFare: null,
        paymentMethod,
        installments: 1,
        status: 'aguardando',
        rideType: 'padrao',
        scheduledAt: null,
        recurrence: null,
        recordingActive: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setLastCompletedRide(null);
      setStatusMsg('Chamado enviado! Procurando motorista próximo...');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendInRideStopRequest = async () => {
    if (!activeRide || !inRideChangeMode || !inRideAddrCoord || !inRideAddrText.trim()) return;
    setSendingStopReq(true);
    setErrorMsg('');
    try {
      const currentStops = activeRide.stops || [];
      const nextStops =
        inRideChangeMode === 'add_stop'
          ? [
              ...currentStops,
              {
                id: `st-${Date.now()}`,
                address: inRideAddrText.trim(),
                lat: inRideAddrCoord.lat,
                lng: inRideAddrCoord.lng,
                addedDuringRide: true,
              },
            ]
          : currentStops;
      const nextDest =
        inRideChangeMode === 'change_dest'
          ? inRideAddrCoord
          : { lat: activeRide.destLat, lng: activeRide.destLng };

      const recalculated = await calculateRoute(
        { lat: activeRide.originLat, lng: activeRide.originLng },
        nextDest,
        nextStops
      );
      const nextTotal = computeRideFare({
        baseFare: preset.baseFare,
        perKm: preset.perKm,
        perMin: preset.perMin,
        minFare: preset.minFare,
        distanceKm: recalculated.distanceKm,
        movingMin: recalculated.durationMin,
        stoppedOpenRideMin: activeRide.stoppedOpenRideMin || 0,
        stopsCount: nextStops.length,
        tollAmount: activeRide.tollAmount || 0,
      }).total;

      const extraBaseFee =
        inRideChangeMode === 'add_stop' ? Number((preset.baseFare * 1.1).toFixed(2)) : 0;
      const reqPayload: PendingStopRequest = {
        id: `req-${Date.now()}`,
        type: inRideChangeMode,
        address: inRideAddrText.trim(),
        lat: inRideAddrCoord.lat,
        lng: inRideAddrCoord.lng,
        extraBaseFee,
        estimatedDelta: Number((nextTotal - activeRide.estimatedFare).toFixed(2)),
        newEstimatedFare: nextTotal,
        newDistanceKm: recalculated.distanceKm,
        newDurationMin: recalculated.durationMin,
        requestedAtMs: Date.now(),
        expiresAtMs: Date.now() + 30000,
        status: 'pendente',
      };

      await updateDoc(doc(db, 'rides', activeRide.id), {
        pendingStopRequest: reqPayload,
        updatedAt: serverTimestamp(),
      });
      setInRideChangeMode(null);
      setInRideAddrText('');
      setInRideAddrCoord(null);
      setStatusMsg('Solicitação enviada ao motorista (prazo de 30 segundos para aceite).');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setSendingStopReq(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!activeRide || !user || !clean || sendingChat) return;
    unlockCallAudio(false);
    setSendingChat(true);
    setChatInput('');
    try {
      await addDoc(collection(db, 'rides', activeRide.id, 'messages'), {
        rideId: activeRide.id,
        senderUid: user.uid,
        senderRole: 'passenger',
        senderName: passengerName || user.displayName || 'Passageiro',
        text: clean.slice(0, 600),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setChatInput(clean);
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setSendingChat(false);
    }
  };

  const handleCancelRide = async () => {
    if (!activeRide) return;
    try {
      await updateDoc(doc(db, 'rides', activeRide.id), {
        status: 'cancelada',
        updatedAt: serverTimestamp(),
      });
      setStatusMsg('Solicitação cancelada.');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleSubmitDriverRating = async () => {
    if (!ratingRide) return;
    try {
      await updateDoc(doc(db, 'rides', ratingRide.id), {
        driverRating: stars,
        driverComment: comment.trim().slice(0, 300) || null,
        updatedAt: serverTimestamp(),
      });
      setRatingRide(null);
      setStars(5);
      setComment('');
      setStatusMsg('Obrigado pela sua avaliação!');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleDownloadPassengerPdf = async (ride: Ride) => {
    setDownloadingPdf(true);
    setErrorMsg('');
    try {
      const receipt = buildPassengerReceiptRecord(ride);
      const fileName = await downloadReceiptPdf(
        receipt,
        ride.driverName || `Motorista ${BRAND_NAME}`
      );
      setStatusMsg(`Recibo PDF gerado: ${fileName}`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível gerar o recibo em PDF.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const mapMarkers: MapMarkerItem[] = useMemo(() => {
    const list: MapMarkerItem[] = [];
    if (activeRide) {
      list.push({
        id: 'orig',
        lat: activeRide.originLat,
        lng: activeRide.originLng,
        label: `Embarque: ${activeRide.originAddress}`,
        kind: 'origin',
      });
      (activeRide.stops || []).forEach((st, idx) => {
        list.push({
          id: `stop-${st.id || idx}`,
          lat: st.lat,
          lng: st.lng,
          label: `Parada ${idx + 1}: ${st.address}`,
          kind: 'stop',
          stopOrder: idx + 1,
        });
      });
      list.push({
        id: 'dest',
        lat: activeRide.destLat,
        lng: activeRide.destLng,
        label: `Destino: ${activeRide.destAddress}`,
        kind: 'dest',
      });
      if (activeRide.driverLat && activeRide.driverLng) {
        list.push({
          id: 'drv',
          lat: activeRide.driverLat,
          lng: activeRide.driverLng,
          label: `Motorista: ${activeRide.driverName || BRAND_NAME}`,
          kind: 'driver',
          heading: driverHeading,
          iconModel: driverIconPref?.model || 'seta',
          iconColor: driverIconPref?.color || '#10B981',
        });
      }
      return list;
    }

    if (originCoord) {
      list.push({
        id: 'orig',
        lat: originCoord.lat,
        lng: originCoord.lng,
        label: `Embarque: ${originText}`,
        kind: 'origin',
        draggable: true,
      });
    }
    stops.forEach((st, idx) => {
      list.push({
        id: `pre-stop-${st.id}`,
        lat: st.lat,
        lng: st.lng,
        label: `Parada ${idx + 1}: ${st.address}`,
        kind: 'stop',
        stopOrder: idx + 1,
      });
    });
    if (destCoord) {
      list.push({
        id: 'dest',
        lat: destCoord.lat,
        lng: destCoord.lng,
        label: `Destino: ${destText}`,
        kind: 'dest',
        draggable: true,
      });
    }
    return list;
  }, [
    activeRide,
    originCoord,
    destCoord,
    stops,
    originText,
    destText,
    driverHeading,
    driverIconPref,
  ]);

  const rideStatusTitle = activeRide
    ? activeRide.status === 'aguardando'
      ? 'Procurando motorista próximo...'
      : activeRide.status === 'aceita' ||
        activeRide.status === 'a_caminho' ||
        activeRide.status === 'em_andamento'
      ? 'Corrida aceita em andamento'
      : 'Aguardando confirmação do pagamento'
    : '';

  const rideStatusDetail = activeRide
    ? activeRide.status === 'a_caminho' || activeRide.status === 'aceita'
      ? 'Motorista a caminho do embarque'
      : activeRide.status === 'em_andamento'
      ? 'Em viagem até o destino'
      : ''
    : '';

  const activeIsSplitPix = Boolean(
    activeRide &&
      activeRide.pendingDebtAmount &&
      activeRide.pendingDebtAmount > 0 &&
      activeRide.creditorDriverUid &&
      activeRide.driverUid &&
      activeRide.creditorDriverUid !== activeRide.driverUid
  );

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 overflow-x-clip space-y-5 px-2.5 sm:px-4 pt-4 sm:pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
      {/* Barra superior do Passageiro */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-3.5 sm:p-4 w-full min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={BRAND_EMBLEM_URL}
            alt={`Escudo oficial ${BRAND_NAME}`}
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded-full object-cover border border-[#D61F1F]/70 bg-black shrink-0 shadow-sm"
          />
          <div className="min-w-0">
            <h1 className="text-base font-extrabold tracking-tight text-black dark:text-white truncate">
              {BRAND_NAME} {BRAND_PASSENGER_SUBTITLE}
            </h1>
            <p className="text-[11px] font-bold text-zinc-700 dark:text-zinc-200 truncate">
              {BRAND_NAME} · Corridas Ao Vivo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <PWAInstallButton label="Instalar Driver Passageiro" />
          <button
            type="button"
            onClick={onOpenSupport}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] px-3.5 text-xs font-semibold text-black dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap"
          >
            <Bot className="h-3.5 w-3.5 text-emerald-500" />
            Suporte / Central
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] hover:bg-zinc-200 dark:hover:bg-zinc-800 shrink-0"
            aria-label={theme === 'dark' ? 'Ativar modo Dia' : 'Ativar modo Noite'}
            title={theme === 'dark' ? 'Modo Dia' : 'Modo Noite'}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-zinc-900" />
            )}
          </button>
          {onExitClientMode && (
            <button
              type="button"
              onClick={onExitClientMode}
              className="min-h-[42px] rounded-xl bg-zinc-950 dark:bg-white px-3.5 text-xs font-semibold text-white dark:text-black hover:opacity-90 whitespace-nowrap"
            >
              Modo Motorista
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {statusMsg}
        </div>
      )}

      {!activeRide && lastCompletedRide && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/40 bg-white dark:bg-black p-4 w-full min-w-0">
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
              Última corrida concluída
            </div>
            <div className="text-sm font-bold text-black dark:text-white break-words">
              {lastCompletedRide.destAddress} ·{' '}
              {formatCurrency(
                (lastCompletedRide.finalFare ?? lastCompletedRide.estimatedFare) +
                  (lastCompletedRide.pendingDebtAmount || 0)
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadPassengerPdf(lastCompletedRide)}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-bold text-white dark:text-black hover:opacity-90 disabled:opacity-50"
          >
            <FileText className="h-4 w-4 text-[#D61F1F]" />
            {downloadingPdf ? 'Gerando PDF...' : 'Baixar Recibo em PDF'}
          </button>
        </div>
      )}

      {activeRide ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start w-full min-w-0">
          <div className="lg:col-span-7 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-3.5 sm:p-4 space-y-3 w-full min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-emerald-600 dark:text-emerald-300">
                  {rideStatusTitle}
                </div>
                {rideStatusDetail && (
                  <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                    {rideStatusDetail}
                  </div>
                )}
                <div className="mt-0.5 text-sm font-bold text-black dark:text-white break-words">
                  {activeRide.driverName
                    ? `${activeRide.driverName} · ${activeRide.driverVehicle}`
                    : 'Aguardando aceite na central'}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xl font-extrabold text-black dark:text-white tabular-nums">
                  {formatCurrency(
                    (activeRide.finalFare ?? activeRide.estimatedFare) +
                      (activeRide.pendingDebtAmount || 0)
                  )}
                </div>
                {(activeRide.pendingDebtAmount || 0) > 0 && (
                  <div className="text-[11px] font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                    Atual {formatCurrency(activeRide.finalFare ?? activeRide.estimatedFare)} + Pend.{' '}
                    {formatCurrency(activeRide.pendingDebtAmount || 0)}
                  </div>
                )}
              </div>
            </div>

            {/* Chamada protegida sem exposição de telefone */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={callStarting || !activeRide.driverUid}
                onClick={() => void handleStartProtectedCall('counterpart')}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Ligar Motorista
              </button>
              <button
                type="button"
                disabled={callStarting}
                onClick={() => void handleStartProtectedCall('central')}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#D61F1F]/50 bg-[#D61F1F]/10 px-3 text-xs font-bold text-[#D61F1F] dark:text-red-300 hover:bg-[#D61F1F]/20 disabled:opacity-50"
              >
                <Headset className="h-3.5 w-3.5" />
                Central DRIVER
              </button>
            </div>

            {/* Código Numérico de Embarque de 4 Dígitos */}
            {activeRide.boardingCode &&
              ['aguardando', 'aceita', 'a_caminho'].includes(activeRide.status) && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-200">
                    <KeyRound className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    Informe ao motorista no embarque:
                  </div>
                  <div className="font-mono text-2xl font-black tracking-widest text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {activeRide.boardingCode}
                  </div>
                </div>
              )}

            {/* Status da solicitação de parada extra / mudança de destino */}
            {activeRide.pendingStopRequest && (
              <div
                className={`rounded-xl border p-3 text-xs font-semibold ${
                  activeRide.pendingStopRequest.status === 'pendente'
                    ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                    : activeRide.pendingStopRequest.status === 'aceita'
                    ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                    : 'border-red-300 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                }`}
              >
                {activeRide.pendingStopRequest.status === 'pendente' &&
                  `Aguardando motorista aceitar (${activeRide.pendingStopRequest.address}) — prazo de 30s...`}
                {activeRide.pendingStopRequest.status === 'aceita' &&
                  `Alteração aceita pelo motorista! Novo valor: ${formatCurrency(
                    activeRide.pendingStopRequest.newEstimatedFare
                  )}.`}
                {(activeRide.pendingStopRequest.status === 'recusada' ||
                  activeRide.pendingStopRequest.status === 'expirada') &&
                  'Solicitação recusada ou expirada após 30s. Rota e valor originais mantidos.'}
              </div>
            )}

            <ErrorBoundary fallbackTitle="Mapa de acompanhamento indisponível" compact>
              <LeafletMap
                markers={mapMarkers}
                routeCoords={routeCoords}
                heightClass="h-[260px] sm:h-[320px] landscape:h-[62dvh] lg:h-96"
              />
            </ErrorBoundary>

            {/* Botões durante corrida ativa: Parada Extra, Trocar Destino, Pix/Dividido, Cancelar */}
            <div className="flex flex-wrap gap-2">
              {['aceita', 'a_caminho', 'em_andamento'].includes(activeRide.status) &&
                activeRide.pendingStopRequest?.status !== 'pendente' && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setInRideChangeMode((prev) =>
                          prev === 'add_stop' ? null : 'add_stop'
                        )
                      }
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-400/60 bg-amber-50 dark:bg-amber-950/30 px-3 text-xs font-bold text-amber-800 dark:text-amber-200"
                    >
                      <Plus className="h-3.5 w-3.5" /> Parada Extra
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setInRideChangeMode((prev) =>
                          prev === 'change_dest' ? null : 'change_dest'
                        )
                      }
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] px-3 text-xs font-bold text-zinc-900 dark:text-white"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[#D61F1F]" /> Alterar Destino
                    </button>
                  </>
                )}

              {activeRide.paymentMethod === 'pix' && activeRide.driverPixKey && (
                <button
                  type="button"
                  onClick={() => setShowPixModal(true)}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"
                >
                  <QrCode className="h-4 w-4" />
                  {activeIsSplitPix ? 'Ver Pix Dividido' : 'Ver QR Code Pix'}
                </button>
              )}
            </div>

            {inRideChangeMode && (
              <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3 space-y-2.5">
                <AddressAutocomplete
                  label={
                    inRideChangeMode === 'add_stop'
                      ? 'Endereço da Parada Extra (+ taxa de embarque + 10%)'
                      : 'Novo Endereço de Destino'
                  }
                  value={inRideAddrText}
                  onChangeText={(txt) => {
                    setInRideAddrText(txt);
                    if (!txt.trim()) setInRideAddrCoord(null);
                  }}
                  onSelectLocation={(loc) =>
                    setInRideAddrCoord({ lat: loc.lat, lng: loc.lng })
                  }
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={sendingStopReq || !inRideAddrCoord}
                    onClick={() => void handleSendInRideStopRequest()}
                    className="min-h-[40px] flex-1 rounded-xl bg-emerald-600 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {sendingStopReq ? 'Enviando...' : 'Solicitar ao Motorista (30s)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setInRideChangeMode(null)}
                    className="min-h-[40px] rounded-xl border border-zinc-400 dark:border-zinc-700 px-3 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {['aguardando', 'aceita', 'a_caminho'].includes(activeRide.status) && (
              <button
                type="button"
                onClick={() => void handleCancelRide()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-red-300 dark:border-red-700 text-xs font-semibold text-[#DC2626] dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <XCircle className="h-4 w-4" />
                Cancelar Corrida
              </button>
            )}
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 space-y-3 w-full min-w-0">
            <h3 className="text-sm font-bold text-black dark:text-white">
              Chat com o Motorista
            </h3>
            <div
              ref={chatBoxRef}
              className="h-56 overflow-y-auto space-y-2 rounded-xl bg-[#F6F6F6] dark:bg-black border border-transparent dark:border-zinc-700 p-3 scroll-smooth"
            >
              {chatMessages.length === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-200">
                  Envie uma mensagem para combinar detalhes do embarque.
                </p>
              ) : (
                chatMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      m.senderUid === user?.uid ? 'items-end' : 'items-start'
                    }`}
                  >
                    <span className="text-[10px] font-semibold text-zinc-600 dark:text-zinc-200">
                      {m.senderName}
                    </span>
                    <div
                      className={`rounded-xl px-3 py-1.5 text-xs ${
                        m.senderUid === user?.uid
                          ? 'bg-zinc-950 text-white dark:bg-white dark:text-black'
                          : 'bg-white dark:bg-[#18181B] text-black dark:text-white border border-[#E5E7EB] dark:border-zinc-700'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={(e) => void handleSendChat(e)} className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onFocus={() => unlockCallAudio(false)}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Mensagem para o motorista..."
                className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3 text-xs text-black dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingChat || !chatInput.trim()}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
                aria-label="Enviar mensagem"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4 sm:gap-5 w-full min-w-0">
          {/* 1. Solicitar Corrida */}
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 sm:p-5 space-y-4 w-full min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-black dark:text-white">
                  Solicitar Corrida
                </h2>
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-200 mt-0.5">
                  Cadastro rápido sem senha: digite seu telefone para buscar seu perfil automaticamente.
                </p>
              </div>
              {lookingUpPhone && (
                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Buscando cadastro...
                </span>
              )}
            </div>

            {/* Foto opcional comprimida (<= 400x400) + Iniciais + Telefone + Nome */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 w-full min-w-0">
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="relative h-14 w-14 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-zinc-900 overflow-hidden flex items-center justify-center text-sm font-black text-white hover:opacity-90"
                  title="Adicionar foto opcional para facilitar identificação no embarque"
                >
                  {passengerPhotoUrl ? (
                    <img
                      src={passengerPhotoUrl}
                      alt="Sua foto"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span>{getInitials(passengerName)}</span>
                  )}
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white border border-black">
                    <Camera className="h-3 w-3" />
                  </span>
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handlePhotoUpload(e)}
                  className="hidden"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 w-full min-w-0">
                <input
                  type="tel"
                  value={passengerPhone}
                  onChange={(e) => setPassengerPhone(e.target.value)}
                  placeholder="Seu telefone / WhatsApp ((00) 00000-0000)"
                  className="w-full min-w-0 min-h-[46px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-black dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                />
                <input
                  type="text"
                  value={passengerName}
                  onChange={(e) => setPassengerName(e.target.value)}
                  placeholder="Seu nome completo"
                  className="w-full min-w-0 min-h-[46px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-black dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                />
              </div>
            </div>

            {/* Alerta de pendência única ou bloqueio */}
            {isBlockedByDebt && (
              <div className="rounded-xl border border-red-400 bg-red-50 dark:bg-red-950/40 p-3 flex items-start gap-2 text-xs text-red-800 dark:text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                <div>
                  <strong>Novas corridas bloqueadas:</strong> existem {pendingDebtCount} corridas pendentes ({formatCurrency(pendingDebtAmount)}). Quite seus débitos com a central ou motorista para voltar a solicitar.
                </div>
              </div>
            )}

            {!isBlockedByDebt && pendingDebtCount === 1 && pendingDebtAmount > 0 && (
              <div className="rounded-xl border border-amber-400/60 bg-amber-50 dark:bg-amber-950/30 p-3 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  Você possui <strong>1 corrida pendente ({formatCurrency(pendingDebtAmount)})</strong>. Você pode fazer mais 1 corrida extra e o total será somado e discriminado ao final.
                </div>
              </div>
            )}

            {/* Origem + Paradas + Destino */}
            <div className="flex gap-3">
              <div
                className="flex flex-col items-center pt-10 pb-5 shrink-0"
                aria-hidden="true"
              >
                <span className="h-3 w-3 rounded-full bg-[#16A34A] ring-4 ring-[#16A34A]/15" />
                <span className="my-1.5 w-0.5 flex-1 bg-zinc-300 dark:bg-zinc-700" />
                <span className="h-3 w-3 rounded-sm bg-[#DC2626] ring-4 ring-[#DC2626]/15" />
              </div>

              <div className="flex-1 min-w-0 space-y-3">
                <AddressAutocomplete
                  label="Onde você está?"
                  value={originText}
                  onChangeText={(txt) => {
                    setOriginText(txt);
                    if (!txt.trim()) setOriginCoord(null);
                  }}
                  onSelectLocation={(loc: GeoSuggestion) =>
                    setOriginCoord({ lat: loc.lat, lng: loc.lng })
                  }
                  onRequestMapPick={() =>
                    setPickingMode((p) => (p === 'origin' ? null : 'origin'))
                  }
                  isPickingOnMap={pickingMode === 'origin'}
                  allowGps
                />

                {stops.map((st, idx) => (
                  <div
                    key={st.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2 text-xs"
                  >
                    <span className="truncate font-semibold text-zinc-900 dark:text-white">
                      Parada {idx + 1}: {st.address}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setStops((prev) => prev.filter((item) => item.id !== st.id))
                      }
                      className="text-red-600 hover:text-red-500 shrink-0"
                      aria-label="Remover parada"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}

                {showAddStopBox ? (
                  <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3 space-y-2">
                    <AddressAutocomplete
                      label="Endereço da parada extra"
                      value={newStopText}
                      onChangeText={(t) => {
                        setNewStopText(t);
                        if (!t.trim()) setNewStopCoord(null);
                      }}
                      onSelectLocation={(loc) => setNewStopCoord({ lat: loc.lat, lng: loc.lng })}
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!newStopCoord}
                        onClick={handleAddPreRideStop}
                        className="min-h-[38px] flex-1 rounded-xl bg-amber-500 text-xs font-bold text-zinc-950 disabled:opacity-50"
                      >
                        Confirmar Parada (+ {formatCurrency(preset.baseFare * 1.1)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddStopBox(false)}
                        className="min-h-[38px] rounded-xl border border-zinc-400 dark:border-zinc-700 px-3 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAddStopBox(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-300 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Adicionar parada (+ {formatCurrency(preset.baseFare * 1.1)})
                  </button>
                )}

                <AddressAutocomplete
                  label="Para onde vamos?"
                  value={destText}
                  onChangeText={(txt) => {
                    setDestText(txt);
                    if (!txt.trim()) setDestCoord(null);
                  }}
                  onSelectLocation={(loc: GeoSuggestion) =>
                    setDestCoord({ lat: loc.lat, lng: loc.lng })
                  }
                  onRequestMapPick={() =>
                    setPickingMode((p) => (p === 'dest' ? null : 'dest'))
                  }
                  isPickingOnMap={pickingMode === 'dest'}
                />
              </div>
            </div>
          </div>

          {/* 2. Mapa MapLibre */}
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-3.5 sm:p-4 space-y-2.5 w-full min-w-0">
            <div className="flex items-center justify-between text-xs font-semibold text-zinc-700 dark:text-white">
              <span className="break-words">
                {pickingMode
                  ? `Toque no mapa para marcar ${pickingMode === 'origin' ? 'o embarque' : 'o destino'}`
                  : 'Mapa da Rota MapLibre (2D/3D/Satélite · arraste os pinos para ajustar)'}
              </span>
            </div>
            <ErrorBoundary fallbackTitle="Mapa indisponível" compact>
              <LeafletMap
                markers={mapMarkers}
                routeCoords={routeCoords}
                onMapClick={handleMapClick}
                onMarkerDragEnd={handleMarkerDragEnd}
                heightClass="h-[260px] sm:h-[320px] landscape:h-[58dvh] lg:h-[380px]"
              />
            </ErrorBoundary>
          </div>

          {/* 3. Chamar + Discriminação de Valor + Pagamento */}
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 sm:p-5 space-y-4 w-full min-w-0">
            <button
              type="button"
              disabled={submitting || isBlockedByDebt}
              onClick={() => void handleRequestLiveRide()}
              className="inline-flex min-h-[52px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50 text-center leading-tight"
            >
              <Navigation className="h-4 w-4 shrink-0" />
              <span>{submitting ? 'Enviando chamado...' : 'Chamar Motorista Ao Vivo'}</span>
            </button>

            {showGoogleFallback && !user && (
              <button
                type="button"
                onClick={() => void onGoogleLogin()}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] px-4 text-xs font-semibold text-zinc-900 dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800"
              >
                <LogIn className="h-3.5 w-3.5" />
                Entrar com Google (alternativa)
              </button>
            )}

            <div className="rounded-xl bg-[#F6F6F6] dark:bg-black p-3.5 sm:p-4 border border-[#E5E7EB] dark:border-zinc-700 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                    {pendingDebtAmount > 0 ? 'Corrida Atual' : 'Valor Estimado'}
                  </div>
                  <div className="text-2xl font-extrabold text-black dark:text-white tabular-nums">
                    {formatCurrency(estimatedFare)}
                  </div>
                </div>
                <div className="text-right text-xs font-semibold text-zinc-700 dark:text-zinc-200 tabular-nums shrink-0">
                  <div className="font-bold text-black dark:text-white">
                    {distanceKm.toFixed(1)} km
                  </div>
                  <div>{durationMin} min</div>
                </div>
              </div>

              {pendingDebtAmount > 0 && (
                <div className="border-t border-zinc-300 dark:border-zinc-700 pt-2 space-y-1 text-xs">
                  <div className="flex justify-between font-semibold text-amber-700 dark:text-amber-300">
                    <span>Pendência anterior em aberto:</span>
                    <span className="tabular-nums">{formatCurrency(pendingDebtAmount)}</span>
                  </div>
                  <div className="flex justify-between font-black text-sm text-black dark:text-white">
                    <span>Total Geral a Pagar:</span>
                    <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(totalWithPending)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-700 dark:text-white">
                Formas de pagamento no carro
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['pix', 'dinheiro', 'debito', 'credito'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`min-h-[42px] min-w-0 px-2 rounded-xl text-xs font-semibold capitalize transition-colors ${
                      paymentMethod === m
                        ? 'bg-zinc-950 text-white dark:bg-white dark:text-black'
                        : 'bg-[#F6F6F6] dark:bg-[#18181B] border border-transparent dark:border-zinc-700 text-zinc-800 dark:text-white'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rodapé interno sem expor telefone da central */}
      <footer className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-800 bg-white dark:bg-[#121214] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={BRAND_EMBLEM_URL}
            alt={BRAND_NAME}
            referrerPolicy="no-referrer"
            className="h-6 w-6 rounded-full object-cover border border-[#D61F1F]/60 bg-black shrink-0"
          />
          <span className="font-bold text-zinc-900 dark:text-white truncate">
            {BRAND_NAME} · Atendimento ao Passageiro
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenSupport}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500 text-brand-crisp whitespace-nowrap"
        >
          <Bot className="h-3.5 w-3.5" />
          Atendimento Interno / Central
        </button>
      </footer>

      {activeRide && (
        <PixModal
          open={showPixModal}
          onClose={() => setShowPixModal(false)}
          pixKey={activeRide.driverPixKey || centralSettings.pixKey || ''}
          merchantName={activeRide.driverName || BRAND_NAME}
          merchantCity={centralSettings.pixCity || 'SALVADOR'}
          amount={activeRide.finalFare ?? activeRide.estimatedFare}
          splitTarget={
            activeIsSplitPix
              ? {
                  label: `Pendência Anterior (${activeRide.creditorDriverName || 'Motorista Credor'})`,
                  pixKey: activeRide.creditorPixKey || '',
                  merchantName: activeRide.creditorDriverName || BRAND_NAME,
                  merchantCity: centralSettings.pixCity || 'SALVADOR',
                  amount: activeRide.pendingDebtAmount || 0,
                }
              : null
          }
        />
      )}

      {ratingRide && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
          onClick={() => setRatingRide(null)}
        >
          <div
            className="w-full max-w-sm max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-black dark:text-white">
                Corrida Concluída — Avaliar Motorista
              </h3>
              <button
                type="button"
                onClick={() => setRatingRide(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                aria-label="Fechar avaliação"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </div>
            <div className="flex justify-center gap-2">
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} type="button" onClick={() => setStars(s)} className="p-1">
                  <Star
                    className={`h-7 w-7 ${
                      s <= stars ? 'fill-amber-400 text-amber-400' : 'text-zinc-400'
                    }`}
                  />
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Deixe um elogio ou comentário..."
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black p-3 text-xs text-black dark:text-white"
            />
            <div className="space-y-2">
              <button
                type="button"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPassengerPdf(ratingRide)}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] text-xs font-bold text-black dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800"
              >
                <FileText className="h-4 w-4 text-[#D61F1F]" />
                {downloadingPdf ? 'Gerando Recibo PDF...' : 'Baixar Recibo em PDF'}
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitDriverRating()}
                className="min-h-[46px] w-full rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500"
              >
                Enviar Avaliação
              </button>
              <button
                type="button"
                onClick={() => setRatingRide(null)}
                className="min-h-[40px] w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      <MaskedCallModal
        open={Boolean(displayCall && displayCall.status !== 'encerrada')}
        calleeLabel={
          displayCall
            ? displayCall.target === 'central'
              ? 'Atendimento Central DRIVER'
              : displayCall.callerUid === user?.uid
              ? displayCall.calleeLabel
              : 'Motorista'
            : ''
        }
        status={displayCall?.status || 'chamando'}
        startedAtMs={displayCall?.startedAtMs || null}
        connectedAtMs={displayCall?.connectedAtMs || null}
        isIncoming={Boolean(
          displayCall &&
            displayCall.target === 'counterpart' &&
            displayCall.callerUid !== user?.uid
        )}
        muted={callMuted}
        errorMsg={callError}
        onToggleMute={() => setCallMuted((m) => !m)}
        onAnswer={() => void handleAnswerProtectedCall()}
        onEndCall={() => void handleEndProtectedCall()}
      />
    </div>
  );
};
