import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Download,
  HardDrive,
  Lock,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  getAutoCleanCloudEnabled,
  isBackupAuditLocked,
  setAutoCleanCloudEnabled,
} from '../lib/cloudCleanup';
import { exportFullBackup, parseBackupJson } from '../lib/storageSync';
import type {
  BackupRecord,
  ClientRecord,
  DriverTransferRecord,
  ExpenseRecord,
  FarePreset,
  InstallmentInterest,
  ReceiptRecord,
} from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface BackupTabProps {
  isSignedIn: boolean;
  isAdminUser?: boolean;
  presets: FarePreset[];
  installmentRates: InstallmentInterest[];
  driverPixKey: string;
  driverPixCity: string;
  receipts: ReceiptRecord[];
  expenses: ExpenseRecord[];
  clients: ClientRecord[];
  quickTemplates: string[];
  backups?: BackupRecord[];
  activeTransfers?: DriverTransferRecord[];
  onRecordBackupSnapshot?: (source: 'export' | 'import' | 'sync') => Promise<void>;
  onDeleteBackup?: (id: string) => Promise<void>;
  onClearAllBackups?: () => Promise<{
    deletedCount: number;
    skippedLockedCount: number;
  }>;
  onImportBackup?: (data: ReturnType<typeof parseBackupJson>) => Promise<void>;
  onSyncToCloud: () => Promise<void>;
  onWipeCloudAndHistory?: (
    onProgress?: (msg: string) => void
  ) => Promise<{
    deletedRides: number;
    deletedRecordings: number;
    deletedDocs: number;
    skippedLockedRides?: number;
    skippedLockedReceipts?: number;
    skippedLockedBackups?: number;
  }>;
}

