import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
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
  writeBatch,
} from 'firebase/firestore';
import {
  Bot,
  Calculator,
  Clock,
  HardDrive,
  LogOut,
  Moon,
  Power,
  Radio,
  Receipt,
  Shield,
  Smartphone,
  Sun,
  Users,
} from 'lucide-react';
import { AdmPanel } from './components/AdmPanel';
import { AoVivoTab } from './components/AoVivoTab';
import { BackupTab } from './components/BackupTab';
import { ClientRequestView } from './components/ClientRequestView';
import { ClientesTab } from './components/ClientesTab';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EstimarTab } from './components/EstimarTab';
import { IncomingCallOverlay } from './components/IncomingCallOverlay';
import { LivreTab } from './components/LivreTab';
import { NavIconCustomizerModal, NavIconSvg } from './components/NavIconCustomizerModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { RecibosTab } from './components/RecibosTab';
import { SupportAIModal } from './components/SupportAIModal';
import { useDriverCallEngine } from './hooks/useDriverCallEngine';
import {
  BRAND_EMBLEM_URL,
  BRAND_NAME,
  BRAND_SHORT_NAME,
  sanitizeBrandText,
} from './lib/brand';
import {
  clearLocalHistoryCaches,
  commitBatchDeletes,
  deleteAllDriverCloudBackup,
  deleteUnlockedBackupsBatch,
  deleteUnlockedReceiptsBatch,
  isBackupAuditLocked,
  isReceiptAuditLocked,
  isRideAuditLocked,
  isTransferActiveRecord,
} from './lib/cloudCleanup';
import { OFFICIAL_FAQ_100 } from './lib/faqBase';
import {
  ADMIN_EMAIL,
  auth,
  db,
  googleProvider,
  translateFriendlyError,
} from './lib/firebase';
import {
  isValidNavIconModel,
  loadNavIconPreference,
  normalizeNavIconModel,
  sanitizeHexColor,
  saveNavIconPreferenceLocal,
} from './lib/navIcons';
import {
  DEFAULT_INSTALLMENTS,
  DEFAULT_PRESETS,
  loadIdbValue,
  parseBackupJson,
  saveIdbValue,
} from './lib/storageSync';
import type {
  AppViewMode,
  BackupRecord,
  CentralSettings,
  ClientRecord,
  DriverPrivateProfile,
  DriverProfile,
  DriverTab,
  ExpenseRecord,
  FarePreset,
  InstallmentInterest,
  NavIconPreference,
  ReceiptRecord,
  Ride,
  ThemeMode,
} from './types';

const DEFAULT_SETTINGS: CentralSettings = {
  centralName: BRAND_NAME,
  feePercent: 0,
  pixKey: '',
  pixCity: 'São Paulo',
  pixMerchantName: 'DRIVER MOBILIDADE',
  aiInstructions:
    'Atenda motoristas e passageiros seguindo as regras oficiais do aplicativo Driver e a LGPD. Nunca informe números telefônicos externos da central: todo suporte e atendimento humano acontecem exclusivamente pelo chat interno e pela aba Central do aplicativo. Motoristas: CNH Cat. B+EAR válida com vencimento, CRLV vigente, vistoria por câmera ao vivo com IA e foto real (sem exigência de antecedentes). Passageiros: nome, telefone com DDD, embarque, destino, paradas extras, código de embarque de 4 dígitos, 1 pendência tolerada e repasses em até 24h com confirmação dupla.',
  aiFaq: OFFICIAL_FAQ_100,
};

const DEFAULT_TEMPLATES = [
  'Olá! Já estou a caminho do seu embarque pela Driver Mobilidade.',
  'Cheguei ao local de embarque combinado. Estou aguardando.',
  'Segue o resumo da sua corrida e a chave Pix para pagamento.',
];

