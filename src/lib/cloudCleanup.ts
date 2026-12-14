import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { deleteObject, ref } from 'firebase/storage';
import { db, storage } from './firebase';
import { loadIdbValue, saveIdbValue } from './storageSync';
import type {
  BackupRecord,
  DriverTransferRecord,
  ReceiptRecord,
  Ride,
  RideRecording,
} from '../types';

export const AUTO_CLEAN_CLOUD_KEY = 'driver_auto_clean_cloud';
const FIRESTORE_BATCH_LIMIT = 500;

export function getAutoCleanCloudEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_CLEAN_CLOUD_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAutoCleanCloudEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_CLEAN_CLOUD_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function isTransferCompletedStatus(status?: string | null): boolean {
  return status === 'concluido' || status === 'completed';
}

export function isTransferActiveRecord(
  transfer?: Partial<DriverTransferRecord> | null
): boolean {
  if (!transfer) return false;
  return !isTransferCompletedStatus(transfer.status);
}

export function isRideAuditLocked(
  ride: Partial<Ride>,
  transfers: DriverTransferRecord[] = []
): boolean {
  if (ride.transferLocked) return true;
  if (ride.transferStatus && !isTransferCompletedStatus(ride.transferStatus)) {
    return true;
  }
  if (!ride.id) return false;
  return transfers.some(
    (t) =>
      isTransferActiveRecord(t) &&
      (t.originalRideId === ride.id || t.settlementRideId === ride.id)
  );
}

export function isReceiptAuditLocked(
  receipt: Partial<ReceiptRecord>,
  transfers: DriverTransferRecord[] = []
): boolean {
  if (receipt.transferLocked) return true;
  if (receipt.transferStatus && !isTransferCompletedStatus(receipt.transferStatus)) {
    return true;
  }
  return transfers.some(
    (t) =>
      isTransferActiveRecord(t) &&
      ((receipt.transferId && t.id === receipt.transferId) ||
        (receipt.rideId &&
          (t.originalRideId === receipt.rideId || t.settlementRideId === receipt.rideId)))
  );
}

export function isBackupAuditLocked(
  backup: Partial<BackupRecord>,
  transfers: DriverTransferRecord[] = []
): boolean {
  if (backup.transferLocked) return true;
  if (backup.transferStatus && !isTransferCompletedStatus(backup.transferStatus)) {
    return true;
  }
  if (backup.transferId) {
    const matched = transfers.find((t) => t.id === backup.transferId);
    if (matched && isTransferActiveRecord(matched)) return true;
  }
  return false;
}

/**
 * Executa exclusões atômicas no Firestore dividindo em lotes de até 500 documentos.
 */
export async function commitBatchDeletes(
  refs: DocumentReference[]
): Promise<number> {
  if (refs.length === 0) return 0;
  let deleted = 0;
  for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = refs.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    chunk.forEach((docRef) => batch.delete(docRef));
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

async function fetchDriverActiveTransfers(
  driverUid: string
): Promise<DriverTransferRecord[]> {
  const [colSnap, credSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'driverTransfers'),
        where('collectorDriverUid', '==', driverUid),
        limit(100)
      )
    ),
    getDocs(
      query(
        collection(db, 'driverTransfers'),
        where('creditorDriverUid', '==', driverUid),
        limit(100)
      )
    ),
  ]);
  const map = new Map<string, DriverTransferRecord>();
  [...colSnap.docs, ...credSnap.docs].forEach((d) => {
    map.set(d.id, { ...(d.data() as DriverTransferRecord), id: d.id });
  });
  return Array.from(map.values()).filter(isTransferActiveRecord);
}

async function safeDeleteStoragePath(path?: string | null): Promise<void> {
  if (!path) return;
  try {
    await deleteObject(ref(storage, path));
  } catch {
    // Arquivo já excluído ou inexistente
  }
}

/**
 * Exclui subcoleções (gravações de vídeo + arquivos no Storage e mensagens do chat),
 * foto da solicitação no Storage e por último o documento da corrida (respeitando as
 * Firestore Rules que consultam getRide(rideId) antes de excluir subcoleções).
 */
