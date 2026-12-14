import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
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
  CheckCircle2,
  DollarSign,
  Edit3,
  ExternalLink,
  FileCheck2,
  Headphones,
  Lock,
  Map as MapIcon,
  MessageCircle,
  Plus,
  QrCode,
  Send,
  ShieldBan,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  BRAND_EMBLEM_URL,
  BRAND_NAME,
} from '../lib/brand';
import {
  deleteAllFleetCloudBackup,
  deleteRideWithCloudMedia,
  isRideAuditLocked,
} from '../lib/cloudCleanup';
import { db, translateFriendlyError } from '../lib/firebase';
import { buildWhatsAppUrl, formatCurrency, parseBrDecimal } from '../lib/geo';
import { normalizeNavIconModel } from '../lib/navIcons';
import { LOCAL_MEDIA_PREFIX, useResolvedMediaUrl } from '../lib/storageUpload';
import type {
  CentralSettings,
  CentralTicket,
  CentralTicketMessage,
  DriverPrivateProfile,
  DriverProfile,
  DriverTransferRecord,
  FaqItem,
  ReceiptRecord,
  Ride,
  RideStatus,
  SettlementRecord,
} from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import { LeafletMap, type MapMarkerItem } from './LeafletMap';
import { PixModal } from './PixModal';

const DriverInspectionPhoto: React.FC<{ url?: string | null; name: string }> = ({
  url,
  name,
}) => {
  const resolved = useResolvedMediaUrl(url);
  if (!resolved) return null;
  return (
    <img
      src={resolved}
      alt={`Foto real de ${name}`}
      className="h-14 w-14 rounded-xl object-cover border border-emerald-500/50 bg-black shrink-0"
    />
  );
};