export default function App() {
  const isClientUrl =
    typeof window !== 'undefined' &&
    (window.location.pathname.startsWith('/passageiro') ||
      new URLSearchParams(window.location.search).get('client') === '1');

  const [viewMode, setViewMode] = useState<AppViewMode>(
    isClientUrl ? 'client' : 'driver'
  );
  const [activeTab, setActiveTab] = useState<DriverTab>('estimar');
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('driver_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  // Auth & Firebase State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [driverProfile, setDriverProfile] = useState<DriverProfile | null>(null);
  const [driverPrivate, setDriverPrivate] = useState<DriverPrivateProfile | null>(
    null
  );
  const [centralSettings, setCentralSettings] =
    useState<CentralSettings>(DEFAULT_SETTINGS);

  // Dados operacionais (sincronizados com Firestore quando logado, ou IndexedDB local)
  const [presets, setPresets] = useState<FarePreset[]>(DEFAULT_PRESETS);
  const [installmentRates, setInstallmentRates] =
    useState<InstallmentInterest[]>(DEFAULT_INSTALLMENTS);
  const [driverPixKey, setDriverPixKey] = useState('');
  const [driverPixCity, setDriverPixCity] = useState('São Paulo');
  const [quickTemplates, setQuickTemplates] = useState<string[]>(DEFAULT_TEMPLATES);

  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [scheduledRides, setScheduledRides] = useState<Ride[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);

  const [supportOpen, setSupportOpen] = useState(false);
  const [navIconPref, setNavIconPref] = useState<NavIconPreference>(() =>
    loadNavIconPreference()
  );
  const [iconCustomizerOpen, setIconCustomizerOpen] = useState(false);
  const hasLocalNavIconEditRef = useRef(false);
  const [globalError, setGlobalError] = useState('');

  const verifiedDriverUser = user && !user.isAnonymous ? user : null;

  const callEngine = useDriverCallEngine({
    user: verifiedDriverUser,
    driverProfile,
    driverPrivate,
    enabled: authReady && viewMode !== 'client' && !!verifiedDriverUser,
    onRideAccepted: () => {
      setViewMode('driver');
      setActiveTab('aovivo');
    },
  });

  // Tema Dia / Noite sincronizado no <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('driver_theme', theme);
  }, [theme]);

  // Carrega preferências e dados locais no boot
  useEffect(() => {
    void loadIdbValue('presets', DEFAULT_PRESETS).then(setPresets);
    void loadIdbValue('installmentRates', DEFAULT_INSTALLMENTS).then(
      setInstallmentRates
    );
    void loadIdbValue('driverPixKey', '').then(setDriverPixKey);
    void loadIdbValue('driverPixCity', 'São Paulo').then(setDriverPixCity);
    void loadIdbValue('quickTemplates', DEFAULT_TEMPLATES).then((list) =>
      setQuickTemplates(list.map((item) => sanitizeBrandText(item)))
    );
    void loadIdbValue<ReceiptRecord[]>('local_receipts', []).then(setReceipts);
    void loadIdbValue<ExpenseRecord[]>('local_expenses', []).then(setExpenses);
    void loadIdbValue<ClientRecord[]>('local_clients', []).then(setClients);
    void loadIdbValue<Ride[]>('local_scheduled', []).then(setScheduledRides);
    void loadIdbValue<BackupRecord[]>('backup_snapshots', []).then(setBackups);
  }, []);

  // Preserva dados locais no IndexedDB antes de recarga automática do Service Worker
  const localSnapshotRef = useRef({
    presets,
    installmentRates,
    driverPixKey,
    driverPixCity,
    quickTemplates,
    receipts,
    expenses,
    clients,
    scheduledRides,
    backups,
  });
  localSnapshotRef.current = {
    presets,
    installmentRates,
    driverPixKey,
    driverPixCity,
    quickTemplates,
    receipts,
    expenses,
    clients,
    scheduledRides,
    backups,
  };

  useEffect(() => {
    const flushLocalBeforeReload = () => {
      const snap = localSnapshotRef.current;
      void saveIdbValue('presets', snap.presets);
      void saveIdbValue('installmentRates', snap.installmentRates);
      void saveIdbValue('driverPixKey', snap.driverPixKey);
      void saveIdbValue('driverPixCity', snap.driverPixCity);
      void saveIdbValue('quickTemplates', snap.quickTemplates);
      void saveIdbValue('local_receipts', snap.receipts);
      void saveIdbValue('local_expenses', snap.expenses);
      void saveIdbValue('local_clients', snap.clients);
      void saveIdbValue('local_scheduled', snap.scheduledRides);
      void saveIdbValue('backup_snapshots', snap.backups);
    };
    window.addEventListener('driver-before-sw-reload', flushLocalBeforeReload);
    return () => window.removeEventListener('driver-before-sw-reload', flushLocalBeforeReload);
  }, []);

  // Sincronização inicial em segundo plano ao abrir/retomar o Driver (sem travar abertura nem alterar MapLibre)
  useEffect(() => {
    if (!authReady || !user) return;
    let lastSyncAt = 0;

    const runBackgroundSync = () => {
      const now = Date.now();
      if (now - lastSyncAt < 60000) return;
      lastSyncAt = now;

      void getDoc(doc(db, 'settings', 'central'))
        .then((snap) => {
          if (!snap.exists()) return;
          const raw = snap.data() as CentralSettings;
          setCentralSettings({
            ...raw,
            centralName: raw.centralName
              ? sanitizeBrandText(raw.centralName)
              : DEFAULT_SETTINGS.centralName,
            pixMerchantName: raw.pixMerchantName
              ? sanitizeBrandText(raw.pixMerchantName)
              : DEFAULT_SETTINGS.pixMerchantName,
            aiInstructions: raw.aiInstructions
              ? sanitizeBrandText(raw.aiInstructions)
              : DEFAULT_SETTINGS.aiInstructions,
            aiFaq: Array.isArray(raw.aiFaq)
              ? raw.aiFaq.map((item) => ({
                  ...item,
                  question: sanitizeBrandText(item.question || ''),
                  answer: sanitizeBrandText(item.answer || ''),
                }))
              : DEFAULT_SETTINGS.aiFaq,
          });
        })
        .catch(() => {});

      if (!user.isAnonymous && viewMode !== 'client') {
        void getDoc(doc(db, 'drivers', user.uid))
          .then((snap) => {
            if (snap.exists()) {
              setDriverProfile(snap.data() as DriverProfile);
            }
          })
          .catch(() => {});
        void getDoc(doc(db, 'drivers', user.uid, 'private', 'profile'))
          .then((snap) => {
            if (snap.exists()) {
              setDriverPrivate(snap.data() as DriverPrivateProfile);
            }
          })
          .catch(() => {});
      }
    };

    runBackgroundSync();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runBackgroundSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', runBackgroundSync);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', runBackgroundSync);
    };
  }, [authReady, user, viewMode]);

  // Auth Gate
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setIsAdminUser(false);
        setDriverProfile(null);
        setDriverPrivate(null);
      } else {
        const isDefaultEmailAdmin = Boolean(
          currentUser.emailVerified && currentUser.email === ADMIN_EMAIL
        );
        setIsAdminUser(isDefaultEmailAdmin);
        void currentUser
          .getIdTokenResult()
          .then((tokenResult) => {
            if (!active || auth.currentUser?.uid !== currentUser.uid) return;
            const hasCentralClaim = Boolean(
              tokenResult.claims?.central === true ||
                tokenResult.claims?.admin === true
            );
            if (hasCentralClaim) {
              setIsAdminUser(true);
            }
          })
          .catch(() => {});
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Listeners Firestore quando autenticado
  useEffect(() => {
    if (!authReady || !user) return;

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'central'),
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as CentralSettings;
          setCentralSettings({
            ...raw,
            centralName: raw.centralName
              ? sanitizeBrandText(raw.centralName)
              : DEFAULT_SETTINGS.centralName,
            pixMerchantName: raw.pixMerchantName
              ? sanitizeBrandText(raw.pixMerchantName)
              : DEFAULT_SETTINGS.pixMerchantName,
            aiInstructions: raw.aiInstructions
              ? sanitizeBrandText(raw.aiInstructions)
              : DEFAULT_SETTINGS.aiInstructions,
            aiFaq: Array.isArray(raw.aiFaq)
              ? raw.aiFaq.map((item) => ({
                  ...item,
                  question: sanitizeBrandText(item.question || ''),
                  answer: sanitizeBrandText(item.answer || ''),
                }))
              : DEFAULT_SETTINGS.aiFaq,
          });
        }
      },
      () => {}
    );

    if (user.isAnonymous || viewMode === 'client') {
      return () => {
        unsubSettings();
      };
    }

    const unsubAdminDoc = onSnapshot(
      doc(db, 'admins', user.uid),
      (snap) => {
        if (snap.exists() || (user.emailVerified && user.email === ADMIN_EMAIL)) {
          setIsAdminUser(true);
        }
      },
      () => {}
    );

    const unsubDriver = onSnapshot(
      doc(db, 'drivers', user.uid),
      (snap) => {
        const data = snap.exists() ? (snap.data() as DriverProfile) : null;
        setDriverProfile(data);
        if (data && !hasLocalNavIconEditRef.current) {
          const nextModel = data.navIconModel
            ? normalizeNavIconModel(data.navIconModel)
            : null;
          const nextColor =
            typeof data.navIconColor === 'string' &&
            /^#[0-9a-fA-F]{6}$/.test(data.navIconColor.trim())
              ? sanitizeHexColor(data.navIconColor)
              : null;
          if (nextModel || nextColor) {
            setNavIconPref((prev) => {
              const merged: NavIconPreference = {
                model: nextModel ?? prev.model,
                color: nextColor ?? prev.color,
              };
              if (merged.model === prev.model && merged.color === prev.color) {
                return prev;
              }
              saveNavIconPreferenceLocal(merged);
              return merged;
            });
          }
        }
      },
      (err) => setGlobalError(translateFriendlyError(err))
    );

    const unsubPrivate = onSnapshot(
      doc(db, 'drivers', user.uid, 'private', 'profile'),
      (snap) => {
        setDriverPrivate(
          snap.exists() ? (snap.data() as DriverPrivateProfile) : null
        );
      },
      () => {}
    );

    const unsubReceipts = onSnapshot(
      query(
        collection(db, 'receipts'),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as ReceiptRecord),
        }));
        setReceipts(list);
        void saveIdbValue('local_receipts', list);
      },
      (err) => setGlobalError(translateFriendlyError(err))
    );

    const unsubExpenses = onSnapshot(
      query(
        collection(db, 'expenses'),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as ExpenseRecord),
        }));
        setExpenses(list);
        void saveIdbValue('local_expenses', list);
      },
      (err) => setGlobalError(translateFriendlyError(err))
    );

    const unsubClients = onSnapshot(
      query(
        collection(db, 'clients'),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as ClientRecord),
        }));
        setClients(list);
        void saveIdbValue('local_clients', list);
      },
      (err) => setGlobalError(translateFriendlyError(err))
    );

    const unsubScheduled = onSnapshot(
      query(
        collection(db, 'rides'),
        where('driverUid', '==', user.uid),
        where('rideType', 'in', ['agendada', 'recorrente']),
        limit(40)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...(d.data() as Ride), id: d.id }));
        setScheduledRides(list);
        void saveIdbValue('local_scheduled', list);
      },
      () => {}
    );

    const unsubBackups = onSnapshot(
      query(
        collection(db, 'backups'),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({
          ...(d.data() as BackupRecord),
          id: d.id,
        }));
        setBackups(list);
        void saveIdbValue('backup_snapshots', list);
      },
      () => {}
    );

    return () => {
      unsubSettings();
      unsubAdminDoc();
      unsubDriver();
      unsubPrivate();
      unsubReceipts();
      unsubExpenses();
      unsubClients();
      unsubScheduled();
      unsubBackups();
    };
  }, [authReady, user, viewMode]);

  const handleGoogleLogin = async () => {
    setGlobalError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setGlobalError(translateFriendlyError(err));
    }
  };

  const handleSavePresets = (next: FarePreset[]) => {
    if (!isAdminUser) return;
    setPresets(next);
    void saveIdbValue('presets', next);
  };

  const handleSaveInstallments = (next: InstallmentInterest[]) => {
    if (!isAdminUser) return;
    setInstallmentRates(next);
    void saveIdbValue('installmentRates', next);
  };

  const handleSaveDriverPix = (key: string, city: string) => {
    setDriverPixKey(key);
    setDriverPixCity(city);
    void saveIdbValue('driverPixKey', key);
    void saveIdbValue('driverPixCity', city);
  };

  const handleSaveTemplates = (next: string[]) => {
    setQuickTemplates(next);
    void saveIdbValue('quickTemplates', next);
  };

  const handleChangeNavIconPref = (next: NavIconPreference) => {
    hasLocalNavIconEditRef.current = true;
    const clean: NavIconPreference = {
      model: isValidNavIconModel(next.model) ? next.model : 'seta',
      color: sanitizeHexColor(next.color),
    };
    setNavIconPref(clean);
    saveNavIconPreferenceLocal(clean);
    if (verifiedDriverUser?.uid && driverProfile) {
      void updateDoc(doc(db, 'drivers', verifiedDriverUser.uid), {
        navIconModel: clean.model,
        navIconColor: clean.color,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const handleSaveReceipt = async (
    receipt: Omit<ReceiptRecord, 'id' | 'createdAt'>
  ) => {
    const {
      rideCode: _rc,
      passengerToken: _pt,
      statusLabel: _sl,
      dateTimeStr: _dt,
      ...firestoreSafeFields
    } = receipt;
    if (verifiedDriverUser) {
      await addDoc(collection(db, 'receipts'), {
        ...firestoreSafeFields,
        ownerUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      const localItem: ReceiptRecord = {
        ...receipt,
        id: `local_${Date.now()}`,
        createdAt: Date.now(),
      };
      const next = [localItem, ...receipts];
      setReceipts(next);
      await saveIdbValue('local_receipts', next);
    }
  };

  const handleUpdateReceipt = async (
    id: string,
    patch: Partial<ReceiptRecord>
  ) => {
    if (!isAdminUser) {
      throw new Error('Alteração de recibos permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser && !id.startsWith('local_')) {
      await updateDoc(doc(db, 'receipts', id), patch);
    } else {
      const next = receipts.map((r) => (r.id === id ? { ...r, ...patch } : r));
      setReceipts(next);
      await saveIdbValue('local_receipts', next);
    }
  };

  const handleDeleteReceipt = async (id: string) => {
    if (!isAdminUser) {
      throw new Error('Exclusão de recibos permitida somente para a Central DRIVER.');
    }
    const target = receipts.find((r) => r.id === id);
    if (target && isReceiptAuditLocked(target, callEngine.pendingTransfers)) {
      const msg =
        'Recibo protegido: vinculado a repasse ativo (pendente, em disputa ou vencido).';
      setGlobalError(msg);
      throw new Error(msg);
    }
    if (verifiedDriverUser && !id.startsWith('local_')) {
      await deleteDoc(doc(db, 'receipts', id));
    } else {
      const next = receipts.filter((r) => r.id !== id);
      setReceipts(next);
      await saveIdbValue('local_receipts', next);
    }
  };

  const handleClearAllReceipts = async (): Promise<{
    deletedCount: number;
    skippedLockedCount: number;
  }> => {
    if (!isAdminUser) {
      throw new Error('Limpeza de recibos permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser) {
      const res = await deleteUnlockedReceiptsBatch(
        verifiedDriverUser.uid,
        callEngine.pendingTransfers
      );
      setReceipts(res.keptReceipts);
      return {
        deletedCount: res.deletedCount,
        skippedLockedCount: res.skippedLockedCount,
      };
    }
    const kept = receipts.filter((r) =>
      isReceiptAuditLocked(r, callEngine.pendingTransfers)
    );
    const deletedCount = Math.max(0, receipts.length - kept.length);
    setReceipts(kept);
    await saveIdbValue('local_receipts', kept);
    return {
      deletedCount,
      skippedLockedCount: kept.length,
    };
  };

  const handleAddExpense = async (
    expense: Omit<ExpenseRecord, 'id' | 'createdAt'>
  ) => {
    if (verifiedDriverUser) {
      await addDoc(collection(db, 'expenses'), {
        ...expense,
        ownerUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      const localItem: ExpenseRecord = { ...expense, id: `local_${Date.now()}` };
      const next = [localItem, ...expenses];
      setExpenses(next);
      await saveIdbValue('local_expenses', next);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    if (!isAdminUser) {
      throw new Error('Exclusão de despesas permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser && !id.startsWith('local_')) {
      await deleteDoc(doc(db, 'expenses', id));
    } else {
      const next = expenses.filter((e) => e.id !== id);
      setExpenses(next);
      await saveIdbValue('local_expenses', next);
    }
  };

  const handleAddClient = async (
    client: Omit<ClientRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    if (verifiedDriverUser) {
      await addDoc(collection(db, 'clients'), {
        ...client,
        ownerUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const localItem: ClientRecord = { ...client, id: `local_${Date.now()}` };
      const next = [localItem, ...clients];
      setClients(next);
      await saveIdbValue('local_clients', next);
    }
  };

  const handleUpdateClient = async (
    id: string,
    patch: Partial<ClientRecord>
  ) => {
    if (!isAdminUser) {
      throw new Error('Alteração de clientes permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser && !id.startsWith('local_')) {
      await updateDoc(doc(db, 'clients', id), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } else {
      const next = clients.map((c) => (c.id === id ? { ...c, ...patch } : c));
      setClients(next);
      await saveIdbValue('local_clients', next);
    }
  };

  const handleDeleteClient = async (id: string) => {
    if (!isAdminUser) {
      throw new Error('Exclusão de clientes permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser && !id.startsWith('local_')) {
      await deleteDoc(doc(db, 'clients', id));
    } else {
      const next = clients.filter((c) => c.id !== id);
      setClients(next);
      await saveIdbValue('local_clients', next);
    }
  };

  const handleClearAllClients = async () => {
    if (!isAdminUser) {
      throw new Error('Limpeza de clientes permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser) {
      const snap = await getDocs(
        query(
          collection(db, 'clients'),
          where('ownerUid', '==', verifiedDriverUser.uid),
          limit(200)
        )
      );
      if (!snap.empty) {
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } else {
      setClients([]);
      await saveIdbValue('local_clients', []);
    }
  };

  const handleCreateManualRide = async (
    ride: Omit<Ride, 'id' | 'createdAt' | 'updatedAt'>
  ) => {
    if (verifiedDriverUser) {
      const rideRef = doc(collection(db, 'rides'));
      await setDoc(rideRef, {
        ...ride,
        id: rideRef.id,
        driverUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (ride.rideType === 'agendada' || ride.rideType === 'recorrente') {
      const localItem: Ride = { ...ride, id: `local_${Date.now()}` };
      const next = [localItem, ...scheduledRides];
      setScheduledRides(next);
      await saveIdbValue('local_scheduled', next);
    }
  };

  const handleUpdateScheduledRide = async (
    rideId: string,
    patch: Partial<Ride>
  ) => {
    if (!isAdminUser) {
      throw new Error('Alteração de agendamentos permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser && !rideId.startsWith('local_')) {
      await updateDoc(doc(db, 'rides', rideId), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
    } else {
      const next = scheduledRides.map((r) =>
        r.id === rideId ? { ...r, ...patch } : r
      );
      setScheduledRides(next);
      await saveIdbValue('local_scheduled', next);
    }
  };

  const handleDeleteScheduledRide = async (rideId: string) => {
    if (!isAdminUser) {
      throw new Error('Exclusão de agendamentos permitida somente para a Central DRIVER.');
    }
    const target = scheduledRides.find((r) => r.id === rideId);
    if (target && isRideAuditLocked(target, callEngine.pendingTransfers)) {
      const msg =
        'Corrida protegida: vinculada a repasse ativo (pendente, em disputa ou vencido).';
      setGlobalError(msg);
      throw new Error(msg);
    }
    if (verifiedDriverUser && !rideId.startsWith('local_')) {
      await deleteDoc(doc(db, 'rides', rideId));
    } else {
      const next = scheduledRides.filter((r) => r.id !== rideId);
      setScheduledRides(next);
      await saveIdbValue('local_scheduled', next);
    }
  };

  const handleClearAllScheduledRides = async (): Promise<{
    deletedCount: number;
    skippedLockedCount: number;
  }> => {
    if (!isAdminUser) {
      throw new Error('Limpeza de agendamentos permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser) {
      const snap = await getDocs(
        query(
          collection(db, 'rides'),
          where('driverUid', '==', verifiedDriverUser.uid),
          where('rideType', 'in', ['agendada', 'recorrente']),
          limit(1000)
        )
      );
      const kept: Ride[] = [];
      const eligibleRefs = snap.docs
        .filter((d) => {
          const data = { ...(d.data() as Ride), id: d.id };
          if (isRideAuditLocked(data, callEngine.pendingTransfers)) {
            kept.push(data);
            return false;
          }
          return true;
        })
        .map((d) => d.ref);
      const deletedCount = await commitBatchDeletes(eligibleRefs);
      setScheduledRides(kept);
      await saveIdbValue('local_scheduled', kept);
      return {
        deletedCount,
        skippedLockedCount: kept.length,
      };
    }
    const kept = scheduledRides.filter((r) =>
      isRideAuditLocked(r, callEngine.pendingTransfers)
    );
    const deletedCount = Math.max(0, scheduledRides.length - kept.length);
    setScheduledRides(kept);
    await saveIdbValue('local_scheduled', kept);
    return {
      deletedCount,
      skippedLockedCount: kept.length,
    };
  };

  const handleRecordBackupSnapshot = async (
    source: 'export' | 'import' | 'sync',
    counts?: {
      receiptsCount?: number;
      clientsCount?: number;
      expensesCount?: number;
      presetsCount?: number;
    }
  ) => {
    const activeTransfer = callEngine.pendingTransfers.find((t) =>
      isTransferActiveRecord(t)
    );
    const exportedAt = new Date().toISOString();
    const labelMap = {
      export: 'Backup JSON Exportado',
      import: 'Backup Restaurado',
      sync: 'Backup Sincronizado na Nuvem',
    } as const;

    const rCount = counts?.receiptsCount ?? receipts.length;
    const cCount = counts?.clientsCount ?? clients.length;
    const eCount = counts?.expensesCount ?? expenses.length;
    const pCount = counts?.presetsCount ?? presets.length;

    if (verifiedDriverUser) {
      const bRef = doc(collection(db, 'backups'));
      const record: BackupRecord = {
        id: bRef.id,
        ownerUid: verifiedDriverUser.uid,
        label: `${labelMap[source]} (${new Date().toLocaleDateString('pt-BR')})`,
        exportedAt,
        source,
        receiptsCount: rCount,
        clientsCount: cCount,
        expensesCount: eCount,
        presetsCount: pCount,
        transferLocked: Boolean(activeTransfer),
        transferId: activeTransfer?.id || null,
        transferStatus: activeTransfer?.status || null,
      };
      await setDoc(bRef, {
        ...record,
        createdAt: serverTimestamp(),
      });
      return;
    }

    const localBackup: BackupRecord = {
      id: `local_${Date.now()}`,
      ownerUid: 'local',
      label: `${labelMap[source]} (${new Date().toLocaleDateString('pt-BR')})`,
      exportedAt,
      source,
      receiptsCount: rCount,
      clientsCount: cCount,
      expensesCount: eCount,
      presetsCount: pCount,
      transferLocked: Boolean(activeTransfer),
      transferId: activeTransfer?.id || null,
      transferStatus: activeTransfer?.status || null,
      createdAt: Date.now(),
    };
    const next = [localBackup, ...backups].slice(0, 100);
    setBackups(next);
    await saveIdbValue('backup_snapshots', next);
  };

  const handleDeleteBackup = async (id: string) => {
    if (!isAdminUser) {
      throw new Error('Exclusão de backups permitida somente para a Central DRIVER.');
    }
    const target = backups.find((b) => b.id === id);
    if (target && isBackupAuditLocked(target, callEngine.pendingTransfers)) {
      const msg =
        'Backup protegido: vinculado a repasse ativo (pendente, em disputa ou vencido).';
      setGlobalError(msg);
      throw new Error(msg);
    }
    if (verifiedDriverUser && !id.startsWith('local_')) {
      await deleteDoc(doc(db, 'backups', id));
    }
    const next = backups.filter((b) => b.id !== id);
    setBackups(next);
    await saveIdbValue('backup_snapshots', next);
  };

  const handleClearAllBackups = async (): Promise<{
    deletedCount: number;
    skippedLockedCount: number;
  }> => {
    if (!isAdminUser) {
      throw new Error('Limpeza de backups permitida somente para a Central DRIVER.');
    }
    if (verifiedDriverUser) {
      const res = await deleteUnlockedBackupsBatch(
        verifiedDriverUser.uid,
        callEngine.pendingTransfers
      );
      setBackups(res.keptBackups);
      return {
        deletedCount: res.deletedCount,
        skippedLockedCount: res.skippedLockedCount,
      };
    }
    const kept = backups.filter((b) =>
      isBackupAuditLocked(b, callEngine.pendingTransfers)
    );
    const deletedCount = Math.max(0, backups.length - kept.length);
    setBackups(kept);
    await saveIdbValue('backup_snapshots', kept);
    return {
      deletedCount,
      skippedLockedCount: kept.length,
    };
  };

  const handleImportBackup = async (data: ReturnType<typeof parseBackupJson>) => {
    if (!isAdminUser) {
      throw new Error('Restauração de backup permitida somente para a Central DRIVER.');
    }
    handleSavePresets(data.presets);
    handleSaveInstallments(data.installmentRates);
    handleSaveDriverPix(data.driverPixKey, data.driverPixCity);
    if (data.quickTemplates.length > 0) {
      handleSaveTemplates(data.quickTemplates);
    }
    setReceipts(data.receipts);
    setExpenses(data.expenses);
    setClients(data.clients);
    await Promise.all([
      saveIdbValue('local_receipts', data.receipts),
      saveIdbValue('local_expenses', data.expenses),
      saveIdbValue('local_clients', data.clients),
    ]);
    await handleRecordBackupSnapshot('import', {
      receiptsCount: data.receipts.length,
      clientsCount: data.clients.length,
      expensesCount: data.expenses.length,
      presetsCount: data.presets.length,
    }).catch(() => {});
  };

  const handleSyncToCloud = async () => {
    if (!verifiedDriverUser) return;
    for (const r of receipts.filter((x) => x.id?.startsWith('local_'))) {
      const { id: _id, ...rest } = r;
      await addDoc(collection(db, 'receipts'), {
        ...rest,
        ownerUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
      });
    }
    for (const c of clients.filter((x) => x.id?.startsWith('local_'))) {
      const { id: _id, ...rest } = c;
      await addDoc(collection(db, 'clients'), {
        ...rest,
        ownerUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    for (const e of expenses.filter((x) => x.id?.startsWith('local_'))) {
      const { id: _id, ...rest } = e;
      await addDoc(collection(db, 'expenses'), {
        ...rest,
        ownerUid: verifiedDriverUser.uid,
        createdAt: serverTimestamp(),
      });
    }
    await handleRecordBackupSnapshot('sync').catch(() => {});
  };

  const handleWipeCloudAndHistory = async (
    onProgress?: (msg: string) => void
  ) => {
    if (!isAdminUser) {
      throw new Error('Limpeza global permitida somente para a Central DRIVER.');
    }
    const activeTransfers = callEngine.pendingTransfers;
    const keptLocalReceipts = receipts.filter((r) =>
      isReceiptAuditLocked(r, activeTransfers)
    );
    const keptLocalBackups = backups.filter((b) =>
      isBackupAuditLocked(b, activeTransfers)
    );
    const keptLocalRides = scheduledRides.filter((r) =>
      isRideAuditLocked(r, activeTransfers)
    );

    const unlockedLocalCount =
      (receipts.length - keptLocalReceipts.length) +
      (backups.length - keptLocalBackups.length) +
      expenses.length +
      clients.length;
    const unlockedLocalRidesCount = scheduledRides.length - keptLocalRides.length;

    let result = {
      deletedRides: unlockedLocalRidesCount,
      deletedRecordings: 0,
      deletedDocs: unlockedLocalCount,
      skippedLockedRides: keptLocalRides.length,
      skippedLockedReceipts: keptLocalReceipts.length,
      skippedLockedBackups: keptLocalBackups.length,
    };

    if (verifiedDriverUser) {
      result = await deleteAllDriverCloudBackup(verifiedDriverUser.uid, onProgress);
    } else {
      onProgress?.('Limpando histórico local do dispositivo...');
      await clearLocalHistoryCaches(activeTransfers);
    }

    setReceipts((prev) => prev.filter((r) => isReceiptAuditLocked(r, activeTransfers)));
    setBackups((prev) => prev.filter((b) => isBackupAuditLocked(b, activeTransfers)));
    setExpenses([]);
    setClients([]);
    setScheduledRides((prev) =>
      prev.filter((r) => isRideAuditLocked(r, activeTransfers))
    );
    return result;
  };

  // Tela inicial de carregamento com novo escudo oficial Driver Mobilidade
  if (!authReady) {
    return (
      <div className="min-h-dvh w-full bg-black text-white flex flex-col items-center justify-center p-6 text-center select-none">
        <img
          src={BRAND_EMBLEM_URL}
          alt={`Escudo oficial ${BRAND_NAME}`}
          referrerPolicy="no-referrer"
          className="h-28 w-28 sm:h-32 sm:w-32 rounded-full object-cover border-2 border-[#D61F1F]/80 bg-black shadow-2xl"
        />
        <h1 className="mt-5 font-display text-2xl sm:text-3xl font-black tracking-tight text-white">
          {BRAND_NAME}
        </h1>
        <p className="mt-1.5 text-xs font-bold tracking-wide text-zinc-200">
          {isClientUrl ? 'Passageiro · Atendimento Ao Vivo' : 'Central de Atendimento Oficial'}
        </p>
        <div className="mt-6 h-1.5 w-36 overflow-hidden rounded-full bg-zinc-800">
          <div className="h-full w-1/2 rounded-full bg-[#D61F1F] animate-pulse" />
        </div>
      </div>
    );
  }

  // Renderização exclusiva do Modo Passageiro (?client=1)
  if (viewMode === 'client') {
    return (
      <ErrorBoundary fallbackTitle="Erro no modo passageiro">
        <div className="min-h-dvh w-full max-w-full overflow-x-clip bg-[#F6F6F6] dark:bg-black text-black dark:text-white">
          <OfflineIndicator />
          <ClientRequestView
            user={user}
            centralSettings={centralSettings}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onGoogleLogin={handleGoogleLogin}
            onOpenSupport={() => setSupportOpen(true)}
            onExitClientMode={isClientUrl ? undefined : () => setViewMode('driver')}
          />
          <SupportAIModal
            open={supportOpen}
            onClose={() => setSupportOpen(false)}
            settings={centralSettings}
            defaultRole="passenger"
            user={user}
            userName={user?.displayName || 'Passageiro'}
          />
        </div>
      </ErrorBoundary>
    );
  }

  const navItems: Array<{
    id: DriverTab;
    label: string;
    shortLabel?: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'estimar', label: 'Estimar', icon: Calculator },
    { id: 'livre', label: 'Corrida Avulso', shortLabel: 'Avulso', icon: Clock },
    { id: 'aovivo', label: 'Ao Vivo', icon: Radio },
    { id: 'recibos', label: 'Recibos', icon: Receipt },
    { id: 'clientes', label: 'Clientes', icon: Users },
    { id: 'backup', label: 'Backup', icon: HardDrive },
  ];

  const driverDisplayName = sanitizeBrandText(
    driverProfile?.name || user?.displayName || `Motorista ${BRAND_NAME}`
  );

  return (
    <ErrorBoundary fallbackTitle={`Erro no aplicativo ${BRAND_NAME}`}>
      <div className="min-h-dvh w-full max-w-full overflow-x-clip bg-[#F6F6F6] dark:bg-black text-black dark:text-white pb-[calc(6rem+env(safe-area-inset-bottom))] landscape:pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-8">
        <OfflineIndicator />

        {/* Cabeçalho Superior */}
        <header className="sticky top-0 z-30 w-full max-w-full border-b border-[#E5E7EB] dark:border-zinc-800 bg-white/95 dark:bg-black/95 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-7xl w-full min-w-0 items-center justify-between gap-1.5 sm:gap-2 px-safe sm:px-4">
            {/* Zona 1: Marca */}
            <button
              type="button"
              onClick={() => {
                setViewMode('driver');
                setActiveTab('estimar');
              }}
              className="flex items-center gap-1.5 sm:gap-2 text-left min-w-0 flex-1 lg:flex-initial overflow-hidden"
            >
              <img
                src={BRAND_EMBLEM_URL}
                alt={`Escudo oficial ${BRAND_NAME}`}
                referrerPolicy="no-referrer"
                className="h-9 w-9 sm:h-10 sm:w-10 rounded-full object-cover border border-[#D61F1F]/70 bg-black shrink-0 shadow-sm"
              />
              <span className="flex flex-col min-w-0 leading-none">
                <span className="font-display text-xs min-[370px]:text-sm sm:text-lg font-extrabold tracking-tight text-zinc-950 dark:text-white truncate">
                  {BRAND_SHORT_NAME}
                </span>
                <span className="hidden min-[380px]:block text-[9px] sm:text-[10px] font-bold text-zinc-700 dark:text-zinc-200 truncate">
                  Mobilidade
                </span>
              </span>
            </button>

            {/* Zona 2: Navegação Desktop (telas >= 1024px; celulares em retrato e paisagem usam barra inferior) */}
            {viewMode === 'driver' && (
              <nav className="hidden lg:flex items-center gap-4 text-sm font-semibold text-zinc-700 dark:text-zinc-200 shrink-0">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`py-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === item.id
                        ? 'text-zinc-950 dark:text-white font-extrabold border-b-2 border-zinc-950 dark:border-white'
                        : 'hover:text-zinc-950 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>
            )}

            {/* Zona 3: Ações superiores (Status Online, Instalar, Ícone no Mapa, IA, ADM, Passageiro, Tema) */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {viewMode === 'driver' && driverProfile?.status === 'aprovado' && (
                <button
                  type="button"
                  disabled={!!callEngine.activeRide}
                  onClick={() => void callEngine.handleToggleOnline()}
                  className={`inline-flex h-8 sm:h-auto sm:min-h-[38px] items-center gap-1 rounded-xl px-2 sm:px-2.5 text-[11px] sm:text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors disabled:opacity-60 ${
                    driverProfile.online
                      ? 'bg-emerald-600 text-white hover:bg-emerald-500 text-brand-crisp'
                      : 'border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-[#18181B]'
                  }`}
                  title={
                    driverProfile.online
                      ? 'Online: recebendo chamadas em todas as telas e em segundo plano'
                      : 'Offline: toque para ficar Online e receber chamadas'
                  }
                >
                  <Power className="h-3.5 w-3.5 shrink-0" />
                  <span>{driverProfile.online ? 'Online' : 'Offline'}</span>
                </button>
              )}

              <PWAInstallButton label="Instalar" compactMobile />

              {viewMode === 'driver' && (
                <button
                  type="button"
                  onClick={() => setIconCustomizerOpen(true)}
                  className="inline-flex h-8 w-8 sm:h-auto sm:w-auto sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] p-0 sm:px-2.5 text-xs font-semibold hover:bg-zinc-200 dark:hover:bg-[#18181B] shrink-0 whitespace-nowrap"
                  title="Personalizar ícone no mapa"
                  aria-label="Personalizar ícone no mapa"
                >
                  <NavIconSvg model={navIconPref.model} color={navIconPref.color} size={18} />
                  <span className="hidden md:inline">Ícone</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSupportOpen(true)}
                className="inline-flex h-8 w-8 sm:h-auto sm:w-auto sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] p-0 sm:px-2.5 text-xs font-semibold hover:bg-zinc-200 dark:hover:bg-[#18181B] shrink-0 whitespace-nowrap"
                title="Atendimento Virtual IA"
                aria-label="Atendimento Virtual IA"
              >
                <Bot className="h-4 w-4 text-emerald-500 shrink-0" />
                <span className="hidden md:inline">Atendimento IA</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setViewMode((m) => (m === 'adm' ? 'driver' : 'adm'))
                }
                className={`inline-flex h-8 sm:h-auto sm:min-h-[38px] items-center gap-1 rounded-xl px-1.5 sm:px-2.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  viewMode === 'adm'
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] hover:bg-zinc-200 dark:hover:bg-[#18181B]'
                }`}
              >
                <Shield className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
                <span>ADM</span>
              </button>

              <button
                type="button"
                onClick={() => setViewMode('client')}
                className="hidden xl:inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] px-2.5 text-xs font-semibold hover:bg-zinc-200 dark:hover:bg-[#18181B] whitespace-nowrap"
                title="Visualizar tela do Passageiro"
              >
                <Smartphone className="h-3.5 w-3.5 text-emerald-500" />
                Passageiro
              </button>

              <button
                type="button"
                onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] hover:bg-zinc-200 dark:hover:bg-[#18181B] shrink-0"
                aria-label={theme === 'dark' ? 'Ativar modo Dia' : 'Ativar modo Noite'}
                title={theme === 'dark' ? 'Modo Dia' : 'Modo Noite'}
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-zinc-900" />
                )}
              </button>

              {user && (
                <button
                  type="button"
                  onClick={() => void signOut(auth)}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#121214] text-zinc-700 dark:text-zinc-200 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                  aria-label="Sair da conta"
                  title="Sair"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Conteúdo Principal */}
        <main className="mx-auto w-full max-w-7xl min-w-0 px-safe sm:px-4 py-4 sm:py-5 space-y-4">
          {globalError && (
            <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 break-words">
              {globalError}
            </div>
          )}

          {viewMode === 'adm' ? (
            <AdmPanel
              user={verifiedDriverUser}
              isAdminUser={isAdminUser}
              centralSettings={centralSettings}
              onGoogleLogin={handleGoogleLogin}
              onCloseAdm={() => setViewMode('driver')}
            />
          ) : (
            <>
              {activeTab === 'estimar' && (
                <EstimarTab
                  presets={presets}
                  onSavePresets={handleSavePresets}
                  installmentRates={installmentRates}
                  onSaveInstallmentRates={handleSaveInstallments}
                  driverName={driverDisplayName}
                  driverPixKey={driverPixKey}
                  driverPixCity={driverPixCity}
                  onSaveDriverPix={handleSaveDriverPix}
                  centralSettings={centralSettings}
                  isAdminUser={isAdminUser}
                />
              )}

              {activeTab === 'livre' && (
                <LivreTab
                  presets={presets}
                  driverUid={verifiedDriverUser?.uid || null}
                  driverName={driverDisplayName}
                  centralFeePercent={centralSettings.feePercent}
                  scheduledRides={scheduledRides}
                  activeTransfers={callEngine.pendingTransfers}
                  navIconPref={navIconPref}
                  onOpenIconCustomizer={() => setIconCustomizerOpen(true)}
                  onCreateManualRide={handleCreateManualRide}
                  onSaveReceipt={handleSaveReceipt}
                  onUpdateScheduledRide={
                    isAdminUser ? handleUpdateScheduledRide : undefined
                  }
                  onDeleteScheduledRide={
                    isAdminUser ? handleDeleteScheduledRide : undefined
                  }
                  onClearAllScheduledRides={
                    isAdminUser ? handleClearAllScheduledRides : undefined
                  }
                />
              )}

              {activeTab === 'aovivo' && (
                <AoVivoTab
                  user={verifiedDriverUser}
                  onGoogleLogin={handleGoogleLogin}
                  driverProfile={driverProfile}
                  driverPrivate={driverPrivate}
                  centralSettings={centralSettings}
                  installmentRates={installmentRates}
                  driverPixKey={driverPixKey}
                  driverPixCity={driverPixCity}
                  isAdminUser={isAdminUser}
                  navIconPref={navIconPref}
                  callEngine={callEngine}
                  onOpenIconCustomizer={() => setIconCustomizerOpen(true)}
                  onOpenAdm={() => setViewMode('adm')}
                  onOpenSupport={() => setSupportOpen(true)}
                  onSaveReceipt={handleSaveReceipt}
                />
              )}

              {activeTab === 'recibos' && (
                <RecibosTab
                  receipts={receipts}
                  expenses={expenses}
                  clients={clients}
                  activeTransfers={callEngine.pendingTransfers}
                  driverName={driverDisplayName}
                  driverUid={verifiedDriverUser?.uid || null}
                  isAdminUser={isAdminUser}
                  onAddExpense={handleAddExpense}
                  onDeleteExpense={isAdminUser ? handleDeleteExpense : undefined}
                  onUpdateReceipt={isAdminUser ? handleUpdateReceipt : undefined}
                  onDeleteReceipt={isAdminUser ? handleDeleteReceipt : undefined}
                  onClearAllReceipts={
                    isAdminUser ? handleClearAllReceipts : undefined
                  }
                />
              )}

              {activeTab === 'clientes' && (
                <ClientesTab
                  clients={clients}
                  receipts={receipts}
                  driverUid={verifiedDriverUser?.uid || null}
                  driverName={driverDisplayName}
                  quickTemplates={quickTemplates}
                  onSaveTemplates={handleSaveTemplates}
                  onAddClient={handleAddClient}
                  isAdminUser={isAdminUser}
                  onUpdateClient={isAdminUser ? handleUpdateClient : undefined}
                  onDeleteClient={isAdminUser ? handleDeleteClient : undefined}
                  onClearAllClients={
                    isAdminUser ? handleClearAllClients : undefined
                  }
                />
              )}

              {activeTab === 'backup' && (
                <BackupTab
                  isSignedIn={!!verifiedDriverUser}
                  isAdminUser={isAdminUser}
                  presets={presets}
                  installmentRates={installmentRates}
                  driverPixKey={driverPixKey}
                  driverPixCity={driverPixCity}
                  receipts={receipts}
                  expenses={expenses}
                  clients={clients}
                  quickTemplates={quickTemplates}
                  backups={backups}
                  activeTransfers={callEngine.pendingTransfers}
                  onRecordBackupSnapshot={handleRecordBackupSnapshot}
                  onDeleteBackup={isAdminUser ? handleDeleteBackup : undefined}
                  onClearAllBackups={
                    isAdminUser ? handleClearAllBackups : undefined
                  }
                  onImportBackup={isAdminUser ? handleImportBackup : undefined}
                  onSyncToCloud={handleSyncToCloud}
                  onWipeCloudAndHistory={
                    isAdminUser ? handleWipeCloudAndHistory : undefined
                  }
                />
              )}
            </>
          )}
          {/* Rodapé oficial Central Driver */}
          <footer className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-800 bg-white dark:bg-[#121214] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={BRAND_EMBLEM_URL}
                alt={BRAND_NAME}
                referrerPolicy="no-referrer"
                className="h-6 w-6 rounded-full object-cover border border-[#D61F1F]/60 bg-black shrink-0"
              />
              <span className="font-bold text-zinc-900 dark:text-white truncate">
                {BRAND_NAME} · Atendimento Interno Oficial
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSupportOpen(true)}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500 text-brand-crisp whitespace-nowrap"
              >
                Atendimento IA & Suporte Central
              </button>
            </div>
          </footer>
        </main>

        {/* Navegação Inferior Fixa no Celular (Retrato e Paisagem até 1024px) */}
        {viewMode === 'driver' && (
          <nav className="fixed bottom-0 left-0 right-0 z-40 w-full max-w-full grid grid-cols-6 border-t border-[#E5E7EB] dark:border-zinc-800 bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md pb-safe px-safe lg:hidden">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex min-h-[52px] landscape:min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                    isActive
                      ? 'text-zinc-950 dark:text-white font-extrabold'
                      : 'text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  <Icon className="h-5 w-5 landscape:h-4 landscape:w-4 shrink-0" />
                  <span className="text-[10px] tracking-tight truncate max-w-full">
                    {item.shortLabel || item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Modal Global de Nova Corrida Chamando (aparece em Estimar, Corrida Avulso, Recibos, Clientes, Backup ou ao retornar do 2º plano) */}
        {callEngine.incomingRide && !callEngine.activeRide && (
          <IncomingCallOverlay
            incomingRide={callEngine.incomingRide}
            incomingRouteCoords={callEngine.incomingRouteCoords}
            driverCoords={callEngine.driverCoords}
            driverHeading={callEngine.driverHeading}
            navIconPref={navIconPref}
            callSecondsLeft={callEngine.callSecondsLeft}
            callCycleCount={callEngine.callCycleCount}
            busyRideId={callEngine.busyRideId}
            onAccept={callEngine.handleAcceptRide}
            onDecline={callEngine.handleDeclineRide}
          />
        )}

        <SupportAIModal
          open={supportOpen}
          onClose={() => setSupportOpen(false)}
          settings={centralSettings}
          defaultRole="driver"
          user={verifiedDriverUser}
          userName={driverDisplayName}
          userPhone={driverPrivate?.phone || ''}
        />

        <NavIconCustomizerModal
          open={iconCustomizerOpen}
          onClose={() => setIconCustomizerOpen(false)}
          value={navIconPref}
          onChange={handleChangeNavIconPref}
        />
      </div>
    </ErrorBoundary>
  );
}
