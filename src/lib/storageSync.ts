import type {
  ClientRecord,
  ExpenseRecord,
  FarePreset,
  InstallmentInterest,
  ReceiptRecord,
} from '../types';

export const DEFAULT_PRESETS: FarePreset[] = [
  { id: 'urbano', name: 'Padrão Urbano', baseFare: 5.5, perKm: 2.35, perMin: 0.35, minFare: 12 },
  { id: 'noturno', name: 'Tarifa Noturna', baseFare: 7.0, perKm: 2.85, perMin: 0.45, minFare: 15 },
  { id: 'executivo', name: 'Executivo / Viagem', baseFare: 9.0, perKm: 3.4, perMin: 0.5, minFare: 22 },
];

export const DEFAULT_INSTALLMENTS: InstallmentInterest[] = Array.from(
  { length: 12 },
  (_, idx) => ({
    installments: idx + 1,
    ratePercent: idx === 0 ? 0 : Number((idx * 1.9).toFixed(2)),
  })
);

const DB_NAME = 'driver_local_db';
const STORE_NAME = 'snapshots';

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openLocalDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB indisponível'));
  }
  if (cachedDbPromise) return cachedDbPromise;

  const openPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cachedDbPromise = null;
      reject(new Error('Timeout ao abrir IndexedDB'));
    }, 1500);

    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        window.clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        window.clearTimeout(timer);
        cachedDbPromise = null;
        reject(req.error);
      };
      req.onblocked = () => {
        window.clearTimeout(timer);
        cachedDbPromise = null;
        reject(new Error('IndexedDB bloqueado'));
      };
    } catch (err) {
      window.clearTimeout(timer);
      cachedDbPromise = null;
      reject(err);
    }
  });

  cachedDbPromise = openPromise;
  return openPromise;
}

export async function saveIdbValue<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.setItem(`driver_${key}`, JSON.stringify(value));
  }
}

export async function loadIdbValue<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await openLocalDb();
    const res = await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
    if (res !== undefined) return res;
  } catch {
    // Fallback localStorage
  }
  const raw = localStorage.getItem(`driver_${key}`);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface DriverBackupPayload {
  version: number;
  exportedAt: string;
  presets: FarePreset[];
  installmentRates: InstallmentInterest[];
  driverPixKey: string;
  driverPixCity: string;
  receipts: ReceiptRecord[];
  expenses: ExpenseRecord[];
  clients: ClientRecord[];
  quickTemplates: string[];
}

export async function exportFullBackup(data: {
  presets: FarePreset[];
  installmentRates: InstallmentInterest[];
  driverPixKey: string;
  driverPixCity: string;
  receipts: ReceiptRecord[];
  expenses: ExpenseRecord[];
  clients: ClientRecord[];
  quickTemplates: string[];
}): Promise<string> {
  const payload: DriverBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...data,
  };
  await saveIdbValue('last_backup', payload);
  return JSON.stringify(payload, null, 2);
}

export function parseBackupJson(raw: string): DriverBackupPayload {
  const parsed = JSON.parse(raw) as Partial<DriverBackupPayload>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.receipts)) {
    throw new Error('Arquivo de backup inválido ou incompatível com a Driver Mobilidade.');
  }
  return {
    version: parsed.version || 1,
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    presets: Array.isArray(parsed.presets) ? parsed.presets : DEFAULT_PRESETS,
    installmentRates: Array.isArray(parsed.installmentRates)
      ? parsed.installmentRates
      : DEFAULT_INSTALLMENTS,
    driverPixKey: parsed.driverPixKey || '',
    driverPixCity: parsed.driverPixCity || 'São Paulo',
    receipts: parsed.receipts || [],
    expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
    clients: Array.isArray(parsed.clients) ? parsed.clients : [],
    quickTemplates: Array.isArray(parsed.quickTemplates) ? parsed.quickTemplates : [],
  };
}