const DocPreviewLink: React.FC<{ url?: string | null; label: string }> = ({
  url,
  label,
}) => {
  const resolved = useResolvedMediaUrl(url);
  if (!url) return null;
  if (url.startsWith(LOCAL_MEDIA_PREFIX)) {
    return resolved ? (
      <a
        href={resolved}
        download={`${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`}
        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 hover:underline"
      >
        {label} (Local)
        <ExternalLink className="h-3 w-3" />
      </a>
    ) : (
      <span className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
        {label} (salvo no aparelho do motorista)
      </span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 hover:underline"
    >
      {label}
      <ExternalLink className="h-3 w-3" />
    </a>
  );
};

interface AdmPanelProps {
  user: User | null;
  isAdminUser: boolean;
  centralSettings: CentralSettings;
  onGoogleLogin: () => Promise<void>;
  onCloseAdm: () => void;
}

export const AdmPanel: React.FC<AdmPanelProps> = ({
  user,
  isAdminUser,
  centralSettings,
  onGoogleLogin,
  onCloseAdm,
}) => {
  const [section, setSection] = useState<
    'frota' | 'vistorias' | 'repasse' | 'disputas' | 'suporte' | 'ia'
  >('frota');

  const [drivers, setDrivers] = useState<DriverProfile[]>([]);
  const [driverPrivates, setDriverPrivates] = useState<
    Record<string, DriverPrivateProfile>
  >({});
  const [rides, setRides] = useState<Ride[]>([]);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);
  const [driverTransfers, setDriverTransfers] = useState<DriverTransferRecord[]>([]);
  const [centralTickets, setCentralTickets] = useState<CentralTicket[]>([]);

  // Edição de corrida pela central
  const [editingRide, setEditingRide] = useState<Ride | null>(null);
  const [editRidePassenger, setEditRidePassenger] = useState('');
  const [editRideOrigin, setEditRideOrigin] = useState('');
  const [editRideDest, setEditRideDest] = useState('');
  const [editRideFare, setEditRideFare] = useState('');
  const [editRideStatus, setEditRideStatus] = useState<RideStatus>('concluida');

  // Resposta em chamados internos
  const [ticketReplyMap, setTicketReplyMap] = useState<Record<string, string>>({});

  // Configurações da central e treinamento IA
  const [centralName, setCentralName] = useState(centralSettings.centralName);
  const [feePercent, setFeePercent] = useState(String(centralSettings.feePercent));
  const [pixKey, setPixKey] = useState(centralSettings.pixKey);
  const [pixCity, setPixCity] = useState(centralSettings.pixCity);
  const [pixMerchantName, setPixMerchantName] = useState(
    centralSettings.pixMerchantName
  );
  const [aiInstructions, setAiInstructions] = useState(
    centralSettings.aiInstructions
  );
  const [aiFaq, setAiFaq] = useState<FaqItem[]>(centralSettings.aiFaq || []);
  const [newFaqQ, setNewFaqQ] = useState('');
  const [newFaqA, setNewFaqA] = useState('');

  // Modal Pix de repasse
  const [pixModalData, setPixModalData] = useState<{
    open: boolean;
    amount: number;
    driverName: string;
  }>({ open: false, amount: 0, driverName: '' });

  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmFleetWipeOpen, setConfirmFleetWipeOpen] = useState(false);
  const [wipingFleet, setWipingFleet] = useState(false);
  const [wipeProgress, setWipeProgress] = useState('');
  const [deletingRide, setDeletingRide] = useState<Ride | null>(null);
  const [deletingRideBusy, setDeletingRideBusy] = useState(false);

  useEffect(() => {
    setCentralName(centralSettings.centralName);
    setFeePercent(String(centralSettings.feePercent));
    setPixKey(centralSettings.pixKey);
    setPixCity(centralSettings.pixCity);
    setPixMerchantName(centralSettings.pixMerchantName);
    setAiInstructions(centralSettings.aiInstructions);
    setAiFaq(centralSettings.aiFaq || []);
  }, [centralSettings]);

  // Carrega frota, corridas, recibos, repasses e tickets em tempo real quando ADM autenticado
  useEffect(() => {
    if (!user || !isAdminUser) return;

    const unsubDrivers = onSnapshot(
      query(collection(db, 'drivers'), limit(100)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as DriverProfile);
        setDrivers(list);
        list.forEach((drv) => {
          void getDoc(doc(db, 'drivers', drv.uid, 'private', 'profile')).then(
            (privSnap) => {
              if (privSnap.exists()) {
                setDriverPrivates((prev) => ({
                  ...prev,
                  [drv.uid]: privSnap.data() as DriverPrivateProfile,
                }));
              }
            }
          );
        });
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );

    const unsubRides = onSnapshot(
      query(collection(db, 'rides'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) => {
        setRides(snap.docs.map((d) => ({ ...(d.data() as Ride), id: d.id })));
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );

    const unsubReceipts = onSnapshot(
      query(collection(db, 'receipts'), orderBy('createdAt', 'desc'), limit(120)),
      (snap) => {
        setReceipts(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as ReceiptRecord) }))
        );
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );

    const unsubSettlements = onSnapshot(
      query(collection(db, 'settlements'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) => {
        setSettlements(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as SettlementRecord) }))
        );
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );

    const unsubTransfers = onSnapshot(
      query(collection(db, 'driverTransfers'), limit(60)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as DriverTransferRecord) }))
          .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
        setDriverTransfers(list);
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );

    const unsubTickets = onSnapshot(
      query(collection(db, 'centralTickets'), limit(60)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as CentralTicket),
        }));
        setCentralTickets(list);
      },
      (err) => setErrorMsg(translateFriendlyError(err))
    );

    return () => {
      unsubDrivers();
      unsubRides();
      unsubReceipts();
      unsubSettlements();
      unsubTransfers();
      unsubTickets();
    };
  }, [user, isAdminUser]);

  const isRideLocked = (ride: Ride): boolean =>
    isRideAuditLocked(ride, driverTransfers);

  const handleRequestDeleteSingleRide = (ride: Ride) => {
    if (isRideLocked(ride)) {
      setErrorMsg(
        'Exclusão bloqueada: esta corrida está vinculada a um repasse pendente, em disputa ou vencido.'
      );
      return;
    }
    setDeletingRide(ride);
  };

  const handleConfirmDeleteSingleRide = async () => {
    if (!deletingRide) return;
    if (isRideLocked(deletingRide)) {
      setDeletingRide(null);
      setErrorMsg(
        'Exclusão bloqueada: esta corrida está vinculada a um repasse pendente, em disputa ou vencido.'
      );
      return;
    }
    setDeletingRideBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await deleteRideWithCloudMedia(deletingRide.id, deletingRide);
      setFeedback(`Corrida ${deletingRide.id.slice(0, 6)} removida.`);
      setDeletingRide(null);
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setDeletingRideBusy(false);
    }
  };

  const handleResolveTransfer = async (transfer: DriverTransferRecord) => {
    if (!transfer.id) return;
    setErrorMsg('');
    setFeedback('');
    try {
      await updateDoc(doc(db, 'driverTransfers', transfer.id), {
        status: 'concluido',
        creditorConfirmedAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'rides', transfer.settlementRideId), {
        transferLocked: false,
        transferStatus: 'concluido',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      await updateDoc(doc(db, 'rides', transfer.originalRideId), {
        transferLocked: false,
        transferStatus: 'concluido',
        pendingSettled: true,
        paymentStatus: 'pago',
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      const linkedReceipts = receipts.filter(
        (r) =>
          r.id &&
          (r.transferId === transfer.id ||
            r.rideId === transfer.settlementRideId ||
            r.rideId === transfer.originalRideId)
      );
      for (const rec of linkedReceipts) {
        if (rec.id) {
          await updateDoc(doc(db, 'receipts', rec.id), {
            transferLocked: false,
            transferStatus: 'concluido',
          }).catch(() => {});
        }
      }

      const linkedBackupsSnap = await getDocs(
        query(
          collection(db, 'backups'),
          where('transferId', '==', transfer.id),
          limit(50)
        )
      ).catch(() => null);
      if (linkedBackupsSnap && !linkedBackupsSnap.empty) {
        for (const bDoc of linkedBackupsSnap.docs) {
          await updateDoc(bDoc.ref, {
            transferLocked: false,
            transferStatus: 'concluido',
          }).catch(() => {});
        }
      }

      await updateDoc(doc(db, 'drivers', transfer.collectorDriverUid), {
        status: 'aprovado',
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      setFeedback(
        `Repasse de ${formatCurrency(transfer.amount)} concluído pela central e corrida/recibo desbloqueados.`
      );
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleReplyTicket = async (
    ticket: CentralTicket,
    closeAfter = false
  ) => {
    if (!ticket.id || !user) return;
    const text = (ticketReplyMap[ticket.id] || '').trim();
    if (!text && !closeAfter) return;
    setErrorMsg('');
    try {
      const nextMessages: CentralTicketMessage[] = [...(ticket.messages || [])];
      if (text) {
        nextMessages.push({
          id: String(Date.now()),
          senderUid: user.uid,
          senderRole: 'adm',
          senderName: `Central ${BRAND_NAME}`,
          text,
          createdAtStr: new Date().toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
      }
      await updateDoc(doc(db, 'centralTickets', ticket.id), {
        messages: nextMessages.slice(-100),
        status: closeAfter ? 'encerrado' : 'respondido',
        updatedAt: serverTimestamp(),
      });
      setTicketReplyMap((prev) => ({ ...prev, [ticket.id!]: '' }));
      setFeedback(
        closeAfter ? 'Atendimento encerrado.' : 'Resposta enviada no atendimento interno.'
      );
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleApproveOrBlockDriver = async (
    driverUid: string,
    status: 'aprovado' | 'bloqueado'
  ) => {
    setErrorMsg('');
    setFeedback('');
    try {
      const driverPatch: Record<string, unknown> = {
        status,
        updatedAt: serverTimestamp(),
      };
      if (status === 'bloqueado') {
        driverPatch.online = false;
      }
      await updateDoc(doc(db, 'drivers', driverUid), driverPatch);
      if (driverPrivates[driverUid]) {
        await updateDoc(doc(db, 'drivers', driverUid, 'private', 'profile'), {
          inspectionStatus: status,
          updatedAt: serverTimestamp(),
        });
      }
      setFeedback(
        status === 'aprovado'
          ? 'Motorista aprovado! Ele já pode ficar online.'
          : 'Motorista bloqueado pela central.'
      );
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleSaveCentralSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!user) return;
    setErrorMsg('');
    setFeedback('');
    try {
      await setDoc(doc(db, 'settings', 'central'), {
        centralName: centralName.trim() || BRAND_NAME,
        feePercent: Math.max(0, Math.min(50, parseFloat(feePercent) || 0)),
        pixKey: pixKey.trim(),
        pixCity: pixCity.trim() || 'São Paulo',
        pixMerchantName: pixMerchantName.trim() || 'DRIVER MOBILIDADE',
        aiInstructions: aiInstructions.trim(),
        aiFaq,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setFeedback('Configurações da central e treinamento de IA salvos!');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleGenerateWeeklySettlements = async () => {
    if (!user) return;
    setErrorMsg('');
    setFeedback('');
    const currentFee = Math.max(0, parseFloat(feePercent) || 0);
    const weekLabel = `Semana ${new Date().toISOString().slice(0, 10)}`;

    try {
      for (const drv of drivers) {
        const drvReceipts = receipts.filter((r) => r.ownerUid === drv.uid);
        const totalGross = drvReceipts.reduce((acc, r) => acc + (r.fare || 0), 0);
        if (totalGross <= 0) continue;

        const feeAmount = Number(((totalGross * currentFee) / 100).toFixed(2));
        const stRef = doc(collection(db, 'settlements'));
        await setDoc(stRef, {
          driverUid: drv.uid,
          driverName: drv.name,
          weekLabel,
          totalGross,
          feePercent: currentFee,
          feeAmount,
          pixKey: pixKey.trim(),
          status: feeAmount === 0 ? 'pago' : 'pendente',
          paidAt: feeAmount === 0 ? new Date().toISOString().slice(0, 10) : null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setFeedback('Fechamentos semanais gerados com sucesso!');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleMarkSettlementPaid = async (st: SettlementRecord) => {
    if (!st.id) return;
    try {
      await updateDoc(doc(db, 'settlements', st.id), {
        status: 'pago',
        paidAt: new Date().toISOString().slice(0, 10),
        updatedAt: serverTimestamp(),
      });
      setFeedback(`Repasse de ${st.driverName} marcado como PAGO.`);
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    }
  };

  const handleConfirmFleetWipe = async () => {
    setWipingFleet(true);
    setErrorMsg('');
    setFeedback('');
    setWipeProgress('Iniciando limpeza de registros desbloqueados da frota...');
    try {
      const res = await deleteAllFleetCloudBackup((msg) => setWipeProgress(msg));
      setConfirmFleetWipeOpen(false);
      const totalSkipped =
        (res.skippedLockedRides || 0) +
        (res.skippedLockedReceipts || 0) +
        (res.skippedLockedBackups || 0);
      setFeedback(
        totalSkipped > 0
          ? `Limpeza concluída: ${res.deletedRides} corrida(s) e ${res.deletedDocs} registro(s) removidos. ${totalSkipped} item(ns) retido(s) para auditoria por repasse ativo.`
          : `Limpeza concluída: ${res.deletedRides} corrida(s) e ${res.deletedDocs} registro(s) sem trava de repasse removidos.`
      );
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setWipingFleet(false);
      setWipeProgress('');
    }
  };

  const fleetMarkers: MapMarkerItem[] = useMemo(() => {
    const isValidCoord = (lat: number, lng: number) =>
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001);

    const m: MapMarkerItem[] = drivers
      .filter((d) => d.online && isValidCoord(d.lat, d.lng))
      .map((d) => ({
        id: d.uid,
        lat: d.lat,
        lng: d.lng,
        label: `${d.name} · ${d.vehicleModel} (${d.vehiclePlate})`,
        kind: 'fleet',
        iconModel: normalizeNavIconModel(d.navIconModel),
        iconColor: d.navIconColor || '#10B981',
      }));
    rides
      .filter(
        (r) =>
          ['aguardando', 'a_caminho', 'em_andamento'].includes(r.status) &&
          isValidCoord(r.originLat, r.originLng)
      )
      .forEach((r) => {
        m.push({
          id: `ride-${r.id}`,
          lat: r.originLat,
          lng: r.originLng,
          label: `Corrida ${r.status}: ${r.passengerName}`,
          kind: 'origin',
        });
      });
    return m;
  }, [drivers, rides]);

  if (!user || user.isAnonymous) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-8 text-center space-y-4">
        <img
          src={BRAND_EMBLEM_URL}
          alt={`Escudo oficial ${BRAND_NAME}`}
          referrerPolicy="no-referrer"
          className="mx-auto h-16 w-16 rounded-full object-cover border border-[#D61F1F]/70 bg-black"
        />
        <h2 className="text-lg font-bold text-zinc-950 dark:text-white">
          Painel Administrativo {BRAND_NAME}
        </h2>
        <p className="text-xs text-zinc-600 dark:text-zinc-200">
          Faça login com a conta Google administradora para acessar a central de operações.
        </p>
        <button
          type="button"
          onClick={() => void onGoogleLogin()}
          className="min-h-[46px] w-full rounded-xl bg-zinc-950 dark:bg-white text-sm font-semibold text-white dark:text-zinc-950"
        >
          Entrar com Google
        </button>
      </div>
    );
  }

  if (!isAdminUser) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-red-200 dark:border-red-800 bg-white dark:bg-[#121214] p-8 text-center space-y-4">
        <ShieldBan className="mx-auto h-10 w-10 text-red-600 dark:text-red-300" />
        <h2 className="text-lg font-bold text-zinc-950 dark:text-white">Acesso Restrito à Central</h2>
        <p className="text-xs text-zinc-600 dark:text-zinc-200">
          A conta conectada ({user.email}) não possui permissão de administrador da central.
        </p>
        <button
          type="button"
          onClick={onCloseAdm}
          className="min-h-[44px] rounded-xl bg-zinc-950 dark:bg-white px-5 text-xs font-semibold text-white dark:text-zinc-950"
        >
          Voltar ao Modo Motorista
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start w-full max-w-full min-w-0">
      {/* Sidebar ADM (Desktop) / Grade responsiva sem rolagem lateral (Mobile) */}
      <aside className="lg:col-span-3 w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4 space-y-2">
        <div className="px-1 sm:px-2 pb-2 border-b border-zinc-100 dark:border-zinc-700 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={BRAND_EMBLEM_URL}
              alt={BRAND_NAME}
              referrerPolicy="no-referrer"
              className="h-8 w-8 rounded-full object-cover border border-[#D61F1F]/70 bg-black shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-zinc-950 dark:text-white truncate">
                ADM {BRAND_NAME}
              </div>
              <button
                type="button"
                onClick={() => setSection('suporte')}
                className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 hover:underline truncate block"
              >
                Atendimento Interno
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseAdm}
            className="text-xs font-semibold text-[#DC2626] dark:text-red-300 hover:underline shrink-0"
          >
            Sair ADM
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-col gap-1.5 w-full pt-1">
          {[
            { id: 'frota', label: 'Frota & Corridas', icon: MapIcon },
            { id: 'vistorias', label: 'Vistorias & Motoristas', icon: Users },
            { id: 'repasse', label: 'Taxa & Repasse Pix', icon: DollarSign },
            { id: 'disputas', label: 'Repasses 24h & Disputas', icon: AlertTriangle },
            { id: 'suporte', label: 'Atendimentos Central', icon: Headphones },
            { id: 'ia', label: 'Treinar IA Suporte', icon: Bot },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id as typeof section)}
                className={`flex min-h-[42px] min-w-0 items-center gap-2 rounded-xl px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-semibold text-left leading-tight transition-colors ${
                  section === item.id
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'text-zinc-700 dark:text-zinc-200 hover:bg-[#F6F6F6] dark:hover:bg-[#18181B]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Conteúdo principal ADM */}
      <div className="lg:col-span-9 space-y-5 w-full min-w-0">
        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 p-3.5 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {feedback}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {section === 'frota' && (
          <div className="space-y-5 w-full min-w-0">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full min-w-0">
              <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
                <div className="text-[11px] sm:text-xs font-semibold text-zinc-600 dark:text-zinc-200 truncate">Motoristas Online</div>
                <div className="mt-1 text-xl sm:text-2xl font-extrabold text-emerald-600 dark:text-emerald-300 tabular-nums">
                  {drivers.filter((d) => d.online).length}
                </div>
              </div>
              <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
                <div className="text-[11px] sm:text-xs font-semibold text-zinc-600 dark:text-zinc-200 truncate">Corridas Ativas</div>
                <div className="mt-1 text-xl sm:text-2xl font-extrabold text-zinc-950 dark:text-white tabular-nums">
                  {
                    rides.filter((r) =>
                      ['aguardando', 'aceita', 'a_caminho', 'em_andamento'].includes(
                        r.status
                      )
                    ).length
                  }
                </div>
              </div>
              <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
                <div className="text-[11px] sm:text-xs font-semibold text-zinc-600 dark:text-zinc-200 truncate">Vistorias Pendentes</div>
                <div className="mt-1 text-xl sm:text-2xl font-extrabold text-amber-600 dark:text-amber-300 tabular-nums">
                  {drivers.filter((d) => d.status === 'pendente').length}
                </div>
              </div>
              <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
                <div className="text-[11px] sm:text-xs font-semibold text-zinc-600 dark:text-zinc-200 truncate">Taxa da Central</div>
                <div className="mt-1 text-xl sm:text-2xl font-extrabold text-zinc-950 dark:text-white tabular-nums">
                  {centralSettings.feePercent}%
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 space-y-3 w-full min-w-0">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Mapa em Tempo Real da Frota
              </h3>
              <ErrorBoundary fallbackTitle="Mapa da frota indisponível" compact>
                <LeafletMap
                  markers={fleetMarkers}
                  heightClass="h-64 sm:h-80 landscape:h-[60dvh]"
                />
              </ErrorBoundary>
            </div>

            <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3 w-full min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                  Histórico Geral de Corridas ({rides.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setConfirmFleetWipeOpen(true)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/30 px-3 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpar tudo
                </button>
              </div>

              {/* Cartões compactos no celular (zero rolagem lateral) */}
              <div className="md:hidden space-y-2.5 w-full min-w-0">
                {rides.slice(0, 30).map((r) => {
                  const locked = isRideLocked(r);
                  return (
                    <div
                      key={r.id}
                      className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3 space-y-1.5 text-xs min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="font-bold text-zinc-950 dark:text-white truncate">
                          {r.passengerName}
                        </span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-300 tabular-nums shrink-0">
                          {formatCurrency(r.finalFare ?? r.estimatedFare)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-600 dark:text-zinc-200">
                        <span>Motorista: {r.driverName || 'Aguardando'}</span>
                        <span>·</span>
                        <span className="capitalize">{r.status.replace('_', ' ')}</span>
                      </div>
                      <div className="text-[11px] text-zinc-700 dark:text-zinc-200 truncate">
                        {r.originAddress} → {r.destAddress}
                      </div>
                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRide(r);
                            setEditRidePassenger(r.passengerName);
                            setEditRideOrigin(r.originAddress);
                            setEditRideDest(r.destAddress);
                            setEditRideFare(String(r.finalFare ?? r.estimatedFare));
                            setEditRideStatus(r.status);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1 text-[11px] font-semibold"
                        >
                          <Edit3 className="h-3 w-3" />
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => handleRequestDeleteSingleRide(r)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-300 dark:border-red-800 px-2 py-1 text-[11px] font-semibold text-red-600 dark:text-red-300 disabled:opacity-50"
                        >
                          {locked ? <Lock className="h-3 w-3 text-amber-500" /> : <Trash2 className="h-3 w-3" />}
                          {locked ? 'Travada' : 'Excluir'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tabela completa em telas >= md */}
              <div className="hidden md:block w-full max-w-full overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-200">
                    <tr>
                      <th className="py-2 pr-3">Passageiro</th>
                      <th className="py-2 pr-3">Motorista</th>
                      <th className="py-2 pr-3">Trajeto</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3 text-right">Valor</th>
                      <th className="py-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800 text-zinc-900 dark:text-zinc-100">
                    {rides.slice(0, 30).map((r) => {
                      const locked = isRideLocked(r);
                      return (
                        <tr key={r.id}>
                          <td className="py-2.5 pr-3 font-medium whitespace-nowrap">{r.passengerName}</td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">{r.driverName || 'Aguardando'}</td>
                          <td className="py-2.5 pr-3 max-w-[200px] truncate">
                            {r.originAddress} → {r.destAddress}
                          </td>
                          <td className="py-2.5 pr-3 capitalize whitespace-nowrap">{r.status.replace('_', ' ')}</td>
                          <td className="py-2.5 pr-3 text-right font-bold text-emerald-600 dark:text-emerald-300 tabular-nums whitespace-nowrap">
                            {formatCurrency(r.finalFare ?? r.estimatedFare)}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRide(r);
                                  setEditRidePassenger(r.passengerName);
                                  setEditRideOrigin(r.originAddress);
                                  setEditRideDest(r.destAddress);
                                  setEditRideFare(String(r.finalFare ?? r.estimatedFare));
                                  setEditRideStatus(r.status);
                                }}
                                className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                                title="Editar corrida"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={locked}
                                onClick={() => handleRequestDeleteSingleRide(r)}
                                className="p-1.5 text-zinc-500 hover:text-red-600 disabled:opacity-50"
                                title={locked ? 'Bloqueada por repasse ativo' : 'Excluir corrida'}
                              >
                                {locked ? (
                                  <Lock className="h-3.5 w-3.5 text-amber-500" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {section === 'vistorias' && (
          <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2 text-base font-bold text-zinc-950 dark:text-white">
              <FileCheck2 className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0" />
              Aprovação de Vistorias e Motoristas ({drivers.length})
            </div>

            {drivers.length === 0 ? (
              <p className="text-xs text-zinc-600 dark:text-zinc-200">Nenhum motorista cadastrado ainda.</p>
            ) : (
              <div className="space-y-3">
                {drivers.map((d) => {
                  const priv = driverPrivates[d.uid];
                  const livePhoto = d.photoUrl || priv?.selfieUrl;
                  const aiReport = priv?.vehicleInspectionReport;
                  return (
                    <div
                      key={d.uid}
                      className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {livePhoto && (
                          <DriverInspectionPhoto url={livePhoto} name={d.name} />
                        )}
                        <div className="space-y-1 text-xs min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-zinc-900 dark:text-white">
                            <span className="break-words">{d.name}</span>
                            <span
                              className={`text-xs font-semibold ${
                                d.status === 'aprovado'
                                  ? 'text-emerald-600 dark:text-emerald-300'
                                  : d.status === 'bloqueado'
                                  ? 'text-red-600 dark:text-red-300'
                                  : 'text-amber-600 dark:text-amber-300'
                              }`}
                            >
                              · {d.status.toUpperCase()}
                            </span>
                          </div>
                          <div className="text-zinc-700 dark:text-zinc-200 break-words">
                            {d.vehicleModel} · Placa {d.vehiclePlate} ({d.vehicleColor})
                            {d.pixKey ? ` · Pix: ${d.pixKey}` : ''}
                          </div>
                          {priv && (
                            <div className="text-zinc-600 dark:text-zinc-200 break-words">
                              Tel: {priv.phone} · CNH: {priv.cnhNumber} (
                              {priv.cnhEar ? 'Com EAR' : 'Sem EAR'}
                              {priv.cnhExpiryDate ? `, venc. ${priv.cnhExpiryDate}` : ''}) · CRLV: {priv.crlvNumber}
                              {priv.crlvExpiryDate ? ` (venc. ${priv.crlvExpiryDate})` : ''}
                            </div>
                          )}
                          {aiReport && (
                            <div className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121214] p-2 text-[11px] space-y-0.5">
                              <div className="font-bold text-zinc-900 dark:text-white">
                                Vistoria IA: {aiReport.approved ? 'Aprovada' : 'Com ressalvas'} · {aiReport.summary}
                              </div>
                              <div className="text-zinc-600 dark:text-zinc-300">
                                Placa visível: {aiReport.plateVisible ? 'Sim' : 'Não'} · Exterior: {aiReport.exteriorCondition} · Interior: {aiReport.interiorCondition}
                              </div>
                              {aiReport.alerts.length > 0 && (
                                <div className="text-amber-700 dark:text-amber-300">
                                  Alertas: {aiReport.alerts.join(' · ')}
                                </div>
                              )}
                            </div>
                          )}
                          {(priv?.cnhDocUrl || priv?.crlvDocUrl) && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {priv?.cnhDocUrl && (
                                <DocPreviewLink url={priv.cnhDocUrl} label="Ver Foto CNH" />
                              )}
                              {priv?.crlvDocUrl && (
                                <DocPreviewLink url={priv.crlvDocUrl} label="Ver Foto CRLV" />
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleApproveOrBlockDriver(d.uid, 'aprovado')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white text-brand-crisp hover:bg-emerald-500"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Aprovar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApproveOrBlockDriver(d.uid, 'bloqueado')}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-300 dark:border-red-700 px-3.5 text-xs font-semibold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <ShieldBan className="h-3.5 w-3.5" />
                          Bloquear
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {section === 'repasse' && (
          <div className="space-y-5 w-full min-w-0">
            <form
              onSubmit={(e) => void handleSaveCentralSettings(e)}
              className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                  Configuração de Taxa da Central & Pix de Repasse
                </h3>
                <button
                  type="button"
                  onClick={() => setFeePercent('0')}
                  className="text-xs font-semibold text-emerald-600 hover:underline shrink-0"
                >
                  Ativar 0% Modo Implantação
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full min-w-0">
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                    Taxa da Central (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="50"
                    value={feePercent}
                    onChange={(e) => setFeePercent(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white tabular-nums focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                  />
                  <div className="mt-1.5 flex gap-1.5">
                    {['0', '3', '5', '10'].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setFeePercent(pct)}
                        className="rounded-lg bg-[#F6F6F6] dark:bg-[#18181B] border border-[#E5E7EB] dark:border-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-zinc-800 dark:text-zinc-100"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                    Chave Pix da Central
                  </label>
                  <input
                    type="text"
                    value={pixKey}
                    onChange={(e) => setPixKey(e.target.value)}
                    placeholder="CNPJ, e-mail, telefone ou aleatória"
                    className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                    Cidade / Recebedor
                  </label>
                  <input
                    type="text"
                    value={pixCity}
                    onChange={(e) => setPixCity(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-zinc-950 dark:bg-white px-5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90"
                >
                  Salvar Taxa e Pix
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerateWeeklySettlements()}
                  className="min-h-[44px] rounded-xl bg-emerald-600 px-5 text-xs font-semibold text-white text-brand-crisp hover:bg-emerald-500"
                >
                  Gerar Fechamento Semanal
                </button>
              </div>
            </form>

            <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3 w-full min-w-0">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Fechamentos Semanais por Motorista ({settlements.length})
              </h3>
              {settlements.length === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-200">
                  Clique em "Gerar Fechamento Semanal" acima para calcular o repasse de cada motorista.
                </p>
              ) : (
                <div className="space-y-2.5 w-full min-w-0">
                  {settlements.map((st) => {
                    const priv = driverPrivates[st.driverUid];
                    return (
                      <div
                        key={st.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 sm:p-4 text-xs w-full min-w-0"
                      >
                        <div className="min-w-0 break-words">
                          <div className="font-bold text-sm text-zinc-900 dark:text-white">
                            {st.driverName} · {st.weekLabel}
                          </div>
                          <div className="text-zinc-600 dark:text-zinc-200 tabular-nums">
                            Bruto: {formatCurrency(st.totalGross)} · Taxa ({st.feePercent}%):{' '}
                            <strong className="text-zinc-950 dark:text-white">
                              {formatCurrency(st.feeAmount)}
                            </strong>{' '}
                            · Status: {st.status.toUpperCase()}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPixModalData({
                                open: true,
                                amount: st.feeAmount,
                                driverName: st.driverName,
                              })
                            }
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 px-3 font-semibold text-zinc-900 dark:text-white"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            QR Pix
                          </button>

                          <a
                            href={buildWhatsAppUrl(
                              priv?.phone || '',
                              `Olá ${st.driverName}, fechamento ${st.weekLabel} ${BRAND_NAME}: repasse de ${formatCurrency(
                                st.feeAmount
                              )} (${st.feePercent}%). Chave Pix: ${pixKey}`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 font-semibold text-white text-brand-crisp"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            Cobrar
                          </a>

                          {st.status === 'pendente' && (
                            <button
                              type="button"
                              onClick={() => void handleMarkSettlementPaid(st)}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 font-semibold text-white dark:text-zinc-950"
                            >
                              Dar Baixa (Pago)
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
        )}

        {section === 'disputas' && (
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4 w-full min-w-0">
            <div>
              <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                Repasses 24h entre Motoristas & Disputas ({driverTransfers.length})
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-300">
                Auditoria completa de repasses com confirmação dupla, código de dinheiro, comprovante e resolução de bloqueios.
              </p>
            </div>

            {driverTransfers.length === 0 ? (
              <p className="text-xs text-zinc-600 dark:text-zinc-300 py-4">
                Nenhum repasse entre motoristas registrado até o momento.
              </p>
            ) : (
              <div className="space-y-3">
                {driverTransfers.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-sm text-zinc-950 dark:text-white">
                        {t.collectorDriverName} → {t.creditorDriverName} · {formatCurrency(t.amount)}
                      </span>
                      <span
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-bold uppercase ${
                          t.status === 'concluido'
                            ? 'bg-emerald-600/20 text-emerald-700 dark:text-emerald-300'
                            : t.status === 'em_disputa' || t.status === 'vencido'
                            ? 'bg-red-600/20 text-red-700 dark:text-red-300'
                            : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {t.status.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="text-zinc-700 dark:text-zinc-300 space-y-0.5">
                      <div>
                        Corrida original #{t.originalRideId.slice(0, 8)} ({t.originalRideDate}): {t.originalRideOrigin} → {t.originalRideDest}
                      </div>
                      <div>
                        Recebedor: {t.collectorDriverName} · Tel: {t.collectorDriverPhone || '-'} · {t.collectorVehicle} ({t.collectorPlate}) · Pix: {t.collectorPixKey || '-'}
                      </div>
                      <div>
                        Credor: {t.creditorDriverName} · Pix: {t.creditorPixKey || '-'} · Prazo: {new Date(t.dueAtMs).toLocaleString('pt-BR')} · Cód. dinheiro: {t.cashCode4}
                      </div>
                      {t.disputeReason && (
                        <div className="font-semibold text-red-600 dark:text-red-300">
                          Motivo da disputa: {t.disputeReason}
                        </div>
                      )}
                    </div>

                    {t.proofPhotoUrl && (
                      <img
                        src={t.proofPhotoUrl}
                        alt="Comprovante do repasse"
                        className="max-h-40 rounded-lg border border-zinc-300 dark:border-zinc-700 object-contain bg-black"
                      />
                    )}

                    {t.status !== 'concluido' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleResolveTransfer(t)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Concluir Repasse & Desbloquear
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleApproveOrBlockDriver(t.collectorDriverUid, 'aprovado')
                          }
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 px-3 text-xs font-semibold"
                        >
                          Desbloquear Motorista
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'suporte' && (
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4 w-full min-w-0">
            <div>
              <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                Atendimentos Internos da Central ({centralTickets.length})
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-300">
                Chamados abertos por passageiros e motoristas diretamente no aplicativo (sem expor número privado da central).
              </p>
            </div>

            {centralTickets.length === 0 ? (
              <p className="text-xs text-zinc-600 dark:text-zinc-300 py-4">
                Nenhum atendimento interno aberto no momento.
              </p>
            ) : (
              <div className="space-y-3">
                {centralTickets.map((ticket) => (
                  <div
                    key={ticket.id}
                    className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-zinc-950 dark:text-white">
                        {ticket.userName} ({ticket.userRole === 'driver' ? 'Motorista' : 'Passageiro'}) · {ticket.subject}
                      </div>
                      <span
                        className={`rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase ${
                          ticket.status === 'encerrado'
                            ? 'bg-zinc-300 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                            : ticket.status === 'respondido'
                            ? 'bg-emerald-600/20 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {ticket.status}
                      </span>
                    </div>

                    <div className="space-y-1.5 max-h-44 overflow-y-auto rounded-lg bg-white dark:bg-[#121214] p-2.5 border border-zinc-200 dark:border-zinc-800">
                      {(ticket.messages || []).map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-lg px-2.5 py-1.5 ${
                            m.senderRole === 'adm'
                              ? 'bg-emerald-600/15 text-zinc-900 dark:text-emerald-100 ml-4'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 mr-4'
                          }`}
                        >
                          <div className="text-[10px] font-bold opacity-75">
                            {m.senderName} · {m.createdAtStr}
                          </div>
                          <div>{m.text}</div>
                        </div>
                      ))}
                    </div>

                    {ticket.id && ticket.status !== 'encerrado' && (
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={ticketReplyMap[ticket.id] || ''}
                          onChange={(e) =>
                            setTicketReplyMap((prev) => ({
                              ...prev,
                              [ticket.id!]: e.target.value,
                            }))
                          }
                          placeholder="Responder chamado interno..."
                          className="flex-1 min-w-[180px] min-h-[38px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 text-xs text-zinc-950 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => void handleReplyTicket(ticket, false)}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Responder
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReplyTicket(ticket, true)}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-zinc-300 dark:border-zinc-700 px-3 text-xs font-semibold"
                        >
                          Encerrar
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'ia' && (
          <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                Treinar Atendimento Virtual IA
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                A base oficial {BRAND_NAME} com regras de negócio, LGPD e 100 perguntas e respostas já está ativa. O número privado da central nunca é exposto pela IA; todo atendimento humano ocorre pelo chat interno.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-800 dark:text-zinc-100 mb-1">
                Instruções Personalizadas da Central
              </label>
              <textarea
                rows={4}
                maxLength={12000}
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="Ex: Nossa central atende 24h na região. Taxa semanal ou horários especiais..."
                className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3 text-sm text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
              />
            </div>

            <div className="space-y-3 pt-2 border-t border-zinc-100 dark:border-zinc-700 w-full min-w-0">
              <div className="text-xs font-bold text-zinc-900 dark:text-white">
                Perguntas e Respostas (FAQ Oficial) ({aiFaq.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full min-w-0">
                <input
                  type="text"
                  value={newFaqQ}
                  onChange={(e) => setNewFaqQ(e.target.value)}
                  placeholder="Pergunta frequente (ex: Como enviar CNH?)"
                  className="w-full min-w-0 min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                />
                <div className="flex gap-2 w-full min-w-0">
                  <input
                    type="text"
                    value={newFaqA}
                    onChange={(e) => setNewFaqA(e.target.value)}
                    placeholder="Resposta oficial..."
                    className="w-full min-w-0 min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newFaqQ.trim() || !newFaqA.trim()) return;
                      setAiFaq((prev) => [
                        ...prev,
                        {
                          id: String(Date.now()),
                          question: newFaqQ.trim(),
                          answer: newFaqA.trim(),
                        },
                      ]);
                      setNewFaqQ('');
                      setNewFaqA('');
                    }}
                    className="min-h-[42px] shrink-0 rounded-xl bg-zinc-950 dark:bg-white px-3.5 text-xs font-semibold text-white dark:text-zinc-950 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {aiFaq.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700 text-xs"
                  >
                    <div>
                      <div className="font-bold text-zinc-950 dark:text-white">{item.question}</div>
                      <div className="text-zinc-600 dark:text-zinc-200 mt-0.5">{item.answer}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAiFaq((prev) => prev.filter((f) => f.id !== item.id))
                      }
                      className="p-1 text-zinc-500 dark:text-zinc-300 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSaveCentralSettings()}
              className="min-h-[46px] rounded-xl bg-zinc-950 dark:bg-white px-5 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90"
            >
              Salvar Treinamento da IA
            </button>
          </div>
        )}
      </div>

      <PixModal
        open={pixModalData.open}
        onClose={() => setPixModalData((d) => ({ ...d, open: false }))}
        pixKey={pixKey}
        merchantName={pixMerchantName}
        merchantCity={pixCity}
        amount={pixModalData.amount}
        title={`Repasse Semanal — ${pixModalData.driverName}`}
      />

      {confirmFleetWipeOpen && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
          onClick={() => !wipingFleet && setConfirmFleetWipeOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl border border-red-300 dark:border-red-900 bg-white dark:bg-black p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-red-600 dark:text-red-400">
                <AlertTriangle className="h-6 w-6 shrink-0" />
                <h3 className="text-base font-extrabold">
                  Limpar Histórico Concluído da Frota?
                </h3>
              </div>
              <button
                type="button"
                disabled={wipingFleet}
                onClick={() => setConfirmFleetWipeOpen(false)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
              Esta ação apaga permanentemente corridas concluídas, chats, recibos sem trava de repasse, despesas e clientes da central. Registros vinculados a repasses pendentes, em disputa ou vencidos ficam protegidos.
            </p>

            {wipeProgress && (
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                {wipeProgress}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={wipingFleet}
                onClick={() => setConfirmFleetWipeOpen(false)}
                className="min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={wipingFleet}
                onClick={() => void handleConfirmFleetWipe()}
                className="min-h-[44px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {wipingFleet ? 'Excluindo...' : 'Confirmar Exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingRide && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setEditingRide(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Editar Corrida #{editingRide.id.slice(0, 8)}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRide(null)}
                className="p-1 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              value={editRidePassenger}
              onChange={(e) => setEditRidePassenger(e.target.value)}
              placeholder="Nome do passageiro"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editRideOrigin}
              onChange={(e) => setEditRideOrigin(e.target.value)}
              placeholder="Origem"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editRideDest}
              onChange={(e) => setEditRideDest(e.target.value)}
              placeholder="Destino"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={editRideFare}
                onChange={(e) => setEditRideFare(e.target.value)}
                placeholder="Valor (R$)"
                className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
              />
              <select
                value={editRideStatus}
                onChange={(e) => setEditRideStatus(e.target.value as RideStatus)}
                className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-2 text-xs text-zinc-950 dark:text-white"
              >
                <option value="aguardando">Aguardando</option>
                <option value="aceita">Aceita</option>
                <option value="a_caminho">A caminho</option>
                <option value="em_andamento">Em andamento</option>
                <option value="aguardando_pagamento">Aguardando pagamento</option>
                <option value="concluida">Concluída</option>
                <option value="cancelada">Cancelada</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingRide(null)}
                className="min-h-[40px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const nextVal = parseBrDecimal(editRideFare);
                  await updateDoc(doc(db, 'rides', editingRide.id), {
                    passengerName: editRidePassenger.trim() || editingRide.passengerName,
                    originAddress: editRideOrigin.trim() || editingRide.originAddress,
                    destAddress: editRideDest.trim() || editingRide.destAddress,
                    ...(nextVal > 0 ? { finalFare: nextVal, estimatedFare: nextVal } : {}),
                    status: editRideStatus,
                    updatedAt: serverTimestamp(),
                  });
                  setEditingRide(null);
                  setFeedback('Corrida atualizada!');
                }}
                className="min-h-[40px] rounded-xl bg-emerald-600 text-xs font-bold text-white"
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}
      {deletingRide && (
        <div
          className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !deletingRideBusy && setDeletingRide(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-sm font-extrabold">Excluir Corrida?</h3>
              </div>
              <button
                type="button"
                disabled={deletingRideBusy}
                onClick={() => setDeletingRide(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Deseja apagar permanentemente a corrida de{' '}
              <strong>{deletingRide.passengerName}</strong> ({deletingRide.originAddress} →{' '}
              {deletingRide.destAddress})?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={deletingRideBusy}
                onClick={() => setDeletingRide(null)}
                className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingRideBusy}
                onClick={() => void handleConfirmDeleteSingleRide()}
                className="min-h-[42px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingRideBusy ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
