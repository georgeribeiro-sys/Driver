import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  DollarSign,
  FileCheck2,
  Headset,
  KeyRound,
  Lock,
  LogIn,
  MapPin,
  MessageCircle,
  Moon,
  PhoneCall,
  Power,
  QrCode,
  RefreshCw,
  Route,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Split,
  Star,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DriverCallEngine } from '../hooks/useDriverCallEngine';
import { playChatMessageBeep, unlockCallAudio } from '../lib/audioAlert';
import { BRAND_EMBLEM_URL, BRAND_NAME } from '../lib/brand';
import { getMaskedPhoneLast4, getPhoneLast4, upsertClientProfile } from '../lib/clientLookup';
import {
  deleteRideWithCloudMedia,
  getAutoCleanCloudEnabled,
} from '../lib/cloudCleanup';
import {
  db,
  hasValidStorageBucket,
  storage,
  translateFriendlyError,
} from '../lib/firebase';
import {
  calculateRoute,
  distanceMeters,
  formatCurrency,
  parseBrDecimal,
} from '../lib/geo';
import { compressPhotoFile, getInitials } from '../lib/imageUtils';
import {
  answerMaskedRideCall,
  endMaskedRideCall,
  startMaskedRideCall,
} from '../lib/maskedCall';
import { generatePixPayload, generateQrDataUrl } from '../lib/pix';
import { DEFAULT_INSTALLMENTS } from '../lib/storageSync';
import {
  uploadImageWithFallback,
  useResolvedMediaUrl,
} from '../lib/storageUpload';
import type {
  ActiveRideCall,
  CentralSettings,
  DriverPrivateProfile,
  DriverProfile,
  DriverTransferRecord,
  InstallmentInterest,
  MaskedCallTarget,
  NavIconPreference,
  PaymentMethod,
  ReceiptRecord,
  Ride,
  RideMessage,
  VehicleInspectionReport,
} from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import {
  LeafletMap,
  type MapMarkerItem,
  type NavigationTarget,
} from './LeafletMap';
import { LiveCameraCapture } from './LiveCameraCapture';
import { MaskedCallModal } from './MaskedCallModal';
import { NavIconSvg } from './NavIconCustomizerModal';
import { VehicleLiveInspection } from './VehicleLiveInspection';

interface AoVivoTabProps {
  user: User | null;
  onGoogleLogin: () => Promise<void>;
  driverProfile: DriverProfile | null;
  driverPrivate: DriverPrivateProfile | null;
  centralSettings: CentralSettings;
  installmentRates?: InstallmentInterest[];
  driverPixKey: string;
  driverPixCity: string;
  isAdminUser: boolean;
  navIconPref: NavIconPreference;
  callEngine: DriverCallEngine;
  onOpenIconCustomizer: () => void;
  onOpenAdm: () => void;
  onOpenSupport?: () => void;
  onSaveReceipt: (receipt: Omit<ReceiptRecord, 'id' | 'createdAt'>) => Promise<void>;
}