export async function deleteRideWithCloudMedia(
  rideId: string,
  rideData?: Partial<Ride>
): Promise<{ deletedRecordings: number; deletedMessages: number }> {
  let deletedRecordings = 0;
  let deletedMessages = 0;

  // 1. Gravações de vídeo/áudio (Storage + subcoleção recordings)
  while (true) {
    const recSnap = await getDocs(
      query(collection(db, 'rides', rideId, 'recordings'), limit(200))
    );
    if (recSnap.empty) break;

    for (const d of recSnap.docs) {
      const rec = d.data() as RideRecording;
      await safeDeleteStoragePath(rec.storagePath);
    }
    deletedRecordings += await commitBatchDeletes(recSnap.docs.map((d) => d.ref));
  }

  // 2. Mensagens do chat (subcoleção messages em lote via writeBatch)
  while (true) {
    const msgSnap = await getDocs(
      query(collection(db, 'rides', rideId, 'messages'), limit(500))
    );
    if (msgSnap.empty) break;

    deletedMessages += await commitBatchDeletes(msgSnap.docs.map((d) => d.ref));
  }

  // 3. Foto ao vivo tirada na solicitação (Storage)
  if (rideData?.passengerUid) {
    await safeDeleteStoragePath(`ride_selfies/${rideData.passengerUid}/${rideId}.jpg`);
  }

  // 4. Documento principal da corrida (por último, após subcoleções)
  await deleteDoc(doc(db, 'rides', rideId));

  return { deletedRecordings, deletedMessages };
}

export async function clearLocalHistoryCaches(
  transfers: DriverTransferRecord[] = []
): Promise<void> {
  const [localReceipts, localBackups, localScheduled] = await Promise.all([
    loadIdbValue<ReceiptRecord[]>('local_receipts', []),
    loadIdbValue<BackupRecord[]>('backup_snapshots', []),
    loadIdbValue<Ride[]>('local_scheduled', []),
  ]);

  const keptReceipts = localReceipts.filter((r) => isReceiptAuditLocked(r, transfers));
  const keptBackups = localBackups.filter((b) => isBackupAuditLocked(b, transfers));
  const keptScheduled = localScheduled.filter((r) => isRideAuditLocked(r, transfers));

  await Promise.all([
    saveIdbValue('local_receipts', keptReceipts),
    saveIdbValue('backup_snapshots', keptBackups),
    saveIdbValue('local_expenses', []),
    saveIdbValue('local_clients', []),
    saveIdbValue('local_scheduled', keptScheduled),
    saveIdbValue('last_backup', null),
  ]);
  try {
    if (keptReceipts.length === 0) {
      localStorage.removeItem('driver_local_receipts');
    } else {
      localStorage.setItem('driver_local_receipts', JSON.stringify(keptReceipts));
    }
    if (keptBackups.length === 0) {
      localStorage.removeItem('driver_backup_snapshots');
    } else {
      localStorage.setItem('driver_backup_snapshots', JSON.stringify(keptBackups));
    }
    localStorage.removeItem('driver_local_expenses');
    localStorage.removeItem('driver_local_clients');
    if (keptScheduled.length === 0) {
      localStorage.removeItem('driver_local_scheduled');
    } else {
      localStorage.setItem('driver_local_scheduled', JSON.stringify(keptScheduled));
    }
    localStorage.removeItem('driver_last_backup');
  } catch {
    // ignore
  }
}

