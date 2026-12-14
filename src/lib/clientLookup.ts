import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import type { ClientProfile, ClientRecord } from '../types';

const CACHE_KEY = 'driver_client_profile_cache_v1';

export function normalizePhoneDigits(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    return digits.slice(2);
  }
  return digits;
}

export function getPhoneLast4(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  return digits.length >= 4 ? digits.slice(-4) : '';
}

export function getMaskedPhoneLast4(phone: string): string {
  const last4 = getPhoneLast4(phone);
  return last4 ? `••••${last4}` : '';
}

function readLocalCache(): Record<string, ClientProfile> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, ClientProfile>;
  } catch {
    return {};
  }
}

function writeLocalCache(profile: ClientProfile): void {
  if (typeof window === 'undefined' || !profile.id) return;
  try {
    const cache = readLocalCache();
    cache[profile.id] = profile;
    const keys = Object.keys(cache);
    if (keys.length > 80) {
      delete cache[keys[0]];
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

export async function lookupClientProfileByPhone(
  phone: string,
  ownerUid?: string
): Promise<ClientProfile | null> {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 8) return null;

  const cache = readLocalCache();
  if (cache[digits]) {
    // Atualiza em background se possível
    void getDoc(doc(db, 'clientProfiles', digits))
      .then((snap) => {
        if (snap.exists()) {
          writeLocalCache(snap.data() as ClientProfile);
        }
      })
      .catch(() => {});
    return cache[digits];
  }

  try {
    const profileSnap = await getDoc(doc(db, 'clientProfiles', digits));
    if (profileSnap.exists()) {
      const data = profileSnap.data() as ClientProfile;
      writeLocalCache(data);
      return data;
    }

    if (ownerUid) {
      const q = query(
        collection(db, 'clients'),
        where('ownerUid', '==', ownerUid),
        limit(50)
      );
      const snap = await getDocs(q);
      const found = snap.docs
        .map((d) => d.data() as ClientRecord)
        .find((c) => normalizePhoneDigits(c.phone) === digits);
      if (found) {
        const mapped: ClientProfile = {
          id: digits,
          name: found.name,
          phone: found.phone,
          photoUrl: found.photoUrl,
          rating: found.rating ?? 5.0,
          totalRides: found.totalRides || 0,
          registeredAtStr:
            found.registeredAtStr || new Date().toLocaleDateString('pt-BR'),
          pendingDebtCount: found.pendingDebtCount || 0,
          pendingDebtAmount: found.pendingDebtAmount || 0,
          pendingRideId: found.pendingRideId || null,
          creditorDriverUid: found.creditorDriverUid || null,
          creditorDriverName: found.creditorDriverName || null,
          creditorPixKey: found.creditorPixKey || null,
          blockedByDebt: Boolean(found.blockedByDebt),
        };
        writeLocalCache(mapped);
        return mapped;
      }
    }
  } catch {
    // fallback cache
  }
  return null;
}

export async function upsertClientProfile(params: {
  phone: string;
  name: string;
  photoUrl?: string | null;
  rating?: number;
  totalRides?: number;
  registeredAtStr?: string;
  pendingDebtCount?: number;
  pendingDebtAmount?: number;
  pendingRideId?: string | null;
  creditorDriverUid?: string | null;
  creditorDriverName?: string | null;
  creditorPixKey?: string | null;
  blockedByDebt?: boolean;
}): Promise<ClientProfile | null> {
  const digits = normalizePhoneDigits(params.phone);
  if (digits.length < 8) return null;

  const ref = doc(db, 'clientProfiles', digits);
  let existing: Partial<ClientProfile> = {};
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) existing = snap.data() as ClientProfile;
  } catch {
    // ignore
  }

  const nextDebtCount =
    params.pendingDebtCount !== undefined
      ? params.pendingDebtCount
      : (existing.pendingDebtCount ?? 0);

  const payload: ClientProfile = {
    id: digits,
    name: (params.name || existing.name || 'Passageiro').trim().slice(0, 120),
    phone: params.phone.trim().slice(0, 30),
    ...(params.photoUrl
      ? { photoUrl: params.photoUrl }
      : existing.photoUrl
      ? { photoUrl: existing.photoUrl }
      : {}),
    rating: params.rating ?? existing.rating ?? 5.0,
    totalRides: params.totalRides ?? existing.totalRides ?? 0,
    registeredAtStr:
      params.registeredAtStr ||
      existing.registeredAtStr ||
      new Date().toLocaleDateString('pt-BR'),
    pendingDebtCount: nextDebtCount,
    pendingDebtAmount:
      params.pendingDebtAmount !== undefined
        ? params.pendingDebtAmount
        : (existing.pendingDebtAmount ?? 0),
    pendingRideId:
      params.pendingRideId !== undefined
        ? params.pendingRideId
        : (existing.pendingRideId ?? null),
    creditorDriverUid:
      params.creditorDriverUid !== undefined
        ? params.creditorDriverUid
        : (existing.creditorDriverUid ?? null),
    creditorDriverName:
      params.creditorDriverName !== undefined
        ? params.creditorDriverName
        : (existing.creditorDriverName ?? null),
    creditorPixKey:
      params.creditorPixKey !== undefined
        ? params.creditorPixKey
        : (existing.creditorPixKey ?? null),
    blockedByDebt:
      params.blockedByDebt !== undefined
        ? params.blockedByDebt
        : nextDebtCount >= 2,
    updatedAt: serverTimestamp(),
  };

  await setDoc(ref, payload, { merge: true });
  writeLocalCache(payload);
  return payload;
}