const RideChatPanel: React.FC<{
  rideId: string;
  userUid: string;
  driverName: string;
}> = ({ rideId, userUid, driverName }) => {
  const [messages, setMessages] = useState<RideMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initialLoadedRef = useRef(false);

  useEffect(() => {
    seenIdsRef.current.clear();
    initialLoadedRef.current = false;
    const q = query(
      collection(db, 'rides', rideId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docsNewestFirst = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as RideMessage),
        }));
        const list = [...docsNewestFirst].reverse();

        if (!initialLoadedRef.current) {
          list.forEach((m) => seenIdsRef.current.add(m.id));
          initialLoadedRef.current = true;
        } else {
          let hasIncomingFromPassenger = false;
          list.forEach((m) => {
            if (!seenIdsRef.current.has(m.id)) {
              seenIdsRef.current.add(m.id);
              if (m.senderUid !== userUid) {
                hasIncomingFromPassenger = true;
              }
            }
          });
          if (hasIncomingFromPassenger) {
            playChatMessageBeep();
          }
        }

        setMessages(list);
      },
      (err) => {
        console.error('Erro chat da corrida:', err);
      }
    );
    return unsub;
  }, [rideId, userUid]);

  useEffect(() => {
    const el = messagesBoxRef.current;
    if (!el) return;
    window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [messages.length, messages[messages.length - 1]?.id]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || sending) return;
    unlockCallAudio(false);
    setSending(true);
    setText('');
    try {
      await addDoc(collection(db, 'rides', rideId, 'messages'), {
        rideId,
        senderUid: userUid,
        senderRole: 'driver',
        senderName: driverName,
        text: clean.slice(0, 600),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      setText(clean);
      console.error('Erro ao enviar mensagem:', err);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h4 className="text-sm font-bold text-zinc-950 dark:text-white">
          Chat Rápido com o Passageiro
        </h4>
        <div className="flex flex-wrap gap-1.5">
          {['Estou chegando!', 'Cheguei no local'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                unlockCallAudio(false);
                setText(preset);
              }}
              className="rounded-lg bg-[#F6F6F6] dark:bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={messagesBoxRef}
        className="max-h-48 overflow-y-auto space-y-2 rounded-xl bg-[#F6F6F6] dark:bg-black p-3 scroll-smooth"
      >
        {messages.length === 0 ? (
          <p className="text-xs text-zinc-600 dark:text-zinc-200">
            Nenhuma mensagem trocada ainda nesta corrida.
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${
                m.senderUid === userUid ? 'items-end' : 'items-start'
              }`}
            >
              <span className="text-[10px] font-semibold text-zinc-600 dark:text-zinc-200 mb-0.5">
                {m.senderName}
              </span>
              <div
                className={`rounded-xl px-3 py-1.5 text-xs ${
                  m.senderUid === userUid
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-white border border-[#E5E7EB] dark:border-zinc-700'
                }`}
              >
                {m.text}
              </div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={(e) => void handleSend(e)} className="flex items-center gap-2 w-full min-w-0">
        <input
          type="text"
          value={text}
          onFocus={() => unlockCallAudio(false)}
          onChange={(e) => setText(e.target.value)}
          placeholder="Escreva uma mensagem rápida..."
          className="w-full min-w-0 min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3 text-xs text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
          aria-label="Enviar mensagem"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};

export const AoVivoTab: React.FC<AoVivoTabProps> = ({
  user,
  onGoogleLogin,
  driverProfile,
  driverPrivate,
  centralSettings,
  installmentRates = DEFAULT_INSTALLMENTS,
  driverPixKey,
  driverPixCity,
  isAdminUser,
  navIconPref,
  callEngine,
  onOpenIconCustomizer,
  onOpenAdm,
  onOpenSupport,
  onSaveReceipt,
}) => {
  const {
    driverCoords,
    driverHeading,
    activeRide,
    setActiveRide,
    movingMin,
    stoppedOpenRideMin,
    stopAlertSecondsLeft,
    documentAlerts,
    documentsExpiredBlocked,
    pendingTransfers,
    overdueTransferBlocked,
    handleAcceptStopRequest,
    handleRejectStopRequest,
    soundEnabled,
    setSoundEnabled,
    vibrationEnabled,
    setVibrationEnabled,
    ringtoneMode,
    setRingtoneMode,
    wakeLockActive,
    toggleWakeLock,
    handleToggleOnline,
    handleCreateTestRide,
    callError,
    callStatus,
  } = callEngine;

  // Estados do cadastro / vistoria (sem antecedentes criminais)
  const [regName, setRegName] = useState(user?.displayName || '');
  const [regPhone, setRegPhone] = useState('');
  const [regPixKey, setRegPixKey] = useState('');
  const [regVehicle, setRegVehicle] = useState('');
  const [regPlate, setRegPlate] = useState('');
  const [regColor, setRegColor] = useState('');
  const [regCnh, setRegCnh] = useState('');
  const [regCnhEar, setRegCnhEar] = useState(true);
  const [regCnhExpiry, setRegCnhExpiry] = useState('');
  const [regCrlv, setRegCrlv] = useState('');
  const [regCrlvExpiry, setRegCrlvExpiry] = useState('');
  const [selfieBlob, setSelfieBlob] = useState<Blob | null>(null);
  const [cnhFile, setCnhFile] = useState<File | null>(null);
  const [crlvFile, setCrlvFile] = useState<File | null>(null);
  const [vehicleInspectionReport, setVehicleInspectionReport] =
    useState<VehicleInspectionReport | null>(driverPrivate?.vehicleInspectionReport || null);
  const [submittingInspection, setSubmittingInspection] = useState(false);

  const [busyRideId, setBusyRideId] = useState<string | null>(null);
  const [rideRouteCoords, setRideRouteCoords] = useState<[number, number][]>([]);
  const [liveEtaMin, setLiveEtaMin] = useState<number | null>(null);
  const [liveRemainingKm, setLiveRemainingKm] = useState<number | null>(null);
  const [followSignal, setFollowSignal] = useState<number>(0);
  const [economyMode, setEconomyMode] = useState(false);

  // Embarque leve (4 dígitos + 4 últimos do celular + contingência sem código)
  const [boardingCodeInput, setBoardingCodeInput] = useState('');
  const [boardingError, setBoardingError] = useState('');

  // Repasses 24h entre motoristas
  const [transferMethodMap, setTransferMethodMap] = useState<Record<string, 'pix' | 'dinheiro'>>({});
  const [transferProofMap, setTransferProofMap] = useState<Record<string, string>>({});
  const [transferCashCodeMap, setTransferCashCodeMap] = useState<Record<string, string>>({});
  const [disputeReasonMap, setDisputeReasonMap] = useState<Record<string, string>>({});
  const [transferBusyId, setTransferBusyId] = useState<string | null>(null);
  const [createdTransferNotice, setCreatedTransferNotice] = useState('');

  const navCardRef = useRef<HTMLDivElement | null>(null);
  const lastNavFocusKeyRef = useRef<string>('');
  const lastRouteCalcRef = useRef<{
    lat: number;
    lng: number;
    time: number;
    key: string;
  } | null>(null);

  // Checkout obrigatório ao finalizar (com Pedágio, Débito %, Crédito %, Pendência e Pix Dividido)
  const [checkoutFare, setCheckoutFare] = useState('');
  const [tollInput, setTollInput] = useState('');
  const [checkoutMethod, setCheckoutMethod] = useState<PaymentMethod>('pix');
  const [debitFeeInput, setDebitFeeInput] = useState('1.99');
  const [creditInstallments, setCreditInstallments] = useState<number>(1);
  const [creditFeeInput, setCreditFeeInput] = useState('0');
  const [splitPixMode, setSplitPixMode] = useState<'split' | 'collect_all'>('split');

  const [checkoutPixQr, setCheckoutPixQr] = useState('');
  const [checkoutPixPayload, setCheckoutPixPayload] = useState('');
  const [creditorPixQr, setCreditorPixQr] = useState('');
  const [creditorPixPayload, setCreditorPixPayload] = useState('');

  // Avaliação pós-corrida + Bloqueio individual
  const [finishedRideForRating, setFinishedRideForRating] = useState<Ride | null>(null);
  const [passengerStars, setPassengerStars] = useState(5);
  const [passengerComment, setPassengerComment] = useState('');
  const [savingRating, setSavingRating] = useState(false);

  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Chamada mascarada direta no app (sem expor telefones)
  const [localCall, setLocalCall] = useState<ActiveRideCall | null>(null);
  const [callStarting, setCallStarting] = useState(false);
  const [callMuted, setCallMuted] = useState(false);
  const [maskedCallError, setMaskedCallError] = useState('');
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());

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

  // Canal da Central conecta automaticamente na simulação/ponte protegida após toque inicial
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
  }, [activeRide?.id, displayCall?.callId, displayCall?.target, displayCall?.status, displayCall?.callerUid, user?.uid]);

  const handleStartProtectedCall = async (target: MaskedCallTarget) => {
    if (!activeRide || !user || callStarting) return;
    unlockCallAudio(false);
    setCallStarting(true);
    setMaskedCallError('');
    setCallMuted(false);
    try {
      const started = await startMaskedRideCall({
        rideId: activeRide.id,
        target,
        callerRole: 'driver',
        callerUid: user.uid,
      });
      dismissedCallIdsRef.current.delete(started.callId);
      setLocalCall(started);
    } catch (err) {
      const msg = translateFriendlyError(err);
      setMaskedCallError(msg);
      setErrorMessage(msg);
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
      setMaskedCallError(translateFriendlyError(err));
    }
  };

  const handleEndProtectedCall = async () => {
    const targetCall = displayCall;
    if (targetCall) {
      dismissedCallIdsRef.current.add(targetCall.callId);
    }
    setLocalCall(null);
    setCallMuted(false);
    setMaskedCallError('');
    if (activeRide && targetCall) {
      await endMaskedRideCall(activeRide.id, targetCall).catch(() => {});
    }
  };

  useEffect(() => {
    if (user?.displayName && !regName) setRegName(user.displayName);
    if (driverProfile) {
      if (driverProfile.name && !regName) setRegName(driverProfile.name);
      if (driverProfile.vehicleModel && !regVehicle) setRegVehicle(driverProfile.vehicleModel);
      if (driverProfile.vehiclePlate && !regPlate) setRegPlate(driverProfile.vehiclePlate);
      if (driverProfile.vehicleColor && !regColor) setRegColor(driverProfile.vehicleColor);
      if (driverProfile.pixKey && !regPixKey) setRegPixKey(driverProfile.pixKey);
    }
    if (driverPrivate) {
      if (driverPrivate.phone && !regPhone) setRegPhone(driverPrivate.phone);
      if (driverPrivate.cnhNumber && !regCnh) setRegCnh(driverPrivate.cnhNumber);
      if (driverPrivate.cnhExpiryDate && !regCnhExpiry) setRegCnhExpiry(driverPrivate.cnhExpiryDate);
      if (driverPrivate.crlvNumber && !regCrlv) setRegCrlv(driverPrivate.crlvNumber);
      if (driverPrivate.crlvExpiryDate && !regCrlvExpiry) setRegCrlvExpiry(driverPrivate.crlvExpiryDate);
      if (driverPrivate.vehicleInspectionReport && !vehicleInspectionReport) {
        setVehicleInspectionReport(driverPrivate.vehicleInspectionReport);
      }
    }
  }, [user?.displayName, driverProfile, driverPrivate]);

  useEffect(() => {
    if (!regPixKey && driverPixKey) setRegPixKey(driverPixKey);
  }, [driverPixKey]);

  useEffect(() => {
    if (!activeRide) {
      setTollInput('');
      setBoardingCodeInput('');
      setBoardingError('');
      setEconomyMode(false);
      return;
    }
    setCheckoutFare(String(activeRide.finalFare ?? activeRide.estimatedFare ?? ''));
    setCheckoutMethod(activeRide.paymentMethod || 'pix');
    setCreditInstallments(activeRide.installments || 1);
    const matchingRate =
      installmentRates.find((r) => r.installments === (activeRide.installments || 1))
        ?.ratePercent ?? 0;
    setCreditFeeInput(String(activeRide.creditFeePercent ?? matchingRate));
    if (activeRide.debitFeePercent !== undefined) {
      setDebitFeeInput(String(activeRide.debitFeePercent));
    }
    if (activeRide.tollAmount !== undefined && activeRide.tollAmount > 0) {
      setTollInput(String(activeRide.tollAmount));
    }
  }, [activeRide?.id, activeRide?.status]);

  const handleSelectInstallments = (n: number) => {
    setCreditInstallments(n);
    const presetRate =
      installmentRates.find((r) => r.installments === n)?.ratePercent ?? 0;
    setCreditFeeInput(String(presetRate));
  };

  // Valores calculados do checkout
  const tollValue = useMemo(() => parseBrDecimal(tollInput), [tollInput]);
  const currentRideBaseValue = useMemo(() => {
    if (!activeRide) return 0;
    const raw = parseBrDecimal(checkoutFare);
    return raw > 0 ? raw : activeRide.estimatedFare;
  }, [activeRide, checkoutFare]);

  const currentRideWithToll = useMemo(
    () => Number((currentRideBaseValue + tollValue).toFixed(2)),
    [currentRideBaseValue, tollValue]
  );

  const pendingDebtPart = useMemo(
    () => Number((activeRide?.pendingDebtAmount || 0).toFixed(2)),
    [activeRide?.pendingDebtAmount]
  );

  const hasOtherCreditorPending = Boolean(
    activeRide &&
      user &&
      pendingDebtPart > 0 &&
      activeRide.creditorDriverUid &&
      activeRide.creditorDriverUid !== user.uid
  );

  const hasSplitPixReady = Boolean(
    hasOtherCreditorPending &&
      activeRide?.creditorPixKey?.trim() &&
      splitPixMode === 'split'
  );

  const subtotalBeforeCardFee = useMemo(
    () => Number((currentRideWithToll + pendingDebtPart).toFixed(2)),
    [currentRideWithToll, pendingDebtPart]
  );

  const cardFeePercent = useMemo(() => {
    if (checkoutMethod === 'debito') return Math.min(50, parseBrDecimal(debitFeeInput));
    if (checkoutMethod === 'credito') return Math.min(50, parseBrDecimal(creditFeeInput));
    return 0;
  }, [checkoutMethod, debitFeeInput, creditFeeInput]);

  const finalCheckoutTotal = useMemo(() => {
    if (checkoutMethod === 'debito' || checkoutMethod === 'credito') {
      return Number((subtotalBeforeCardFee * (1 + cardFeePercent / 100)).toFixed(2));
    }
    return subtotalBeforeCardFee;
  }, [subtotalBeforeCardFee, checkoutMethod, cardFeePercent]);

  const creditInstallmentValue = useMemo(
    () => Number((finalCheckoutTotal / Math.max(1, creditInstallments)).toFixed(2)),
    [finalCheckoutTotal, creditInstallments]
  );

  // Destaca automaticamente o mapa ao aceitar ou iniciar a corrida
  useEffect(() => {
    if (!activeRide) {
      lastNavFocusKeyRef.current = '';
      return;
    }
    const focusKey = `${activeRide.id}:${activeRide.status}`;
    if (
      focusKey !== lastNavFocusKeyRef.current &&
      ['aceita', 'a_caminho', 'em_andamento'].includes(activeRide.status)
    ) {
      lastNavFocusKeyRef.current = focusKey;
      setFollowSignal((s) => s + 1);
      window.requestAnimationFrame(() => {
        navCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [activeRide?.id, activeRide?.status]);

  // Atualiza rota, distância restante e ETA incluindo paradas intermediárias
  useEffect(() => {
    if (!activeRide) {
      setRideRouteCoords([]);
      setLiveEtaMin(null);
      setLiveRemainingKm(null);
      lastRouteCalcRef.current = null;
      return;
    }

    if (activeRide.status === 'aguardando_pagamento') {
      setLiveRemainingKm(0);
      setLiveEtaMin(0);
      return;
    }

    const isToPickup =
      activeRide.status === 'a_caminho' || activeRide.status === 'aceita';
    const target = isToPickup
      ? { lat: activeRide.originLat, lng: activeRide.originLng }
      : { lat: activeRide.destLat, lng: activeRide.destLng };
    const stopsForRoute = isToPickup ? [] : activeRide.stops || [];

    const directM = distanceMeters(
      driverCoords.lat,
      driverCoords.lng,
      target.lat,
      target.lng
    );
    const approxRoadKm = Number(((directM * 1.2) / 1000).toFixed(1));
    setLiveRemainingKm(approxRoadKm);
    setLiveEtaMin(Math.max(1, Math.round((approxRoadKm / 30) * 60)));

    const stopsSig = stopsForRoute.map((s) => `${s.lat.toFixed(4)},${s.lng.toFixed(4)}`).join('|');
    const routeKey = `${activeRide.id}:${activeRide.status}:${stopsSig}:${target.lat.toFixed(4)},${target.lng.toFixed(4)}`;
    const lastCalc = lastRouteCalcRef.current;
    const now = Date.now();
    const movedSinceCalc = lastCalc
      ? distanceMeters(lastCalc.lat, lastCalc.lng, driverCoords.lat, driverCoords.lng)
      : 9999;

    const shouldRefreshOsrm =
      !lastCalc ||
      lastCalc.key !== routeKey ||
      (movedSinceCalc >= 75 && now - lastCalc.time >= 9000);

    if (!shouldRefreshOsrm) return;

    lastRouteCalcRef.current = {
      lat: driverCoords.lat,
      lng: driverCoords.lng,
      time: now,
      key: routeKey,
    };

    let cancelled = false;
    void calculateRoute(driverCoords, target, stopsForRoute).then((res) => {
      if (cancelled) return;
      setRideRouteCoords(res.coordinates);
      setLiveRemainingKm(Number(res.distanceKm.toFixed(1)));
      setLiveEtaMin(res.durationMin);
    });

    return () => {
      cancelled = true;
    };
  }, [
    activeRide?.id,
    activeRide?.status,
    activeRide?.originLat,
    activeRide?.originLng,
    activeRide?.destLat,
    activeRide?.destLng,
    activeRide?.stops,
    driverCoords.lat,
    driverCoords.lng,
  ]);

  const effectiveDriverPixKey =
    driverProfile?.pixKey?.trim() || driverPixKey.trim() || centralSettings.pixKey.trim();

  // Gera Pix (único ou dividido para Cenário B)
  useEffect(() => {
    if (activeRide?.status !== 'aguardando_pagamento' || checkoutMethod !== 'pix') {
      setCheckoutPixQr('');
      setCheckoutPixPayload('');
      setCreditorPixQr('');
      setCreditorPixPayload('');
      return;
    }

    const amountForCurrent = hasSplitPixReady ? currentRideWithToll : finalCheckoutTotal;
    if (effectiveDriverPixKey && amountForCurrent > 0) {
      const payload = generatePixPayload({
        key: effectiveDriverPixKey,
        merchantName: driverProfile?.name || BRAND_NAME,
        merchantCity: driverPixCity || centralSettings.pixCity || 'São Paulo',
        amount: amountForCurrent,
        txid: activeRide.id.slice(0, 12),
      });
      setCheckoutPixPayload(payload);
      void generateQrDataUrl(payload, 200).then(setCheckoutPixQr);
    } else {
      setCheckoutPixQr('');
      setCheckoutPixPayload('');
    }

    if (hasSplitPixReady && activeRide.creditorPixKey && pendingDebtPart > 0) {
      const credPayload = generatePixPayload({
        key: activeRide.creditorPixKey,
        merchantName: activeRide.creditorDriverName || BRAND_NAME,
        merchantCity: centralSettings.pixCity || 'São Paulo',
        amount: pendingDebtPart,
        txid: (activeRide.pendingDebtRideId || activeRide.id).slice(0, 12),
      });
      setCreditorPixPayload(credPayload);
      void generateQrDataUrl(credPayload, 200).then(setCreditorPixQr);
    } else {
      setCreditorPixQr('');
      setCreditorPixPayload('');
    }
  }, [
    activeRide?.status,
    activeRide?.id,
    activeRide?.creditorPixKey,
    activeRide?.creditorDriverName,
    activeRide?.pendingDebtRideId,
    checkoutMethod,
    hasSplitPixReady,
    currentRideWithToll,
    finalCheckoutTotal,
    pendingDebtPart,
    effectiveDriverPixKey,
    driverPixCity,
    driverProfile?.name,
    centralSettings.pixCity,
  ]);

  const uploadInspectionFile = async (
    file: File | null,
    folder: string
  ): Promise<{ url: string; savedLocally: boolean }> => {
    if (!file || !user) return { url: '', savedLocally: false };
    if (file.type.startsWith('image/')) {
      const res = await uploadImageWithFallback(
        file,
        `inspections/${user.uid}/${folder}_${Date.now()}.jpg`,
        `driver_${folder}_${user.uid}`
      );
      return { url: res.url, savedLocally: res.savedLocally };
    }
    if (!hasValidStorageBucket) {
      return { url: '', savedLocally: false };
    }
    try {
      const storageRef = ref(
        storage,
        `inspections/${user.uid}/${folder}_${Date.now()}_${file.name}`
      );
      await uploadBytes(storageRef, file);
      return { url: await getDownloadURL(storageRef), savedLocally: false };
    } catch {
      return { url: '', savedLocally: false };
    }
  };

  const handleSubmitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!regName.trim() || !regPhone.trim() || !regVehicle.trim() || !regPlate.trim()) {
      setErrorMessage('Preencha nome, telefone, modelo do veículo e placa.');
      return;
    }
    if (!regCnhExpiry || !regCrlvExpiry) {
      setErrorMessage('Informe a data de validade da CNH e do CRLV.');
      return;
    }

    const existingSelfieUrl =
      driverProfile?.photoUrl || driverPrivate?.selfieUrl || '';
    if (!selfieBlob && !existingSelfieUrl) {
      setErrorMessage(
        'Tire sua foto real no ato usando a câmera antes de enviar o cadastro.'
      );
      return;
    }

    setSubmittingInspection(true);
    setErrorMessage('');
    setStatusMessage('');

    try {
      const [selfieResult, cnhResult, crlvResult] = await Promise.all([
        selfieBlob
          ? uploadImageWithFallback(
              selfieBlob,
              `inspections/${user.uid}/selfie_${Date.now()}.jpg`,
              `driver_selfie_${user.uid}`
            )
          : Promise.resolve({ url: existingSelfieUrl, savedLocally: false }),
        uploadInspectionFile(cnhFile, 'cnh'),
        uploadInspectionFile(crlvFile, 'crlv'),
      ]);

      const finalSelfieUrl = selfieResult.url || existingSelfieUrl;
      const anyLocalFallback =
        selfieResult.savedLocally || cnhResult.savedLocally || crlvResult.savedLocally;

      const todayIso = new Date().toISOString().slice(0, 10);
      const isDocExpiredNow = regCnhExpiry < todayIso || regCrlvExpiry < todayIso;
      const nextStatus = isDocExpiredNow
        ? 'bloqueado'
        : driverProfile?.status === 'bloqueado'
        ? 'pendente'
        : driverProfile?.status || 'pendente';

      await setDoc(doc(db, 'drivers', user.uid), {
        uid: user.uid,
        name: regName.trim(),
        vehicleModel: regVehicle.trim(),
        vehiclePlate: regPlate.trim().toUpperCase(),
        vehicleColor: regColor.trim() || 'Prata',
        photoUrl: finalSelfieUrl,
        pixKey: regPixKey.trim(),
        phone: regPhone.trim(),
        status: nextStatus,
        online: false,
        lat: driverCoords.lat,
        lng: driverCoords.lng,
        navIconModel: navIconPref.model,
        navIconColor: navIconPref.color,
        rating: driverProfile?.rating ?? 5,
        totalRides: driverProfile?.totalRides ?? 0,
        createdAt: driverProfile?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const cleanInspectionReport = vehicleInspectionReport
        ? {
            approved: Boolean(vehicleInspectionReport.approved),
            summary: String(vehicleInspectionReport.summary || '').slice(0, 400),
            plateVisible: Boolean(vehicleInspectionReport.plateVisible),
            exteriorCondition: String(vehicleInspectionReport.exteriorCondition || '').slice(0, 160),
            interiorCondition: String(vehicleInspectionReport.interiorCondition || '').slice(0, 160),
            alerts: (vehicleInspectionReport.alerts || []).slice(0, 6),
            inspectedAt: vehicleInspectionReport.inspectedAt,
          }
        : null;

      await setDoc(doc(db, 'drivers', user.uid, 'private', 'profile'), {
        driverId: user.uid,
        phone: regPhone.trim(),
        cnhNumber: regCnh.trim() || 'Não informada',
        cnhEar: regCnhEar,
        cnhExpiryDate: regCnhExpiry,
        crlvNumber: regCrlv.trim() || 'Não informado',
        crlvExpiryDate: regCrlvExpiry,
        cnhDocUrl: cnhResult.url || driverPrivate?.cnhDocUrl || '',
        crlvDocUrl: crlvResult.url || driverPrivate?.crlvDocUrl || '',
        selfieUrl: finalSelfieUrl,
        vehicleInspectionReport: cleanInspectionReport,
        inspectionStatus: nextStatus,
        notes: driverPrivate?.notes || '',
        blockedClients: driverPrivate?.blockedClients || [],
        createdAt: driverPrivate?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setSelfieBlob(null);
      setStatusMessage(
        anyLocalFallback
          ? 'Cadastro e vistoria enviados para aprovação! Foto comprimida e salva localmente com segurança.'
          : 'Cadastro, foto ao vivo, validade de documentos e vistoria enviados com sucesso!'
      );
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    } finally {
      setSubmittingInspection(false);
    }
  };

  // Embarque leve (código 4 dígitos, 4 últimos dígitos do telefone ou Iniciar sem código)
  const handleStartTripVerified = async (
    mode: 'code' | 'phone_last4' | 'bypass'
  ) => {
    if (!activeRide) return;
    setBoardingError('');
    setErrorMessage('');

    if (mode === 'code') {
      const expected = (activeRide.boardingCode || '').trim();
      const typed = boardingCodeInput.trim();
      if (!typed || (expected && typed !== expected)) {
        setBoardingError('Código de 4 dígitos incorreto. Confira com o passageiro ou use uma alternativa abaixo.');
        return;
      }
    }

    try {
      await updateDoc(doc(db, 'rides', activeRide.id), {
        status: 'em_andamento',
        boardingVerifiedBy: mode,
        recordingActive: false,
        updatedAt: serverTimestamp(),
      });
      setStatusMessage(
        mode === 'bypass'
          ? 'Corrida iniciada (modo sem código). Boa viagem!'
          : 'Embarque validado! Corrida iniciada.'
      );
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    }
  };

  const handleRequestCheckout = async () => {
    if (!activeRide) return;
    setErrorMessage('');
    try {
      await updateDoc(doc(db, 'rides', activeRide.id), {
        status: 'aguardando_pagamento',
        movingMin,
        stoppedOpenRideMin,
        recordingActive: false,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    }
  };

  const handleConfirmPaymentAndComplete = async (asPendingDebt = false) => {
    if (!activeRide || !user || !driverProfile) return;
    setErrorMessage('');
    setBusyRideId(activeRide.id);

    const requiresRepasseToCreditor = Boolean(
      !asPendingDebt &&
        hasOtherCreditorPending &&
        activeRide.creditorDriverUid &&
        pendingDebtPart > 0 &&
        !(checkoutMethod === 'pix' && hasSplitPixReady)
    );

    const cashCode4 = Math.floor(1000 + Math.random() * 9000).toString();

    try {
      const completedRideSnapshot: Ride = {
        ...activeRide,
        finalFare: finalCheckoutTotal,
        tollAmount: tollValue,
      };

      const transferDocId = requiresRepasseToCreditor
        ? doc(collection(db, 'driverTransfers')).id
        : null;

      await updateDoc(doc(db, 'rides', activeRide.id), {
        status: 'concluida',
        finalFare: finalCheckoutTotal,
        tollAmount: tollValue,
        movingMin,
        stoppedOpenRideMin,
        debitFeePercent: checkoutMethod === 'debito' ? cardFeePercent : 0,
        creditFeePercent: checkoutMethod === 'credito' ? cardFeePercent : 0,
        paymentMethod: checkoutMethod,
        installments: checkoutMethod === 'credito' ? creditInstallments : 1,
        paymentStatus: asPendingDebt ? 'pendente' : 'pago',
        pendingSettled: !asPendingDebt && pendingDebtPart > 0,
        transferLocked: Boolean(asPendingDebt || requiresRepasseToCreditor),
        transferStatus: requiresRepasseToCreditor
          ? 'pendente'
          : asPendingDebt
          ? 'pendente'
          : null,
        recordingActive: false,
        updatedAt: serverTimestamp(),
      });

      if (requiresRepasseToCreditor && transferDocId && activeRide.creditorDriverUid) {
        const nowMs = Date.now();
        await setDoc(doc(db, 'driverTransfers', transferDocId), {
          originalRideId: activeRide.pendingDebtRideId || activeRide.id,
          originalRideDate: new Date().toLocaleDateString('pt-BR'),
          originalRideOrigin: activeRide.originAddress,
          originalRideDest: activeRide.destAddress,
          settlementRideId: activeRide.id,
          amount: pendingDebtPart,
          collectorDriverUid: user.uid,
          collectorDriverName: driverProfile.name,
          collectorDriverPhone: driverPrivate?.phone || driverProfile.phone || '',
          collectorVehicle: `${driverProfile.vehicleModel} (${driverProfile.vehicleColor})`,
          collectorPlate: driverProfile.vehiclePlate,
          collectorPixKey: effectiveDriverPixKey || 'Chave não informada',
          creditorDriverUid: activeRide.creditorDriverUid,
          creditorDriverName: activeRide.creditorDriverName || 'Motorista credor',
          creditorPixKey: activeRide.creditorPixKey || '',
          cashCode4,
          status: 'pendente',
          dueAtMs: nowMs + 24 * 60 * 60 * 1000,
          createdAtMs: nowMs,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setCreatedTransferNotice(
          `Atenção: Você recebeu ${formatCurrency(
            pendingDebtPart
          )} da corrida pendente de ${
            activeRide.creditorDriverName || 'outro motorista'
          }. Transfira em até 24 horas via Pix ou dinheiro (código de conferência: ${cashCode4}) pelo Painel de Repasses abaixo, sob pena de bloqueio automático.`
        );
      }

      // Atualiza pendência do cliente em clientProfiles
      if (activeRide.passengerPhone) {
        if (asPendingDebt) {
          const prevCount = activeRide.pendingDebtAmount ? 1 : 0;
          const nextCount = prevCount + 1;
          await upsertClientProfile({
            phone: activeRide.passengerPhone,
            name: activeRide.passengerName,
            photoUrl: activeRide.passengerPhotoUrl,
            pendingDebtCount: nextCount,
            pendingDebtAmount: finalCheckoutTotal,
            pendingRideId: activeRide.id,
            creditorDriverUid: user.uid,
            creditorDriverName: driverProfile.name,
            creditorPixKey: effectiveDriverPixKey || null,
            blockedByDebt: nextCount >= 2,
          }).catch(() => {});
        } else {
          await upsertClientProfile({
            phone: activeRide.passengerPhone,
            name: activeRide.passengerName,
            photoUrl: activeRide.passengerPhotoUrl,
            pendingDebtCount: 0,
            pendingDebtAmount: 0,
            pendingRideId: null,
            creditorDriverUid: null,
            creditorDriverName: null,
            creditorPixKey: null,
            blockedByDebt: false,
          }).catch(() => {});
        }
      }

      const feePercent = centralSettings.feePercent || 0;
      const feeAmount = Number(((finalCheckoutTotal * feePercent) / 100).toFixed(2));
      await onSaveReceipt({
        ownerUid: user.uid,
        rideId: activeRide.id,
        clientName: activeRide.passengerName,
        clientPhone: activeRide.passengerPhone,
        originAddress: activeRide.originAddress,
        destAddress: activeRide.destAddress,
        stopsCount: activeRide.stops?.length || 0,
        distanceKm: activeRide.distanceKm,
        durationMin: activeRide.durationMin,
        stoppedOpenRideMin,
        tollAmount: tollValue,
        pendingDebtAmount: pendingDebtPart,
        debitFeePercent: checkoutMethod === 'debito' ? cardFeePercent : 0,
        fare: finalCheckoutTotal,
        paymentMethod: checkoutMethod,
        installments: checkoutMethod === 'credito' ? creditInstallments : 1,
        platformFeePercent: feePercent,
        platformFeeAmount: feeAmount,
        netAmount: Number((finalCheckoutTotal - feeAmount).toFixed(2)),
        transferLocked: Boolean(asPendingDebt || requiresRepasseToCreditor),
        transferId: transferDocId,
        transferStatus:
          requiresRepasseToCreditor || asPendingDebt ? 'pendente' : null,
        dateStr: new Date().toISOString().slice(0, 10),
      });

      await updateDoc(doc(db, 'drivers', user.uid), {
        totalRides: (driverProfile.totalRides || 0) + 1,
        updatedAt: serverTimestamp(),
      });

      setFinishedRideForRating(completedRideSnapshot);
      setActiveRide(null);
      setStatusMessage(
        asPendingDebt
          ? 'Corrida encerrada com pagamento pendente registrado.'
          : 'Pagamento confirmado e recibo salvo!'
      );
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    } finally {
      setBusyRideId(null);
    }
  };

  // Ações de Repasse 24h (Coletor envia comprovante Pix ou código 4 dígitos em Dinheiro; Credor confirma ou abre disputa)
  const handleSelectTransferProofPhoto = async (
    transferId: string,
    file: File | null
  ) => {
    if (!file) return;
    try {
      const dataUrl = await compressPhotoFile(file, 640, 0.72);
      setTransferProofMap((prev) => ({ ...prev, [transferId]: dataUrl }));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível ler o comprovante.'
      );
    }
  };

  const handleCollectorMarkTransferSent = async (tr: DriverTransferRecord) => {
    if (!tr.id) return;
    const method = transferMethodMap[tr.id] || 'pix';
    const proofPhotoUrl = transferProofMap[tr.id] || tr.proofPhotoUrl || '';
    const enteredCode = (transferCashCodeMap[tr.id] || '').trim();

    if (method === 'pix' && !proofPhotoUrl) {
      setErrorMessage('Para repasse via Pix, anexe a foto/comprovante da transferência.');
      return;
    }

    setTransferBusyId(tr.id);
    setErrorMessage('');
    try {
      await updateDoc(doc(db, 'driverTransfers', tr.id), {
        method,
        proofPhotoUrl: proofPhotoUrl || null,
        enteredCashCode: method === 'dinheiro' && enteredCode ? enteredCode : null,
        status: 'aguardando_confirmacao',
        collectorMarkedAt: new Date().toLocaleString('pt-BR'),
        updatedAt: serverTimestamp(),
      });
      setStatusMessage(
        'Comprovante registrado! Aguardando o motorista credor confirmar o recebimento.'
      );
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    } finally {
      setTransferBusyId(null);
    }
  };

  const handleCreditorConfirmOrDispute = async (
    tr: DriverTransferRecord,
    action: 'concluido' | 'em_disputa'
  ) => {
    if (!tr.id) return;
    setTransferBusyId(tr.id);
    setErrorMessage('');
    try {
      await updateDoc(doc(db, 'driverTransfers', tr.id), {
        status: action,
        creditorConfirmedAt:
          action === 'concluido' ? new Date().toLocaleString('pt-BR') : null,
        disputeReason:
          action === 'em_disputa'
            ? (disputeReasonMap[tr.id] || 'Divergência informada pelo credor').trim()
            : null,
        updatedAt: serverTimestamp(),
      });
      if (action === 'concluido') {
        if (tr.originalRideId) {
          await updateDoc(doc(db, 'rides', tr.originalRideId), {
            pendingSettled: true,
            paymentStatus: 'pago',
            transferLocked: false,
            transferStatus: 'concluido',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        if (tr.settlementRideId) {
          await updateDoc(doc(db, 'rides', tr.settlementRideId), {
            transferLocked: false,
            transferStatus: 'concluido',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
      setStatusMessage(
        action === 'concluido'
          ? 'Recebimento confirmado em dupla etapa! Repasse concluído.'
          : 'Disputa aberta! A Central analisará este repasse.'
      );
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    } finally {
      setTransferBusyId(null);
    }
  };

  const handleCancelActiveRide = async () => {
    if (!activeRide) return;
    const cancelledRide = activeRide;
    try {
      await updateDoc(doc(db, 'rides', cancelledRide.id), {
        status: 'cancelada',
        recordingActive: false,
        updatedAt: serverTimestamp(),
      });
      if (isAdminUser && getAutoCleanCloudEnabled() && !cancelledRide.transferLocked) {
        await deleteRideWithCloudMedia(cancelledRide.id, cancelledRide).catch(() => {});
      }
      setActiveRide(null);
      setStatusMessage('Corrida cancelada.');
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    }
  };

  const handleSubmitRating = async (blockClient: boolean) => {
    if (!finishedRideForRating || !user) return;
    setSavingRating(true);
    try {
      await updateDoc(doc(db, 'rides', finishedRideForRating.id), {
        passengerRating: passengerStars,
        passengerComment: passengerComment.trim().slice(0, 300) || null,
        updatedAt: serverTimestamp(),
      });

      if (blockClient && driverPrivate) {
        const nextBlocked = Array.from(
          new Set(
            [
              ...(driverPrivate.blockedClients || []),
              finishedRideForRating.passengerUid,
              finishedRideForRating.passengerPhone,
            ].filter(Boolean)
          )
        ).slice(0, 200);

        await updateDoc(doc(db, 'drivers', user.uid, 'private', 'profile'), {
          blockedClients: nextBlocked,
          updatedAt: serverTimestamp(),
        });
      }

      if (isAdminUser && getAutoCleanCloudEnabled() && !finishedRideForRating.transferLocked) {
        await deleteRideWithCloudMedia(
          finishedRideForRating.id,
          finishedRideForRating
        ).catch(() => {});
      }

      setFinishedRideForRating(null);
      setPassengerStars(5);
      setPassengerComment('');
      setStatusMessage(
        blockClient
          ? 'Avaliação enviada e passageiro bloqueado apenas para você.'
          : 'Avaliação registrada com sucesso!'
      );
    } catch (err) {
      setErrorMessage(translateFriendlyError(err));
    } finally {
      setSavingRating(false);
    }
  };

  const handleSkipRating = async () => {
    if (!finishedRideForRating) return;
    setSavingRating(true);
    try {
      if (isAdminUser && getAutoCleanCloudEnabled() && !finishedRideForRating.transferLocked) {
        await deleteRideWithCloudMedia(
          finishedRideForRating.id,
          finishedRideForRating
        ).catch(() => {});
      }
      setFinishedRideForRating(null);
      setPassengerStars(5);
      setPassengerComment('');
    } finally {
      setSavingRating(false);
    }
  };

  const activeMarkers: MapMarkerItem[] = useMemo(() => {
    if (!activeRide) {
      return [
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
    }
    const list: MapMarkerItem[] = [
      {
        id: 'driver',
        lat: driverCoords.lat,
        lng: driverCoords.lng,
        label: `Você (${driverProfile?.name || 'Motorista'})`,
        kind: 'driver',
        heading: driverHeading,
        iconModel: navIconPref.model,
        iconColor: navIconPref.color,
      },
      {
        id: 'origin',
        lat: activeRide.originLat,
        lng: activeRide.originLng,
        label: `Embarque: ${activeRide.originAddress}`,
        kind: 'origin',
      },
    ];
    (activeRide.stops || []).forEach((s, idx) => {
      list.push({
        id: `stop-${s.id || idx}`,
        lat: s.lat,
        lng: s.lng,
        label: `Parada ${idx + 1}: ${s.address}`,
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
    return list;
  }, [
    activeRide,
    driverCoords,
    driverHeading,
    driverProfile?.name,
    navIconPref.model,
    navIconPref.color,
  ]);

  const activeNavTarget: NavigationTarget | null = useMemo(() => {
    if (!activeRide || activeRide.status === 'aguardando_pagamento') return null;
    const isToPickup =
      activeRide.status === 'a_caminho' || activeRide.status === 'aceita';
    return isToPickup
      ? {
          lat: activeRide.originLat,
          lng: activeRide.originLng,
          label: 'Embarque do passageiro',
        }
      : {
          lat: activeRide.destLat,
          lng: activeRide.destLng,
          label: 'Destino final',
        };
  }, [activeRide]);

  const resolvedActivePassengerPhoto = useResolvedMediaUrl(activeRide?.passengerPhotoUrl);
  const passengerInitials = getInitials(activeRide?.passengerName || 'PS');

  // 1. Tela de login caso não autenticado
  if (!user || user.isAnonymous) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-8 text-center space-y-5">
        <img
          src={BRAND_EMBLEM_URL}
          alt={`Escudo oficial ${BRAND_NAME}`}
          referrerPolicy="no-referrer"
          className="mx-auto h-24 w-24 rounded-full object-cover border-2 border-[#D61F1F]/70 bg-black shadow-lg"
        />
        <div>
          <h2 className="text-xl font-bold text-zinc-950 dark:text-white">
            Central Ao Vivo · {BRAND_NAME}
          </h2>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-200">
            Entre com sua conta Google para enviar sua vistoria veicular ao vivo, cadastrar CNH/CRLV, ficar online e receber chamados em tempo real.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onGoogleLogin()}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-zinc-950 dark:bg-white px-5 py-3 text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity"
        >
          <LogIn className="h-4 w-4" />
          Entrar com Google
        </button>
        {onOpenSupport && (
          <button
            type="button"
            onClick={onOpenSupport}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 underline"
          >
            <Headset className="h-3.5 w-3.5" />
            Atendimento Interno / Suporte {BRAND_NAME}
          </button>
        )}
      </div>
    );
  }

  // 2. Tela de Cadastro / Vistoria se ainda não cadastrou ou não está aprovado
  if (!driverProfile || driverProfile.status !== 'aprovado') {
    const status = driverProfile?.status;
    return (
      <div className="mx-auto w-full max-w-2xl min-w-0 space-y-5">
        {status === 'pendente' && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full min-w-0">
            <div className="flex items-start gap-3 min-w-0">
              <FileCheck2 className="h-6 w-6 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                  Vistoria em Análise (Status: Pendente)
                </h3>
                <p className="mt-1 text-xs text-zinc-700 dark:text-zinc-100 break-words">
                  Seus dados, foto ao vivo, laudo do veículo e documentos foram recebidos para aprovação da central.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {onOpenSupport && (
                <button
                  type="button"
                  onClick={onOpenSupport}
                  className="min-h-[42px] rounded-xl border border-amber-400 bg-white dark:bg-black px-3 py-2 text-xs font-semibold text-zinc-950 dark:text-white"
                >
                  Chat Suporte
                </button>
              )}
              {isAdminUser && (
                <button
                  type="button"
                  onClick={onOpenAdm}
                  className="min-h-[42px] rounded-xl bg-zinc-950 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-950 whitespace-nowrap"
                >
                  Aprovar no ADM
                </button>
              )}
            </div>
          </div>
        )}

        {status === 'bloqueado' && (
          <div className="rounded-2xl border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/40 p-4 sm:p-5 flex items-start justify-between gap-3 w-full min-w-0">
            <div className="flex items-start gap-3 min-w-0">
              <ShieldAlert className="h-6 w-6 text-red-600 dark:text-red-300 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-red-800 dark:text-red-200">
                  Cadastro Bloqueado
                </h3>
                <p className="mt-1 text-xs text-red-700 dark:text-red-200 break-words">
                  {driverPrivate?.notes ||
                    `Renove sua CNH/CRLV ou envie atualização abaixo, ou fale com o suporte interno da ${BRAND_NAME}.`}
                </p>
              </div>
            </div>
            {onOpenSupport && (
              <button
                type="button"
                onClick={onOpenSupport}
                className="shrink-0 rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-white"
              >
                Abrir Suporte
              </button>
            )}
          </div>
        )}

        <form
          onSubmit={(e) => void handleSubmitInspection(e)}
          className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 sm:p-6 space-y-4"
        >
          <div>
            <h2 className="text-lg font-bold text-zinc-900 dark:text-white">
              Cadastro e Vistoria ao Vivo do Motorista
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-200">
              Informe dados pessoais, chave Pix para recebimento no carro, validade da CNH Cat. B (EAR) + CRLV e realize a vistoria do veículo pela câmera.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-100 mb-1">
                Nome Completo
              </label>
              <input
                type="text"
                required
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-white mb-1">
                WhatsApp com DDD
              </label>
              <input
                type="tel"
                required
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                placeholder="(00) 00000-0000"
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-white mb-1">
                Chave Pix do Motorista
              </label>
              <input
                type="text"
                value={regPixKey}
                onChange={(e) => setRegPixKey(e.target.value)}
                placeholder="CPF, telefone, e-mail ou aleatória"
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-white mb-1">
                Modelo do Veículo
              </label>
              <input
                type="text"
                required
                value={regVehicle}
                onChange={(e) => setRegVehicle(e.target.value)}
                placeholder="Ex: Renault Kwid Zen"
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-white mb-1">
                Placa
              </label>
              <input
                type="text"
                required
                value={regPlate}
                onChange={(e) => setRegPlate(e.target.value)}
                placeholder="ABC1D23"
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm uppercase text-zinc-950 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-white mb-1">
                Cor
              </label>
              <input
                type="text"
                value={regColor}
                onChange={(e) => setRegColor(e.target.value)}
                placeholder="Branco"
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-zinc-600 dark:text-white">
                Número da CNH (Cat. B)
              </label>
              <input
                type="text"
                required
                value={regCnh}
                onChange={(e) => setRegCnh(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
              <label className="block text-xs font-medium text-zinc-600 dark:text-white">
                Validade da CNH
              </label>
              <input
                type="date"
                required
                value={regCnhExpiry}
                onChange={(e) => setRegCnhExpiry(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
              <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-white pt-1">
                <input
                  type="checkbox"
                  checked={regCnhEar}
                  onChange={(e) => setRegCnhEar(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                CNH possui observação EAR
              </label>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-zinc-600 dark:text-white">
                Número do CRLV (Documento do Carro)
              </label>
              <input
                type="text"
                required
                value={regCrlv}
                onChange={(e) => setRegCrlv(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
              <label className="block text-xs font-medium text-zinc-600 dark:text-white">
                Validade / Exercício do CRLV
              </label>
              <input
                type="date"
                required
                value={regCrlvExpiry}
                onChange={(e) => setRegCrlvExpiry(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3.5 text-sm text-zinc-950 dark:text-white"
              />
            </div>
          </div>

          <LiveCameraCapture
            required
            label="Foto Real do Motorista (tirada no ato)"
            helperText="Obrigatório: tire uma foto sua agora pela câmera. Imagens da galeria não são aceitas."
            value={selfieBlob}
            existingUrl={driverProfile?.photoUrl || driverPrivate?.selfieUrl}
            defaultFacing="user"
            onCapture={setSelfieBlob}
          />

          <div className="grid grid-cols-2 gap-2.5 pt-1 w-full min-w-0">
            {[
              { label: 'Foto CNH (Câmera)', file: cnhFile, setter: setCnhFile },
              { label: 'Foto CRLV (Câmera)', file: crlvFile, setter: setCrlvFile },
            ].map((docItem) => (
              <label
                key={docItem.label}
                className="flex min-w-0 overflow-hidden cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 p-3 text-center hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <Camera className="h-4 w-4 text-zinc-600 dark:text-zinc-200 mb-1" />
                <span className="text-[11px] font-semibold text-zinc-700 dark:text-white">
                  {docItem.label}
                </span>
                <span className="mt-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300 truncate max-w-full">
                  {docItem.file ? docItem.file.name : 'Fotografar documento'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => docItem.setter(e.target.files?.[0] || null)}
                />
              </label>
            ))}
          </div>

          {/* Vistoria de Vídeo/Fotos ao Vivo Analisada por IA */}
          <VehicleLiveInspection
            vehicleModel={regVehicle}
            vehiclePlate={regPlate}
            vehicleColor={regColor}
            existingReport={vehicleInspectionReport}
            onReportGenerated={setVehicleInspectionReport}
          />

          {errorMessage && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
              {errorMessage}
            </div>
          )}
          {statusMessage && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300">
              {statusMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={submittingInspection}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-5 py-3 text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50"
          >
            {submittingInspection ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <ShieldCheck className="h-4 w-4" />
            )}
            {status === 'pendente' || status === 'bloqueado'
              ? 'Atualizar Vistoria e Documentos'
              : 'Enviar Cadastro e Vistoria'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-5 w-full max-w-full min-w-0">
      {/* Alertas de CNH/CRLV próximos do vencimento ou bloqueio por repasse vencido */}
      {(documentAlerts.length > 0 || overdueTransferBlocked) && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-3.5 space-y-1.5 text-xs">
          {documentAlerts.map((a) => (
            <div
              key={a.docName}
              className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#D61F1F]" />
              <span>
                {a.expired
                  ? `${a.docName} VENCIDA (${a.expiryDate}) — Regularize seu documento.`
                  : `Aviso de Vencimento: ${a.docName} vence em ${a.daysLeft} dia(s) (${a.expiryDate}).`}
              </span>
            </div>
          ))}
          {overdueTransferBlocked && (
            <div className="flex items-center gap-2 font-bold text-red-700 dark:text-red-300">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                Repasse acima de 24h em atraso! Regularize o pagamento no Painel de Repasses abaixo para desbloquear chamadas.
              </span>
            </div>
          )}
        </div>
      )}

      {createdTransferNotice && (
        <div className="rounded-2xl border border-amber-400 bg-amber-50 dark:bg-amber-950/40 p-4 flex items-start justify-between gap-3 text-xs text-amber-900 dark:text-amber-100">
          <div className="flex items-start gap-2">
            <DollarSign className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
            <span className="font-semibold">{createdTransferNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setCreatedTransferNotice('')}
            className="p-1 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Barra superior de Status Online / Pausado e Controles */}
      <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 w-full min-w-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => void handleToggleOnline()}
            disabled={!!activeRide || documentsExpiredBlocked || overdueTransferBlocked}
            className={`inline-flex min-h-[46px] max-w-full items-center gap-2 rounded-xl px-3.5 sm:px-5 py-2.5 text-xs sm:text-sm font-bold transition-colors min-w-0 ${
              driverProfile.online
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white text-brand-crisp'
                : 'bg-zinc-950 hover:bg-zinc-800 text-white dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200'
            } disabled:opacity-60`}
          >
            <Power className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {driverProfile.online ? 'ONLINE — Recebendo' : 'PAUSADO — Ficar Online'}
            </span>
          </button>

          <div className="min-w-0">
            <div className="text-sm font-bold text-zinc-950 dark:text-white truncate">
              {driverProfile.name}
            </div>
            <div className="text-xs text-zinc-500 dark:text-white break-words">
              {driverProfile.vehicleModel} · {driverProfile.vehiclePlate} ·{' '}
              {driverProfile.totalRides} corridas
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              unlockCallAudio();
              setSoundEnabled((v) => !v);
            }}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
              soundEnabled
                ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-[#E5E7EB] dark:border-zinc-700 text-zinc-600 dark:text-zinc-200'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            Toque
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !vibrationEnabled;
              setVibrationEnabled(next);
              if (next) unlockCallAudio(true);
            }}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
              vibrationEnabled
                ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-[#E5E7EB] dark:border-zinc-700 text-zinc-600 dark:text-zinc-200'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            Vibrar
          </button>

          <button
            type="button"
            onClick={() => {
              unlockCallAudio();
              setRingtoneMode((m) => (m === 'music' ? 'chime' : 'music'));
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-3 text-xs font-semibold text-zinc-700 dark:text-white"
          >
            <Bell className="h-3.5 w-3.5 text-[#D61F1F] dark:text-red-400" />
            {ringtoneMode === 'music' ? 'Toque: Missão' : 'Toque: Bip'}
          </button>

          <button
            type="button"
            onClick={() => void toggleWakeLock()}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
              wakeLockActive
                ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-[#E5E7EB] dark:border-zinc-700 text-zinc-600 dark:text-zinc-200'
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            Tela Ativa
          </button>

          <button
            type="button"
            onClick={onOpenIconCustomizer}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3 text-xs font-semibold text-zinc-800 dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800"
          >
            <NavIconSvg model={navIconPref.model} color={navIconPref.color} size={20} />
            Ícone
          </button>

          {driverProfile.online && !activeRide && (
            <button
              type="button"
              onClick={() => void handleCreateTestRide()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#F6F6F6] dark:bg-[#18181B] px-3 text-xs font-semibold text-zinc-900 dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800"
            >
              Simular Chamada
            </button>
          )}
        </div>
      </div>

      {(errorMessage || callError) && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3.5 flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMessage || callError}</span>
        </div>
      )}

      {(statusMessage || callStatus) && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage || callStatus}</span>
        </div>
      )}

      {/* Fluxo de Corrida Ativa */}
      {activeRide ? (
        <div
          ref={navCardRef}
          className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start w-full min-w-0 scroll-mt-16"
        >
          {/* Coluna do Mapa MapLibre em Tempo Real + Modo Economia */}
          <div className="lg:col-span-7 space-y-4 w-full min-w-0">
            {/* Alerta de 30s para Parada Extra ou Alteração de Destino durante a corrida */}
            {activeRide.pendingStopRequest?.status === 'pendente' && (
              <div className="rounded-2xl border-2 border-amber-500 bg-amber-50 dark:bg-amber-950/70 p-4 space-y-3 shadow-lg animate-pulse">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-amber-900 dark:text-amber-200">
                    <MapPin className="h-4 w-4 text-[#D61F1F]" />
                    {activeRide.pendingStopRequest.type === 'add_stop'
                      ? 'Solicitação de Parada Extra!'
                      : 'Solicitação de Alteração de Destino!'}
                  </div>
                  <span className="rounded-lg bg-amber-600 px-2.5 py-1 font-mono text-xs font-extrabold text-white">
                    {stopAlertSecondsLeft}s
                  </span>
                </div>
                <p className="text-xs font-semibold text-zinc-900 dark:text-white break-words">
                  Novo ponto: {activeRide.pendingStopRequest.address}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                  <span className="text-emerald-700 dark:text-emerald-300">
                    Novo total estimado: {formatCurrency(activeRide.pendingStopRequest.newEstimatedFare)}
                  </span>
                  {activeRide.pendingStopRequest.extraBaseFee > 0 && (
                    <span className="text-zinc-700 dark:text-zinc-200">
                      (Inclui taxa parada +{formatCurrency(activeRide.pendingStopRequest.extraBaseFee)})
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAcceptStopRequest()}
                    className="min-h-[42px] rounded-xl bg-emerald-600 text-xs font-extrabold text-white hover:bg-emerald-500"
                  >
                    Aceitar Alteração
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRejectStopRequest()}
                    className="min-h-[42px] rounded-xl border border-red-400 bg-white dark:bg-black text-xs font-bold text-red-600"
                  >
                    Recusar (Manter Original)
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 space-y-3 w-full min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  {resolvedActivePassengerPhoto ? (
                    <img
                      src={resolvedActivePassengerPhoto}
                      alt={`Foto de ${activeRide.passengerName}`}
                      className="h-14 w-14 rounded-2xl object-cover border-2 border-emerald-500 bg-black shrink-0"
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-emerald-500 bg-zinc-900 text-base font-extrabold text-white">
                      {passengerInitials}
                    </div>
                  )}
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      {activeRide.status === 'a_caminho' || activeRide.status === 'aceita'
                        ? 'Etapa 1: Navegando até o Embarque'
                        : activeRide.status === 'em_andamento'
                        ? 'Etapa 2: Navegando até o Destino'
                        : 'Etapa 3: Confirmação de Pagamento'}
                    </span>
                    <h3 className="text-base font-bold text-zinc-950 dark:text-white break-words">
                      {activeRide.passengerName}
                    </h3>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                      {activeRide.passengerRatingAvg
                        ? `Nota ${activeRide.passengerRatingAvg.toFixed(1)} ★`
                        : 'Novo passageiro'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEconomyMode((v) => !v)}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold ${
                      economyMode
                        ? 'border-emerald-500 bg-zinc-950 text-emerald-300'
                        : 'border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-800 dark:text-white'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    <span>Economia</span>
                  </button>
                  <button
                    type="button"
                    disabled={callStarting}
                    onClick={() => void handleStartProtectedCall('counterpart')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <PhoneCall className="h-3.5 w-3.5" />
                    Ligar Passageiro
                  </button>
                  <button
                    type="button"
                    disabled={callStarting}
                    onClick={() => void handleStartProtectedCall('central')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D61F1F]/50 bg-[#D61F1F]/10 px-3 text-xs font-semibold text-[#D61F1F] dark:text-red-300 hover:bg-[#D61F1F]/20 disabled:opacity-50"
                  >
                    <Headset className="h-3.5 w-3.5" />
                    Central DRIVER
                  </button>
                </div>
              </div>

              {/* Painel de ETA, Distância Restante, Tempo Parado e Endereço Alvo */}
              {activeRide.status !== 'aguardando_pagamento' && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 rounded-xl bg-[#F6F6F6] dark:bg-black p-3 border border-[#E5E7EB] dark:border-zinc-700">
                  <div className="sm:col-span-5 flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Clock className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <div>
                        <div className="text-[10px] font-medium text-zinc-500 dark:text-zinc-300">
                          ETA
                        </div>
                        <div className="text-sm font-extrabold text-zinc-950 dark:text-white tabular-nums">
                          {liveEtaMin !== null ? `${liveEtaMin} min` : `${activeRide.durationMin} min`}
                        </div>
                      </div>
                    </div>

                    <div className="h-7 w-px bg-zinc-200 dark:bg-zinc-800 shrink-0" />

                    <div className="flex items-center gap-1.5 min-w-0">
                      <Route className="h-4 w-4 text-zinc-700 dark:text-white shrink-0" />
                      <div>
                        <div className="text-[10px] font-medium text-zinc-500 dark:text-zinc-300">
                          Restante
                        </div>
                        <div className="text-sm font-extrabold text-zinc-950 dark:text-white tabular-nums">
                          {(liveRemainingKm ?? activeRide.distanceKm).toFixed(1)} km
                        </div>
                      </div>
                    </div>

                    {activeRide.status === 'em_andamento' && (
                      <>
                        <div className="h-7 w-px bg-zinc-200 dark:bg-zinc-800 shrink-0" />
                        <div>
                          <div className="text-[10px] font-medium text-amber-600 dark:text-amber-300">
                            Parado
                          </div>
                          <div className="text-xs font-extrabold text-zinc-950 dark:text-white tabular-nums">
                            {stoppedOpenRideMin.toFixed(1)}m
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="sm:col-span-7 min-w-0 sm:border-l sm:border-zinc-200 dark:sm:border-zinc-800 sm:pl-3 flex flex-col justify-center">
                    <div className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-300">
                      {activeRide.status === 'em_andamento'
                        ? 'Seguindo para o destino final'
                        : 'Indo buscar passageiro em'}
                    </div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                      {activeRide.status === 'em_andamento'
                        ? activeRide.destAddress
                        : activeRide.originAddress}
                    </div>
                  </div>
                </div>
              )}

              <ErrorBoundary
                fallbackTitle="Falha temporária no mapa ao vivo"
                fallbackMessage="Você pode continuar utilizando os botões de embarque, pagamento e navegação normalmente."
                compact
              >
                <LeafletMap
                  markers={activeMarkers}
                  routeCoords={rideRouteCoords}
                  showFollowButton
                  followSignal={followSignal}
                  navigationTarget={activeNavTarget}
                  economyMode={economyMode}
                  onToggleEconomyMode={() => setEconomyMode((v) => !v)}
                  economyOverlayActions={
                    <div className="flex flex-wrap items-center gap-2">
                      {activeRide.pendingStopRequest?.status === 'pendente' && (
                        <button
                          type="button"
                          onClick={() => void handleAcceptStopRequest()}
                          className="min-h-[38px] rounded-xl bg-amber-500 px-3 text-xs font-extrabold text-zinc-950"
                        >
                          Aceitar Parada ({stopAlertSecondsLeft}s)
                        </button>
                      )}
                      {activeRide.status === 'em_andamento' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEconomyMode(false);
                            void handleRequestCheckout();
                          }}
                          className="min-h-[38px] rounded-xl bg-red-600 px-3 text-xs font-extrabold text-white"
                        >
                          Encerrar Corrida
                        </button>
                      )}
                    </div>
                  }
                  heightClass="h-[290px] sm:h-[340px] landscape:h-[62dvh] lg:h-[420px]"
                />
              </ErrorBoundary>
            </div>
          </div>

          {/* Coluna de Controles da Corrida, Embarque Leve, Checkout e Chat */}
          <div className="lg:col-span-5 space-y-4 w-full min-w-0">
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 sm:p-5 space-y-4 w-full min-w-0">
              <div className="space-y-2 text-xs break-words">
                <div>
                  <span className="font-semibold text-[#16A34A]">Embarque: </span>
                  <span className="text-zinc-700 dark:text-white">
                    {activeRide.originAddress}
                  </span>
                </div>
                {(activeRide.stops || []).map((st, idx) => (
                  <div key={st.id || idx}>
                    <span className="font-semibold text-amber-600 dark:text-amber-300">
                      Parada {idx + 1}:{' '}
                    </span>
                    <span className="text-zinc-700 dark:text-white">{st.address}</span>
                  </div>
                ))}
                <div>
                  <span className="font-semibold text-[#DC2626]">Destino: </span>
                  <span className="text-zinc-700 dark:text-white">
                    {activeRide.destAddress}
                  </span>
                </div>
                <div className="pt-1 flex items-center justify-between text-sm font-bold">
                  <span className="text-zinc-700 dark:text-zinc-200">Corrida Atual</span>
                  <span className="text-zinc-950 dark:text-white tabular-nums">
                    {formatCurrency(activeRide.estimatedFare)}
                  </span>
                </div>
                {pendingDebtPart > 0 && (
                  <div className="flex items-center justify-between text-xs font-bold text-amber-700 dark:text-amber-300">
                    <span>
                      + Pendência Anterior{' '}
                      {activeRide.creditorDriverName
                        ? `(${activeRide.creditorDriverName})`
                        : ''}
                    </span>
                    <span className="tabular-nums">{formatCurrency(pendingDebtPart)}</span>
                  </div>
                )}
              </div>

              {/* Embarque Leve: código 4 dígitos + 4 últimos do celular + Iniciar sem código */}
              {(activeRide.status === 'aceita' || activeRide.status === 'a_caminho') && (
                <div className="space-y-2.5 pt-3 border-t border-zinc-100 dark:border-zinc-700">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900 dark:text-white">
                    <KeyRound className="h-3.5 w-3.5 text-emerald-600" />
                    Confirmação Leve de Embarque
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={boardingCodeInput}
                      onChange={(e) =>
                        setBoardingCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="Código 4 dígitos"
                      className="w-36 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-zinc-950 px-3 text-center font-mono text-base font-extrabold tracking-widest text-zinc-950 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void handleStartTripVerified('code')}
                      className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 px-3 text-xs font-extrabold text-white hover:bg-emerald-500"
                    >
                      Validar Código e Iniciar
                    </button>
                  </div>

                  {boardingError && (
                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-300">
                      {boardingError}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {getPhoneLast4(activeRide.passengerPhone) && (
                      <button
                        type="button"
                        onClick={() => void handleStartTripVerified('phone_last4')}
                        className="min-h-[40px] rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
                      >
                        Confirmar celular ({getMaskedPhoneLast4(activeRide.passengerPhone)})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleStartTripVerified('bypass')}
                      className="min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-2.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                    >
                      Iniciar sem código
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleCancelActiveRide()}
                    className="min-h-[40px] w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-white hover:bg-zinc-100 dark:hover:bg-[#18181B]"
                  >
                    Cancelar Corrida
                  </button>
                </div>
              )}

              {activeRide.status === 'em_andamento' && (
                <div className="space-y-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-700">
                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F6F6F6] dark:bg-zinc-950 p-2.5 text-[11px]">
                    <div>
                      <span className="text-zinc-500 dark:text-zinc-400">Em movimento: </span>
                      <strong className="text-zinc-950 dark:text-white tabular-nums">
                        {movingMin.toFixed(1)} min
                      </strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 dark:text-zinc-400">Parado aberto: </span>
                      <strong className="text-amber-600 dark:text-amber-300 tabular-nums">
                        {stoppedOpenRideMin.toFixed(1)} min
                      </strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRequestCheckout()}
                    className="min-h-[50px] w-full rounded-xl bg-red-600 px-4 text-sm font-extrabold text-white text-brand-crisp hover:bg-red-500 transition-colors"
                  >
                    Finalizar Corrida e Confirmar Pagamento
                  </button>
                </div>
              )}

              {activeRide.status === 'aguardando_pagamento' && (
                <div className="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-700">
                  <div className="text-sm font-bold text-zinc-950 dark:text-white">
                    Fechamento & Cobrança no Carro
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                        Corrida Atual (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={checkoutFare}
                        onChange={(e) => setCheckoutFare(e.target.value)}
                        className="w-full min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3 text-sm font-bold text-zinc-950 dark:text-white tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                        Pedágio (R$)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={tollInput}
                        onChange={(e) => setTollInput(e.target.value)}
                        placeholder="Ex: 12,50"
                        className="w-full min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black px-3 text-sm font-bold text-zinc-950 dark:text-white tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Discriminação de Valores */}
                  <div className="rounded-xl bg-[#F6F6F6] dark:bg-zinc-950 p-3 space-y-1 text-xs border border-[#E5E7EB] dark:border-zinc-800">
                    <div className="flex justify-between">
                      <span>Corrida atual + pedágio</span>
                      <span className="font-bold tabular-nums">{formatCurrency(currentRideWithToll)}</span>
                    </div>
                    {pendingDebtPart > 0 && (
                      <div className="flex justify-between text-amber-700 dark:text-amber-300">
                        <span>Pendência anterior</span>
                        <span className="font-bold tabular-nums">{formatCurrency(pendingDebtPart)}</span>
                      </div>
                    )}
                    {cardFeePercent > 0 && (
                      <div className="flex justify-between text-zinc-600 dark:text-zinc-300">
                        <span>Taxa/juros maquininha ({cardFeePercent}%)</span>
                        <span className="font-bold tabular-nums">
                          +{formatCurrency(finalCheckoutTotal - subtotalBeforeCardFee)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between pt-1 border-t border-zinc-200 dark:border-zinc-800 text-sm font-extrabold text-zinc-950 dark:text-white">
                      <span>TOTAL A COBRAR</span>
                      <span className="tabular-nums text-emerald-600 dark:text-emerald-300">
                        {formatCurrency(finalCheckoutTotal)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full min-w-0">
                    {(['dinheiro', 'pix', 'debito', 'credito'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCheckoutMethod(m)}
                        className={`min-h-[40px] min-w-0 px-2 truncate rounded-xl text-xs font-semibold capitalize ${
                          checkoutMethod === m
                            ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                            : 'bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-700 dark:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  {checkoutMethod === 'debito' && (
                    <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-zinc-950 p-3 space-y-2">
                      <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                        Taxa da Maquininha Débito (%) — Editável
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={debitFeeInput}
                        onChange={(e) => setDebitFeeInput(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-black px-3 text-xs font-bold tabular-nums"
                      />
                    </div>
                  )}

                  {checkoutMethod === 'credito' && (
                    <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-zinc-950 p-3 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-800 dark:text-white">
                        <CreditCard className="h-3.5 w-3.5 text-[#D61F1F]" />
                        Crédito — Parcelas e Taxa (%)
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={creditInstallments}
                          onChange={(e) => handleSelectInstallments(Number(e.target.value))}
                          className="min-h-[38px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-black px-2 text-xs font-bold"
                        >
                          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}x
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={creditFeeInput}
                          onChange={(e) => setCreditFeeInput(e.target.value)}
                          placeholder="Juros %"
                          className="min-h-[38px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-black px-2.5 text-xs font-bold tabular-nums"
                        />
                      </div>
                      <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {creditInstallments}x de {formatCurrency(creditInstallmentValue)} (Total{' '}
                        {formatCurrency(finalCheckoutTotal)})
                      </div>
                    </div>
                  )}

                  {checkoutMethod === 'pix' && (
                    <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-black p-3 space-y-3">
                      {hasOtherCreditorPending && activeRide.creditorPixKey && (
                        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 p-1">
                          <button
                            type="button"
                            onClick={() => setSplitPixMode('split')}
                            className={`min-h-[34px] rounded-md text-[11px] font-bold flex items-center justify-center gap-1 ${
                              splitPixMode === 'split'
                                ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                                : 'text-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            <Split className="h-3 w-3" />
                            Pix Dividido (2 QRs)
                          </button>
                          <button
                            type="button"
                            onClick={() => setSplitPixMode('collect_all')}
                            className={`min-h-[34px] rounded-md text-[11px] font-bold ${
                              splitPixMode === 'collect_all'
                                ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                                : 'text-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            Receber e Repassar 24h
                          </button>
                        </div>
                      )}

                      {checkoutPixQr ? (
                        <div className="text-center space-y-1.5">
                          <div className="text-[11px] font-bold text-zinc-900 dark:text-white">
                            {hasSplitPixReady
                              ? `QR 1 — Sua corrida (${formatCurrency(currentRideWithToll)})`
                              : `Pix Total (${formatCurrency(finalCheckoutTotal)})`}
                          </div>
                          <img
                            src={checkoutPixQr}
                            alt="Pix QR Code Checkout"
                            className="mx-auto h-36 w-36 rounded-lg bg-white p-1.5"
                          />
                          <div className="font-mono text-[10px] break-all text-zinc-600 dark:text-zinc-300">
                            {checkoutPixPayload.slice(0, 56)}...
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2 py-2 text-xs text-amber-600 dark:text-amber-300">
                          <QrCode className="h-4 w-4" />
                          Configure sua chave Pix na aba Estimar para exibir QR Code.
                        </div>
                      )}

                      {hasSplitPixReady && creditorPixQr && (
                        <div className="border-t border-zinc-200 dark:border-zinc-800 pt-2.5 text-center space-y-1.5">
                          <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                            QR 2 — Pendência ({activeRide.creditorDriverName}:{' '}
                            {formatCurrency(pendingDebtPart)})
                          </div>
                          <img
                            src={creditorPixQr}
                            alt="Pix QR Credor"
                            className="mx-auto h-36 w-36 rounded-lg bg-white p-1.5"
                          />
                          <div className="font-mono text-[10px] break-all text-zinc-600 dark:text-zinc-300">
                            {creditorPixPayload.slice(0, 56)}...
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {hasOtherCreditorPending &&
                    !(checkoutMethod === 'pix' && hasSplitPixReady) && (
                      <div className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                        Ao receber o total acima, será aberto um repasse obrigatório de{' '}
                        <strong>{formatCurrency(pendingDebtPart)}</strong> para{' '}
                        <strong>{activeRide.creditorDriverName}</strong> com prazo de{' '}
                        <strong>24 horas</strong>.
                      </div>
                    )}

                  <button
                    type="button"
                    disabled={busyRideId === activeRide.id}
                    onClick={() => void handleConfirmPaymentAndComplete(false)}
                    className="min-h-[50px] w-full rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50"
                  >
                    Confirmar Recebimento e Encerrar
                  </button>

                  <button
                    type="button"
                    disabled={busyRideId === activeRide.id}
                    onClick={() => void handleConfirmPaymentAndComplete(true)}
                    className="min-h-[40px] w-full rounded-xl border border-amber-400/60 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                  >
                    Encerrar como Pagamento Pendente
                  </button>
                </div>
              )}
            </div>

            <ErrorBoundary
              fallbackTitle="Chat indisponível no momento"
              fallbackMessage="Use os botões de chamada protegida acima para falar com o passageiro ou com a Central."
              compact
            >
              <RideChatPanel
                rideId={activeRide.id}
                userUid={user.uid}
                driverName={driverProfile.name}
              />
            </ErrorBoundary>
          </div>
        </div>
      ) : (
        /* Mapa de espera quando não há corrida ativa */
        <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 space-y-3 w-full min-w-0">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-950 dark:text-white break-words">
              {driverProfile.online
                ? 'Aguardando chamados na região...'
                : 'Ative o botão Online acima para começar a receber corridas'}
            </h3>
          </div>
          <ErrorBoundary fallbackTitle="Mapa de radar indisponível" compact>
            <LeafletMap
              markers={activeMarkers}
              showFollowButton
              heightClass="h-[260px] sm:h-[320px] landscape:h-[62dvh] lg:h-96"
            />
          </ErrorBoundary>
        </div>
      )}

      {/* Painel de Repasses 24h entre Motoristas (Confirmação Dupla, Foto/Comprovante e Código em Dinheiro) */}
      {pendingTransfers.length > 0 && (
        <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-bold text-zinc-950 dark:text-white">
              <DollarSign className="h-5 w-5 text-amber-500 shrink-0" />
              Repasses 24h entre Motoristas ({pendingTransfers.length})
            </div>
          </div>

          <div className="space-y-3">
            {pendingTransfers.map((tr) => {
              const isCollector = tr.collectorDriverUid === user.uid;
              const isCreditor = tr.creditorDriverUid === user.uid;
              const chosenMethod = transferMethodMap[tr.id!] || tr.method || 'pix';
              const proofImg = transferProofMap[tr.id!] || tr.proofPhotoUrl || '';
              const hoursLeft = Math.max(
                0,
                Math.round((tr.dueAtMs - Date.now()) / (1000 * 60 * 60))
              );

              return (
                <div
                  key={tr.id}
                  className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-zinc-950 p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-extrabold text-sm text-zinc-950 dark:text-white">
                      {formatCurrency(tr.amount)} ·{' '}
                      {isCollector
                        ? `Repassar para ${tr.creditorDriverName}`
                        : `Receber de ${tr.collectorDriverName}`}
                    </div>
                    <span
                      className={`rounded-lg px-2 py-0.5 text-[11px] font-bold uppercase ${
                        tr.status === 'concluido'
                          ? 'bg-emerald-600 text-white'
                          : tr.status === 'em_disputa' || tr.status === 'vencido'
                          ? 'bg-red-600 text-white'
                          : 'bg-amber-500 text-zinc-950'
                      }`}
                    >
                      {tr.status.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-zinc-700 dark:text-zinc-200">
                    <div>
                      <strong>Corrida original:</strong> {tr.originalRideId} ({tr.originalRideDate})<br />
                      {tr.originalRideOrigin} → {tr.originalRideDest}
                    </div>
                    <div>
                      {isCreditor ? (
                        <>
                          <strong>Motorista recebedor:</strong> {tr.collectorDriverName} ·{' '}
                          {tr.collectorDriverPhone}<br />
                          Veículo: {tr.collectorVehicle} · Placa: {tr.collectorPlate} · Pix:{' '}
                          {tr.collectorPixKey}<br />
                          <strong className="text-emerald-600 dark:text-emerald-300">
                            Código de conferência em dinheiro: {tr.cashCode4}
                          </strong>
                        </>
                      ) : (
                        <>
                          <strong>Pix do Credor:</strong> {tr.creditorPixKey || 'Combine entrega em dinheiro'}<br />
                          <strong>Prazo restante:</strong> {hoursLeft}h (máx. 24h via Pix ou dinheiro)
                        </>
                      )}
                    </div>
                  </div>

                  {proofImg && (
                    <div className="pt-1">
                      <div className="text-[10px] font-semibold mb-1">Comprovante anexado:</div>
                      <img
                        src={proofImg}
                        alt="Comprovante do repasse"
                        className="h-28 rounded-lg border border-zinc-300 dark:border-zinc-700 object-cover"
                      />
                    </div>
                  )}

                  {isCollector &&
                    (tr.status === 'pendente' || tr.status === 'vencido') && (
                      <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                        <div className="flex flex-wrap gap-2">
                          {(['pix', 'dinheiro'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() =>
                                setTransferMethodMap((prev) => ({ ...prev, [tr.id!]: m }))
                              }
                              className={`min-h-[34px] rounded-lg px-3 text-xs font-bold capitalize ${
                                chosenMethod === m
                                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                                  : 'bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700'
                              }`}
                            >
                              {m}
                            </button>
                          ))}

                          <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold">
                            <Upload className="h-3.5 w-3.5" />
                            <span>
                              {chosenMethod === 'pix'
                                ? 'Anexar Comprovante Pix *'
                                : 'Foto Entrega (Opcional)'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) =>
                                void handleSelectTransferProofPhoto(
                                  tr.id!,
                                  e.target.files?.[0] || null
                                )
                              }
                            />
                          </label>
                        </div>

                        {chosenMethod === 'dinheiro' && (
                          <input
                            type="text"
                            maxLength={4}
                            value={transferCashCodeMap[tr.id!] || ''}
                            onChange={(e) =>
                              setTransferCashCodeMap((prev) => ({
                                ...prev,
                                [tr.id!]: e.target.value.replace(/\D/g, '').slice(0, 4),
                              }))
                            }
                            placeholder="Código de 4 dígitos exibido na tela do credor"
                            className="w-full sm:w-72 min-h-[38px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-black px-3 font-mono text-xs"
                          />
                        )}

                        <button
                          type="button"
                          disabled={transferBusyId === tr.id}
                          onClick={() => void handleCollectorMarkTransferSent(tr)}
                          className="min-h-[40px] rounded-xl bg-emerald-600 px-4 text-xs font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          Informar Repasse Enviado
                        </button>
                      </div>
                    )}

                  {isCreditor &&
                    tr.status !== 'concluido' && (
                      <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                        {tr.enteredCashCode && (
                          <div className="text-[11px] font-bold text-zinc-800 dark:text-zinc-100">
                            Código informado pelo colega: {tr.enteredCashCode} (seu código:{' '}
                            {tr.cashCode4})
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={transferBusyId === tr.id}
                            onClick={() =>
                              void handleCreditorConfirmOrDispute(tr, 'concluido')
                            }
                            className="min-h-[38px] rounded-xl bg-emerald-600 px-4 text-xs font-extrabold text-white"
                          >
                            Confirmar Recebimento
                          </button>
                          <input
                            type="text"
                            value={disputeReasonMap[tr.id!] || ''}
                            onChange={(e) =>
                              setDisputeReasonMap((prev) => ({
                                ...prev,
                                [tr.id!]: e.target.value,
                              }))
                            }
                            placeholder="Motivo caso abra disputa..."
                            className="min-h-[38px] flex-1 min-w-[160px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-black px-3 text-xs"
                          />
                          <button
                            type="button"
                            disabled={transferBusyId === tr.id}
                            onClick={() =>
                              void handleCreditorConfirmOrDispute(tr, 'em_disputa')
                            }
                            className="min-h-[38px] rounded-xl border border-red-400 px-3 text-xs font-bold text-red-600"
                          >
                            Abrir Disputa
                          </button>
                        </div>
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal de Avaliação Pós-Corrida + Bloqueio individual */}
      {finishedRideForRating && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
          onClick={() => !savingRating && void handleSkipRating()}
        >
          <div
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-black p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                  Avaliar Passageiro
                </h3>
                <p className="text-xs text-zinc-500 dark:text-white">
                  Como foi sua viagem com {finishedRideForRating.passengerName}?
                </p>
              </div>
              <button
                type="button"
                disabled={savingRating}
                onClick={() => void handleSkipRating()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-50"
                aria-label="Fechar avaliação"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-center gap-2 py-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setPassengerStars(star)}
                  className="p-1.5"
                  aria-label={`${star} estrelas`}
                >
                  <Star
                    className={`h-8 w-8 ${
                      star <= passengerStars
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-zinc-300 dark:text-zinc-700'
                    }`}
                  />
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={passengerComment}
              onChange={(e) => setPassengerComment(e.target.value)}
              placeholder="Comentário opcional sobre o embarque ou passageiro..."
              className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-3 text-sm text-zinc-950 dark:text-white"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={savingRating}
                onClick={() => void handleSubmitRating(false)}
                className="min-h-[46px] rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50"
              >
                Enviar Avaliação
              </button>
              <button
                type="button"
                disabled={savingRating}
                onClick={() => void handleSubmitRating(true)}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/30 px-4 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-100 disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" />
                Avaliar e Bloquear para Mim
              </button>
            </div>

            <button
              type="button"
              disabled={savingRating}
              onClick={() => void handleSkipRating()}
              className="min-h-[40px] w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-50"
            >
              Pular Avaliação e Concluir
            </button>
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
              : 'Passageiro'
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
        errorMsg={maskedCallError}
        onToggleMute={() => setCallMuted((m) => !m)}
        onAnswer={() => void handleAnswerProtectedCall()}
        onEndCall={() => void handleEndProtectedCall()}
      />
    </div>
  );
};