export async function deleteUnlockedReceiptsBatch(
  driverUid: string,
  transfers?: DriverTransferRecord[]
): Promise<{
  deletedCount: number;
  skippedLockedCount: number;
  keptReceipts: ReceiptRecord[];
}> {
  const activeTransfers = transfers ?? (await fetchDriverActiveTransfers(driverUid));
  const eligibleRefs: DocumentReference[] = [];
  const keptReceipts: ReceiptRecord[] = [];

  const snap = await getDocs(
    query(collection(db, 'receipts'), where('ownerUid', '==', driverUid), limit(2000))
  );
  snap.docs.forEach((d) => {
    const data = { ...(d.data() as ReceiptRecord), id: d.id };
    if (isReceiptAuditLocked(data, activeTransfers)) {
      keptReceipts.push(data);
    } else {
      eligibleRefs.push(d.ref);
    }
  });

  const deletedCount = await commitBatchDeletes(eligibleRefs);
  await saveIdbValue('local_receipts', keptReceipts);

  return {
    deletedCount,
    skippedLockedCount: keptReceipts.length,
    keptReceipts,
  };
}

export async function deleteUnlockedBackupsBatch(
  driverUid: string,
  transfers?: DriverTransferRecord[]
): Promise<{
  deletedCount: number;
  skippedLockedCount: number;
  keptBackups: BackupRecord[];
}> {
  const activeTransfers = transfers ?? (await fetchDriverActiveTransfers(driverUid));
  const eligibleRefs: DocumentReference[] = [];
  const keptBackups: BackupRecord[] = [];

  const snap = await getDocs(
    query(collection(db, 'backups'), where('ownerUid', '==', driverUid), limit(1000))
  );
  snap.docs.forEach((d) => {
    const data = { ...(d.data() as BackupRecord), id: d.id };
    if (isBackupAuditLocked(data, activeTransfers)) {
      keptBackups.push(data);
    } else {
      eligibleRefs.push(d.ref);
    }
  });

  const deletedCount = await commitBatchDeletes(eligibleRefs);
  await saveIdbValue('backup_snapshots', keptBackups);

  return {
    deletedCount,
    skippedLockedCount: keptBackups.length,
    keptBackups,
  };
}

export async function deleteAllDriverCloudBackup(
  driverUid: string,
  onProgress?: (message: string) => void
): Promise<{
  deletedRides: number;
  deletedRecordings: number;
  deletedDocs: number;
  skippedLockedRides: number;
  skippedLockedReceipts: number;
  skippedLockedBackups: number;
}> {
  let deletedRides = 0;
  let deletedRecordings = 0;
  let deletedDocs = 0;
  let skippedLockedRides = 0;

  onProgress?.('Verificando travas de auditoria de repasses ativos...');
  const activeTransfers = await fetchDriverActiveTransfers(driverUid);

  onProgress?.('Removendo corridas concluídas sem repasse ativo...');

  // Corridas em que o usuário foi o motorista (pula corridas com trava de repasse)
  const driverSnap = await getDocs(
    query(collection(db, 'rides'), where('driverUid', '==', driverUid), limit(250))
  );
  const processedRideIds = new Set<string>();
  for (const d of driverSnap.docs) {
    processedRideIds.add(d.id);
    const data = { ...(d.data() as Ride), id: d.id };
    if (isRideAuditLocked(data, activeTransfers)) {
      skippedLockedRides += 1;
      continue;
    }
    const res = await deleteRideWithCloudMedia(d.id, data);
    deletedRides += 1;
    deletedRecordings += res.deletedRecordings;
  }

  // Corridas de simulação/teste criadas pelo próprio usuário ainda sem motorista atribuído
  const passSnap = await getDocs(
    query(collection(db, 'rides'), where('passengerUid', '==', driverUid), limit(100))
  );
  for (const d of passSnap.docs) {
    if (processedRideIds.has(d.id)) continue;
    const data = { ...(d.data() as Ride), id: d.id };
    if (!data.driverUid || data.driverUid === driverUid) {
      if (isRideAuditLocked(data, activeTransfers)) {
        skippedLockedRides += 1;
        continue;
      }
      const res = await deleteRideWithCloudMedia(d.id, data);
      deletedRides += 1;
      deletedRecordings += res.deletedRecordings;
    }
  }

  onProgress?.('Removendo recibos, backups, despesas e clientes em lote...');

  const receiptsRes = await deleteUnlockedReceiptsBatch(driverUid, activeTransfers);
  deletedDocs += receiptsRes.deletedCount;

  const backupsRes = await deleteUnlockedBackupsBatch(driverUid, activeTransfers);
  deletedDocs += backupsRes.deletedCount;

  for (const colName of ['expenses', 'clients'] as const) {
    const snap = await getDocs(
      query(collection(db, colName), where('ownerUid', '==', driverUid), limit(1000))
    );
    deletedDocs += await commitBatchDeletes(snap.docs.map((d) => d.ref));
  }

  onProgress?.('Limpando cache local do dispositivo...');
  await clearLocalHistoryCaches(activeTransfers);

  return {
    deletedRides,
    deletedRecordings,
    deletedDocs,
    skippedLockedRides,
    skippedLockedReceipts: receiptsRes.skippedLockedCount,
    skippedLockedBackups: backupsRes.skippedLockedCount,
  };
}