export const BackupTab: React.FC<BackupTabProps> = ({
  isSignedIn,
  isAdminUser = false,
  presets,
  installmentRates,
  driverPixKey,
  driverPixCity,
  receipts,
  expenses,
  clients,
  quickTemplates,
  backups = [],
  activeTransfers = [],
  onRecordBackupSnapshot,
  onDeleteBackup,
  onClearAllBackups,
  onImportBackup,
  onSyncToCloud,
  onWipeCloudAndHistory,
}) => {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [autoCleanCloud, setAutoCleanCloud] = useState<boolean>(() =>
    getAutoCleanCloudEnabled()
  );
  const [confirmWipeOpen, setConfirmWipeOpen] = useState(false);
  const [wipeProgress, setWipeProgress] = useState('');
  const [deletingBackup, setDeletingBackup] = useState<BackupRecord | null>(null);
  const [confirmClearBackupsOpen, setConfirmClearBackupsOpen] = useState(false);
  const [backupActionBusy, setBackupActionBusy] = useState(false);

  const handleToggleAutoClean = () => {
    const next = !autoCleanCloud;
    setAutoCleanCloud(next);
    setAutoCleanCloudEnabled(next);
    setFeedback(
      next
        ? 'Limpeza automática ativada: corridas concluídas sem pendência de repasse serão limpas automaticamente.'
        : 'Limpeza automática desativada: seu histórico permanecerá salvo até você excluí-lo manualmente.'
    );
  };

  const handleExport = async () => {
    setBusy(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const jsonStr = await exportFullBackup({
        presets,
        installmentRates,
        driverPixKey,
        driverPixCity,
        receipts,
        expenses,
        clients,
        quickTemplates,
      });
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-driver-mobilidade-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      await onRecordBackupSnapshot?.('export').catch(() => {});
      setFeedback('Backup completo exportado em JSON e salvo localmente!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setFeedback('');
    setErrorMsg('');
    try {
      if (!isAdminUser || !onImportBackup) {
        throw new Error('Restauração de backup permitida somente para a Central DRIVER.');
      }
      const text = await file.text();
      const parsed = parseBackupJson(text);
      await onImportBackup(parsed);
      setFeedback(
        `Backup restaurado: ${parsed.receipts.length} recibos, ${parsed.clients.length} clientes e ${parsed.expenses.length} despesas.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Arquivo de backup inválido.'
      );
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleSync = async () => {
    setBusy(true);
    setFeedback('');
    setErrorMsg('');
    try {
      await onSyncToCloud();
      setFeedback('Sincronização com o Firebase concluída com sucesso!');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao sincronizar com a nuvem.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmWipeAll = async () => {
    setBusy(true);
    setFeedback('');
    setErrorMsg('');
    setWipeProgress('Iniciando limpeza automática...');
    try {
      if (!isAdminUser || !onWipeCloudAndHistory) {
        throw new Error('Limpeza global permitida somente para a Central DRIVER.');
      }
      const res = await onWipeCloudAndHistory((msg) => setWipeProgress(msg));
      setConfirmWipeOpen(false);
      const totalSkipped =
        (res.skippedLockedRides || 0) +
        (res.skippedLockedReceipts || 0) +
        (res.skippedLockedBackups || 0);
      setFeedback(
        totalSkipped > 0
          ? `Exclusão concluída: ${res.deletedRides} corrida(s) e ${res.deletedDocs} registro(s) removidos. ${totalSkipped} item(ns) retido(s) por pendência de repasse.`
          : `Exclusão concluída: ${res.deletedRides} corrida(s) e ${res.deletedDocs} registro(s) sem trava de repasse foram removidos da nuvem e do aparelho.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a exclusão completa da nuvem.'
      );
    } finally {
      setBusy(false);
      setWipeProgress('');
    }
  };

  const handleConfirmDeleteSingleBackup = async () => {
    if (!deletingBackup || !onDeleteBackup) return;
    if (isBackupAuditLocked(deletingBackup, activeTransfers)) {
      setDeletingBackup(null);
      setErrorMsg(
        'Exclusão bloqueada: este backup está vinculado a um repasse pendente, em disputa ou vencido.'
      );
      return;
    }
    setBackupActionBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await onDeleteBackup(deletingBackup.id);
      setFeedback(`Backup "${deletingBackup.label}" excluído.`);
      setDeletingBackup(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao excluir registro de backup.'
      );
    } finally {
      setBackupActionBusy(false);
    }
  };

  const handleConfirmClearBackups = async () => {
    if (!onClearAllBackups) return;
    setBackupActionBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const res = await onClearAllBackups();
      setConfirmClearBackupsOpen(false);
      setFeedback(
        res.skippedLockedCount > 0
          ? `${res.deletedCount} backup(s) removido(s). ${res.skippedLockedCount} backup(s) retido(s) por pendência de repasse.`
          : `${res.deletedCount} backup(s) removido(s) com sucesso.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao limpar a lista de backups.'
      );
    } finally {
      setBackupActionBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl min-w-0 space-y-5">
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-zinc-950 dark:text-white">
              Backup Local e Sincronização em Nuvem
            </h2>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-200 break-words">
              Exporte seus recibos, clientes, despesas, tabelas e configurações para arquivo JSON ou sincronize com sua conta Firebase.
            </p>
          </div>
          <HardDrive className="h-6 w-6 text-zinc-950 dark:text-white shrink-0" />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 w-full min-w-0">
          <div className="min-w-0 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
            <div className="text-[11px] text-zinc-600 dark:text-zinc-200 truncate">Recibos</div>
            <div className="mt-0.5 text-xl font-bold text-zinc-950 dark:text-white tabular-nums">{receipts.length}</div>
          </div>
          <div className="min-w-0 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
            <div className="text-[11px] text-zinc-600 dark:text-zinc-200 truncate">Clientes</div>
            <div className="mt-0.5 text-xl font-bold text-zinc-950 dark:text-white tabular-nums">{clients.length}</div>
          </div>
          <div className="min-w-0 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
            <div className="text-[11px] text-zinc-600 dark:text-zinc-200 truncate">Despesas</div>
            <div className="mt-0.5 text-xl font-bold text-zinc-950 dark:text-white tabular-nums">{expenses.length}</div>
          </div>
          <div className="min-w-0 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
            <div className="text-[11px] text-zinc-600 dark:text-zinc-200 truncate">Tabelas</div>
            <div className="mt-0.5 text-xl font-bold text-zinc-950 dark:text-white tabular-nums">{presets.length}</div>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 ${
            isAdminUser && onImportBackup ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
          } gap-3 pt-2 w-full min-w-0`}
        >
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExport()}
            className="inline-flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span className="truncate">Exportar Backup JSON</span>
          </button>

          {isAdminUser && onImportBackup && (
            <label className="inline-flex min-h-[48px] w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-4 text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-[#18181B]">
              <Upload className="h-4 w-4 shrink-0" />
              <span className="truncate">Importar Backup</span>
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => void handleFileChange(e)}
              />
            </label>
          )}

          <button
            type="button"
            disabled={busy || !isSignedIn}
            onClick={() => void handleSync()}
            className="inline-flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white text-brand-crisp hover:bg-emerald-500 disabled:opacity-50"
          >
            {busy ? (
              <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <Cloud className="h-4 w-4 shrink-0" />
            )}
            <span className="truncate">
              {isSignedIn ? 'Sincronizar Nuvem' : 'Entre para Sincronizar'}
            </span>
          </button>
        </div>

        {feedback && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-700 dark:text-emerald-200 break-words">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-200 break-words">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Lista de Backups Salvos (exclusão individual ou limpeza total em lote) */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
              Backups Salvos (Local e Nuvem) ({backups.length})
            </h3>
            <p className="text-[11px] text-zinc-600 dark:text-zinc-200">
              Histórico de snapshots exportados, restaurados ou sincronizados.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onRecordBackupSnapshot && (
              <button
                type="button"
                disabled={busy || backupActionBusy}
                onClick={async () => {
                  setBackupActionBusy(true);
                  try {
                    await onRecordBackupSnapshot('sync');
                    setFeedback('Snapshot de backup registrado com sucesso!');
                  } finally {
                    setBackupActionBusy(false);
                  }
                }}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-3 text-xs font-semibold text-zinc-900 dark:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                <Cloud className="h-3.5 w-3.5 text-emerald-600" />
                Salvar Agora
              </button>
            )}
            {isAdminUser && backups.length > 0 && onClearAllBackups && (
              <button
                type="button"
                disabled={busy || backupActionBusy}
                onClick={() => setConfirmClearBackupsOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-red-300 dark:border-red-800 px-3 text-xs font-bold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpar tudo
              </button>
            )}
          </div>
        </div>

        {backups.length === 0 ? (
          <p className="py-4 text-xs text-zinc-600 dark:text-zinc-200">
            Nenhum registro de backup salvo ainda. Exporte um JSON, sincronize ou clique em &ldquo;Salvar Agora&rdquo;.
          </p>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {backups.map((b) => {
              const locked = isBackupAuditLocked(b, activeTransfers);
              const dateLabel = b.exportedAt
                ? new Date(b.exportedAt).toLocaleString('pt-BR')
                : '';
              const sourceLabel =
                b.source === 'export'
                  ? 'Exportação JSON'
                  : b.source === 'import'
                  ? 'Restauração'
                  : 'Nuvem';
              return (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 py-3 text-xs min-w-0"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-zinc-950 dark:text-white">
                      <span className="truncate">{b.label}</span>
                      <span className="rounded-md bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700 dark:text-zinc-200">
                        {sourceLabel}
                      </span>
                      {locked && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          <Lock className="h-3 w-3" />
                          Repasse ativo
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-300 tabular-nums">
                      {dateLabel} · {b.receiptsCount} recibos · {b.clientsCount} clientes · {b.expensesCount} despesas
                    </div>
                  </div>
                  {isAdminUser && onDeleteBackup && (
                    <button
                      type="button"
                      disabled={locked || backupActionBusy}
                      onClick={() => {
                        if (locked) {
                          setErrorMsg(
                            'Exclusão bloqueada: este backup está vinculado a um repasse pendente, em disputa ou vencido.'
                          );
                          return;
                        }
                        setDeletingBackup(b);
                      }}
                      title={
                        locked
                          ? 'Bloqueado por repasse ativo'
                          : 'Excluir registro de backup'
                      }
                      aria-label="Excluir registro de backup"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-300 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 disabled:opacity-50"
                    >
                      {locked ? (
                        <Lock className="h-4 w-4 text-amber-500" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Exclusão automática e limpeza total de histórico + gravações de vídeo na nuvem (somente Central DRIVER) */}
      {isAdminUser && onWipeCloudAndHistory && (
        <div className="w-full min-w-0 rounded-2xl border border-red-200 dark:border-red-800 bg-white dark:bg-[#121214] p-4 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300">
              <Trash2 className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Limpar Histórico de Corridas e Backup na Nuvem
              </h3>
              <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-200 break-words">
                Apague o histórico de corridas, recibos, despesas, clientes e chats na nuvem (itens vinculados a repasses pendentes permanecem travados até a confirmação).
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-zinc-900 dark:text-white">
                Exclusão automática após cada corrida
              </div>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-200">
                Ao concluir ou cancelar uma corrida sem repasse pendente, os dados temporários na nuvem são limpos automaticamente.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoCleanCloud}
              onClick={handleToggleAutoClean}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                autoCleanCloud ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                  autoCleanCloud ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmWipeOpen(true)}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
            Excluir Histórico e Todo Backup na Nuvem Agora
          </button>
        </div>
      )}

      {/* Cartão dedicado para instalar o PWA no celular */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-300">
            <Smartphone className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
              Instalar Driver Mobilidade no Celular (PWA)
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
              Baixe o ícone na tela inicial do Android ou iPhone para abrir em tela cheia e usar offline.
            </p>
          </div>
        </div>
        <PWAInstallButton label="Instalar no Celular" />
      </div>

      {isAdminUser && confirmWipeOpen && onWipeCloudAndHistory && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/75 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
          onClick={() => !busy && setConfirmWipeOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-6 w-6 shrink-0" />
                <h3 className="text-base font-extrabold">
                  Limpar Histórico da Nuvem?
                </h3>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmWipeOpen(false)}
                className="p-1 text-zinc-600 dark:text-zinc-200 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Esta ação apaga todo o histórico de corridas concluídas, recibos desbloqueados, despesas, clientes e chats salvos neste aparelho e no Firebase. Registros vinculados a repasses em aberto ficam protegidos pela trava de auditoria. Suas tabelas de tarifa serão mantidas.
            </p>

            {wipeProgress && (
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-300">
                {wipeProgress}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmWipeOpen(false)}
                className="min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-950 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmWipeAll()}
                className="min-h-[44px] rounded-xl bg-red-600 text-xs font-extrabold text-white text-brand-crisp hover:bg-red-500 disabled:opacity-50"
              >
                {busy ? 'Excluindo...' : 'Confirmar Exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdminUser && deletingBackup && onDeleteBackup && (
        <div
          className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !backupActionBusy && setDeletingBackup(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-sm font-extrabold">Excluir Backup?</h3>
              </div>
              <button
                type="button"
                disabled={backupActionBusy}
                onClick={() => setDeletingBackup(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Deseja apagar o registro de backup <strong>{deletingBackup.label}</strong>?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={backupActionBusy}
                onClick={() => setDeletingBackup(null)}
                className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={backupActionBusy}
                onClick={() => void handleConfirmDeleteSingleBackup()}
                className="min-h-[42px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {backupActionBusy ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdminUser && confirmClearBackupsOpen && onClearAllBackups && (
        <div
          className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !backupActionBusy && setConfirmClearBackupsOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-sm font-extrabold">Limpar Todos os Backups?</h3>
              </div>
              <button
                type="button"
                disabled={backupActionBusy}
                onClick={() => setConfirmClearBackupsOpen(false)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Esta ação exclui todos os registros de backup salvos na nuvem e neste dispositivo. Backups vinculados a repasses pendentes, em disputa ou vencidos ficam retidos para auditoria.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={backupActionBusy}
                onClick={() => setConfirmClearBackupsOpen(false)}
                className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={backupActionBusy}
                onClick={() => void handleConfirmClearBackups()}
                className="min-h-[42px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {backupActionBusy ? 'Limpando...' : 'Limpar tudo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