export async function deleteAllFleetCloudBackup(
  onProgress?: (message: string) => void
): Promise<{
  deletedRides: number;
  deletedRecordings: number;
  deletedDocs: number;
  skippedLockedRides: number;
  skippedLockedReceipts: number;
  skippedLockedBackups: number;
}> {
  let deletedRides = 0;
  let deletedRecordings = 0;
  let deletedDocs = 0;
  let skippedLockedRides = 0;
  let skippedLockedReceipts = 0;
  let skippedLockedBackups = 0;

  onProgress?.('Consultando repasses ativos da frota...');
  const transferSnap = await getDocs(query(collection(db, 'driverTransfers'), limit(500)));
  const activeTransfers = transferSnap.docs
    .map((d) => ({ ...(d.data() as DriverTransferRecord), id: d.id }))
    .filter(isTransferActiveRecord);

  onProgress?.('Excluindo corridas concluídas sem trava de repasse...');
  const rideSnap = await getDocs(query(collection(db, 'rides'), limit(300)));
  for (const d of rideSnap.docs) {
    const data = { ...(d.data() as Ride), id: d.id };
    if (isRideAuditLocked(data, activeTransfers)) {
      skippedLockedRides += 1;
      continue;
    }
    const res = await deleteRideWithCloudMedia(d.id, data);
    deletedRides += 1;
    deletedRecordings += res.deletedRecordings;
  }

  onProgress?.('Excluindo recibos, backups, despesas e clientes em lote...');
  const receiptsSnap = await getDocs(query(collection(db, 'receipts'), limit(1000)));
  const receiptRefs: DocumentReference[] = [];
  receiptsSnap.docs.forEach((d) => {
    const data = { ...(d.data() as ReceiptRecord), id: d.id };
    if (isReceiptAuditLocked(data, activeTransfers)) {
      skippedLockedReceipts += 1;
    } else {
      receiptRefs.push(d.ref);
    }
  });
  deletedDocs += await commitBatchDeletes(receiptRefs);

  const backupsSnap = await getDocs(query(collection(db, 'backups'), limit(1000)));
  const backupRefs: DocumentReference[] = [];
  backupsSnap.docs.forEach((d) => {
    const data = { ...(d.data() as BackupRecord), id: d.id };
    if (isBackupAuditLocked(data, activeTransfers)) {
      skippedLockedBackups += 1;
    } else {
      backupRefs.push(d.ref);
    }
  });
  deletedDocs += await commitBatchDeletes(backupRefs);

  for (const colName of ['expenses', 'clients', 'settlements'] as const) {
    const snap = await getDocs(query(collection(db, colName), limit(1000)));
    const refs = snap.docs
      .filter((d) => {
        if (colName === 'settlements') {
          const st = d.data() as { status?: string };
          return st.status === 'pago';
        }
        return true;
      })
      .map((d) => d.ref);
    deletedDocs += await commitBatchDeletes(refs);
  }

  await clearLocalHistoryCaches(activeTransfers);

  return {
    deletedRides,
    deletedRecordings,
    deletedDocs,
    skippedLockedRides,
    skippedLockedReceipts,
    skippedLockedBackups,
  };
}
