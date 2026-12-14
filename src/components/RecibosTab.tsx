import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Car,
  Download,
  Edit3,
  FileText,
  Filter,
  Lock,
  Mail,
  MessageCircle,
  Plus,
  Printer,
  Share2,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import {
  BRAND_EMBLEM_URL,
  BRAND_NAME,
} from '../lib/brand';
import { isReceiptAuditLocked } from '../lib/cloudCleanup';
import { formatCurrency, parseBrDecimal } from '../lib/geo';
import {
  buildReceiptMailtoUrl,
  buildReceiptWhatsAppUrl,
  downloadReceiptPdf,
  getReceiptDetails,
  preloadReceiptEmblemJpeg,
  shareReceiptPdfViaWebShare,
  supportsPdfFileShare,
} from '../lib/receiptPdf';
import type {
  ClientRecord,
  DriverTransferRecord,
  ExpenseRecord,
  PaymentMethod,
  ReceiptRecord,
} from '../types';

interface RecibosTabProps {
  receipts: ReceiptRecord[];
  expenses: ExpenseRecord[];
  clients: ClientRecord[];
  activeTransfers?: DriverTransferRecord[];
  driverName: string;
  driverUid: string | null;
  isAdminUser?: boolean;
  onAddExpense: (expense: Omit<ExpenseRecord, 'id' | 'createdAt'>) => Promise<void>;
  onDeleteExpense?: (id: string) => Promise<void>;
  onUpdateReceipt?: (id: string, patch: Partial<ReceiptRecord>) => Promise<void>;
  onDeleteReceipt?: (id: string) => Promise<void>;
  onClearAllReceipts?: () => Promise<
    { deletedCount: number; skippedLockedCount: number } | void
  >;
}

export const RecibosTab: React.FC<RecibosTabProps> = ({
  receipts,
  expenses,
  clients,
  activeTransfers = [],
  driverName,
  driverUid,
  isAdminUser = false,
  onAddExpense,
  onDeleteExpense,
  onUpdateReceipt,
  onDeleteReceipt,
  onClearAllReceipts,
}) => {
  const [subView, setSubView] = useState<'recibos' | 'financeiro' | 'fidelidade'>(
    'recibos'
  );
  const [paymentFilter, setPaymentFilter] = useState<'todos' | PaymentMethod>('todos');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [whatsAppRecipient, setWhatsAppRecipient] = useState('');
  const [emailRecipient, setEmailRecipient] = useState('');
  const [receiptActionFeedback, setReceiptActionFeedback] = useState('');

  // Edição e exclusão (individual e em lote) de recibos e despesas
  const [editingReceipt, setEditingReceipt] = useState<ReceiptRecord | null>(null);
  const [editClientName, setEditClientName] = useState('');
  const [editClientPhone, setEditClientPhone] = useState('');
  const [editOrigin, setEditOrigin] = useState('');
  const [editDest, setEditDest] = useState('');
  const [editFareInput, setEditFareInput] = useState('');
  const [editTollInput, setEditTollInput] = useState('');
  const [editPayment, setEditPayment] = useState<PaymentMethod>('pix');
  const [confirmClearReceipts, setConfirmClearReceipts] = useState(false);
  const [clearingReceiptsBusy, setClearingReceiptsBusy] = useState(false);
  const [deletingReceipt, setDeletingReceipt] = useState<ReceiptRecord | null>(null);
  const [deletingExpense, setDeletingExpense] = useState<ExpenseRecord | null>(null);
  const [deletingSingleBusy, setDeletingSingleBusy] = useState(false);

  // Nova despesa / manutenção
  const [expCategory, setExpCategory] =
    useState<ExpenseRecord['category']>('combustivel');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expOdometer, setExpOdometer] = useState('');
  const [expNextMaint, setExpNextMaint] = useState('');
  const [savingExp, setSavingExp] = useState(false);

  const filteredReceipts = useMemo(() => {
    return receipts.filter((r) => {
      if (paymentFilter !== 'todos' && r.paymentMethod !== paymentFilter) return false;
      if (dateFrom && r.dateStr < dateFrom) return false;
      if (dateTo && r.dateStr > dateTo) return false;
      return true;
    });
  }, [receipts, paymentFilter, dateFrom, dateTo]);

  const totals = useMemo(() => {
    const gross = filteredReceipts.reduce((acc, r) => acc + (r.fare || 0), 0);
    const fees = filteredReceipts.reduce(
      (acc, r) => acc + (r.platformFeeAmount || 0),
      0
    );
    const net = filteredReceipts.reduce((acc, r) => acc + (r.netAmount || 0), 0);
    const totalExpenses = expenses.reduce((acc, e) => acc + (e.amount || 0), 0);
    return {
      gross,
      fees,
      net,
      totalExpenses,
      profit: net - totalExpenses,
    };
  }, [filteredReceipts, expenses]);

  useEffect(() => {
    void preloadReceiptEmblemJpeg();
  }, []);

  const canWebSharePdf = useMemo(() => {
    if (receipts.length === 0) return false;
    return supportsPdfFileShare(receipts[0], driverName);
  }, [receipts, driverName]);

  const handleDownloadReceiptPdf = async (receipt: ReceiptRecord) => {
    const fileName = await downloadReceiptPdf(receipt, driverName);
    setReceiptActionFeedback(`PDF ${fileName} baixado com sucesso.`);
  };

  const handleSendReceiptWhatsApp = (receipt: ReceiptRecord) => {
    const url = buildReceiptWhatsAppUrl(receipt, driverName, whatsAppRecipient);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSendReceiptEmail = (receipt: ReceiptRecord) => {
    const mailtoUrl = buildReceiptMailtoUrl(receipt, driverName, emailRecipient);
    window.location.href = mailtoUrl;
  };

  const handleShareReceiptPdfFile = async (receipt: ReceiptRecord) => {
    const res = await shareReceiptPdfViaWebShare(receipt, driverName);
    if (res === 'shared') {
      setReceiptActionFeedback('Recibo em PDF compartilhado com sucesso!');
    } else if (res === 'unsupported') {
      const fileName = await downloadReceiptPdf(receipt, driverName);
      setReceiptActionFeedback(
        `Compartilhamento direto de arquivo indisponível neste navegador; o PDF ${fileName} foi baixado.`
      );
    }
  };

  const handleDownloadMonthlySummary = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 860;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#D61F1F';
    ctx.fillRect(0, 0, canvas.width, 16);

    await new Promise<void>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        ctx.save();
        ctx.beginPath();
        ctx.arc(92, 92, 46, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, 46, 46, 92, 92);
        ctx.restore();
        resolve();
      };
      img.onerror = () => resolve();
      img.src = BRAND_EMBLEM_URL;
    });

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText('FECHAMENTO MENSAL — DRIVER MOBILIDADE', 158, 84);
    ctx.fillStyle = '#E4E4E7';
    ctx.font = '19px sans-serif';
    ctx.fillText(
      `Motorista: ${driverName} · Corridas: ${filteredReceipts.length}`,
      158,
      122
    );

    const blocks = [
      { label: 'FATURAMENTO BRUTO', val: formatCurrency(totals.gross), color: '#FFFFFF' },
      { label: 'TAXA CENTRAL', val: formatCurrency(totals.fees), color: '#FBBF24' },
      { label: 'DESPESAS LANÇADAS', val: formatCurrency(totals.totalExpenses), color: '#F87171' },
      { label: 'LUCRO LÍQUIDO', val: formatCurrency(totals.profit), color: '#34D399' },
    ];

    blocks.forEach((b, i) => {
      const x = 48 + (i % 2) * 390;
      const y = 185 + Math.floor(i / 2) * 180;
      ctx.fillStyle = '#18181B';
      ctx.fillRect(x, y, 360, 145);
      ctx.fillStyle = '#E4E4E7';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(b.label, x + 24, y + 44);
      ctx.fillStyle = b.color;
      ctx.font = 'bold 36px sans-serif';
      ctx.fillText(b.val, x + 24, y + 102);
    });

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `extrato-mensal-driver-mobilidade.png`;
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expDesc.trim() || !expAmount) return;
    setSavingExp(true);
    try {
      await onAddExpense({
        ownerUid: driverUid || 'local',
        category: expCategory,
        description: expDesc.trim(),
        amount: Math.max(0, parseFloat(expAmount) || 0),
        odometerKm: expOdometer ? parseFloat(expOdometer) : undefined,
        nextMaintenanceKm: expNextMaint ? parseFloat(expNextMaint) : undefined,
        dateStr: new Date().toISOString().slice(0, 10),
      });
      setExpDesc('');
      setExpAmount('');
      setExpOdometer('');
      setExpNextMaint('');
    } finally {
      setSavingExp(false);
    }
  };

  const maintenanceRecords = expenses.filter(
    (e) => e.category === 'manutencao' || e.nextMaintenanceKm
  );

  return (
    <div className="space-y-5 w-full max-w-full min-w-0">
      {/* Navegação interna da aba */}
      <div className="flex flex-wrap items-center justify-between gap-3 w-full min-w-0">
        <div className="grid grid-cols-3 sm:inline-flex items-stretch gap-1 w-full sm:w-auto rounded-xl bg-white dark:bg-[#121214] border border-[#E5E7EB] dark:border-zinc-700 p-1">
          {[
            { id: 'recibos', label: 'Recibos & Histórico' },
            { id: 'financeiro', label: 'Financeiro & Manutenção' },
            { id: 'fidelidade', label: 'Programa de Fidelidade' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubView(tab.id as typeof subView)}
              className={`min-h-[40px] min-w-0 rounded-lg px-1.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold leading-tight text-center transition-colors ${
                subView === tab.id
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-zinc-700 dark:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => void handleDownloadMonthlySummary()}
            className="inline-flex min-h-[40px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 text-xs font-semibold text-zinc-950 dark:text-white hover:bg-zinc-100 dark:hover:bg-[#18181B]"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Resumo Mensal</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[40px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 text-xs font-semibold text-white dark:text-zinc-950"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Imprimir / PDF</span>
          </button>
        </div>
      </div>

      {/* KPIs financeiros sempre visíveis */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 w-full min-w-0">
        <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-200 truncate">Faturamento Bruto</div>
          <div className="mt-1 text-lg sm:text-2xl font-extrabold text-zinc-950 dark:text-white tabular-nums break-words">
            {formatCurrency(totals.gross)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-300 tabular-nums">
            {filteredReceipts.length} corridas
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-200 truncate">Despesas Veículo</div>
          <div className="mt-1 flex items-center gap-1 text-lg sm:text-2xl font-extrabold text-[#DC2626] dark:text-red-300 tabular-nums break-words">
            <TrendingDown className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
            <span className="min-w-0 break-words">{formatCurrency(totals.totalExpenses)}</span>
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-300 tabular-nums">
            {expenses.length} lançamentos
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-200 truncate">Taxa da Central</div>
          <div className="mt-1 text-lg sm:text-2xl font-extrabold text-amber-600 dark:text-amber-300 tabular-nums break-words">
            {formatCurrency(totals.fees)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-300">Repasse calculado</div>
        </div>

        <div className="min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-200 truncate">Lucro Líquido</div>
          <div className="mt-1 flex items-center gap-1 text-lg sm:text-2xl font-extrabold text-emerald-600 dark:text-emerald-300 tabular-nums break-words">
            <TrendingUp className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
            <span className="min-w-0 break-words">{formatCurrency(totals.profit)}</span>
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-300">Após taxas e gastos</div>
        </div>
      </div>

      {subView === 'recibos' && (
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 w-full min-w-0">
            <div className="flex items-center gap-2 text-sm font-bold text-zinc-950 dark:text-white">
              <Filter className="h-4 w-4 text-zinc-950 dark:text-white shrink-0" />
              Filtros de Corridas
            </div>
            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Data inicial"
                className="w-full sm:w-auto min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
              />
              <span className="hidden sm:inline text-xs text-zinc-500 dark:text-zinc-300">até</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Data final"
                className="w-full sm:w-auto min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
              />
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value as typeof paymentFilter)}
                className="w-full sm:w-auto min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
              >
                <option value="todos">Todos pagamentos</option>
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="debito">Débito</option>
                <option value="credito">Crédito</option>
              </select>
              {isAdminUser && receipts.length > 0 && onClearAllReceipts && (
                <button
                  type="button"
                  onClick={() => setConfirmClearReceipts(true)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-red-300 dark:border-red-800 px-3 text-xs font-bold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpar tudo
                </button>
              )}
            </div>
          </div>

          {isAdminUser && confirmClearReceipts && onClearAllReceipts && (
            <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Excluir todos os recibos? (Recibos vinculados a repasses pendentes, em disputa ou vencidos ficam protegidos)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={clearingReceiptsBusy}
                  onClick={() => setConfirmClearReceipts(false)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-semibold disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={clearingReceiptsBusy}
                  onClick={async () => {
                    setClearingReceiptsBusy(true);
                    try {
                      const res = await onClearAllReceipts();
                      setConfirmClearReceipts(false);
                      if (res && typeof res.deletedCount === 'number') {
                        setReceiptActionFeedback(
                          res.skippedLockedCount > 0
                            ? `${res.deletedCount} recibo(s) removido(s). ${res.skippedLockedCount} recibo(s) retido(s) por pendência de repasse.`
                            : `${res.deletedCount} recibo(s) removido(s) com sucesso.`
                        );
                      } else {
                        setReceiptActionFeedback(
                          'Recibos sem trava de repasse foram removidos.'
                        );
                      }
                    } catch (err) {
                      setReceiptActionFeedback(
                        err instanceof Error
                          ? err.message
                          : 'Não foi possível limpar os recibos.'
                      );
                    } finally {
                      setClearingReceiptsBusy(false);
                    }
                  }}
                  className="rounded-lg bg-red-600 px-2.5 py-1 font-bold text-white disabled:opacity-50"
                >
                  {clearingReceiptsBusy ? 'Limpando...' : 'Confirmar'}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-zinc-100 dark:border-zinc-700 w-full min-w-0">
            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1 truncate">
                WhatsApp destinatário (opcional para envio rápido)
              </label>
              <input
                type="tel"
                value={whatsAppRecipient}
                onChange={(e) => setWhatsAppRecipient(e.target.value)}
                placeholder="Ex: (00) 00000-0000 ou telefone do passageiro"
                className="w-full min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:border-zinc-950 dark:focus:border-white focus:outline-none"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1 truncate">
                E-mail destinatário (opcional para envio rápido)
              </label>
              <input
                type="email"
                value={emailRecipient}
                onChange={(e) => setEmailRecipient(e.target.value)}
                placeholder="Ex: passageiro@email.com"
                className="w-full min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:border-zinc-950 dark:focus:border-white focus:outline-none"
              />
            </div>
          </div>

          {receiptActionFeedback && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/70 px-3 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-100 break-words">
              {receiptActionFeedback}
            </div>
          )}

          {filteredReceipts.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-600 dark:text-zinc-200">
              Nenhum recibo encontrado para este filtro. Conclua uma corrida na aba Corrida Avulso ou Ao Vivo.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-700">
              {filteredReceipts.map((r) => {
                const details = getReceiptDetails(r);
                const locked = isReceiptAuditLocked(r, activeTransfers);
                return (
                  <div
                    key={r.id || details.rideCode}
                    className="flex flex-col gap-3 py-4 min-w-0"
                  >
                    {/* Cabeçalho oficial do recibo/comprovante com emblema circular Driver Mobilidade */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-700 bg-[#09090B] px-3 py-2 text-white">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={BRAND_EMBLEM_URL}
                          alt={`Escudo oficial ${BRAND_NAME}`}
                          className="h-9 w-9 rounded-full object-cover border border-[#D61F1F]/70 bg-black shrink-0"
                        />
                        <div className="min-w-0 leading-tight">
                          <div className="text-xs font-extrabold tracking-tight text-white truncate">
                            DRIVER MOBILIDADE
                          </div>
                          <div className="text-[10px] text-zinc-200 truncate">
                            Central {BRAND_NAME} · {details.dateTimeLabel}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-zinc-950">
                          {details.rideCode}
                        </span>
                        <span className="rounded-md border border-[#D61F1F] bg-[#D61F1F] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white text-brand-crisp">
                          {details.passengerToken}
                        </span>
                        <span className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-100">
                          {details.statusLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-zinc-950 dark:text-white min-w-0">
                          <span className="truncate max-w-full">{r.clientName}</span>
                          {r.clientPhone && (
                            <span className="text-xs font-normal text-zinc-600 dark:text-zinc-200">
                              · {r.clientPhone}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                          {r.originAddress} → {r.destAddress}
                        </p>
                        <div className="text-[11px] text-zinc-600 dark:text-zinc-200">
                          {details.paymentLabel} · {r.distanceKm.toFixed(1)} km
                          {(r.tollAmount || 0) > 0 && ` · Pedágio: ${formatCurrency(r.tollAmount!)}`}
                          {(r.pendingDebtAmount || 0) > 0 &&
                            ` · Pendência quitada: ${formatCurrency(r.pendingDebtAmount!)}`}
                          {(r.stoppedOpenRideMin || 0) > 0 &&
                            ` · Parado: ${r.stoppedOpenRideMin} min`}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                        <div className="text-left sm:text-right mr-1">
                          <div className="text-[10px] uppercase tracking-wider text-zinc-600 dark:text-zinc-200">
                            Total da operação
                          </div>
                          <div className="text-base font-extrabold text-zinc-950 dark:text-white tabular-nums">
                            {details.estimatedValueLabel}
                          </div>
                        </div>
                        {isAdminUser && r.id && onUpdateReceipt && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingReceipt(r);
                              setEditClientName(r.clientName);
                              setEditClientPhone(r.clientPhone || '');
                              setEditOrigin(r.originAddress);
                              setEditDest(r.destAddress);
                              setEditFareInput(String(r.fare));
                              setEditTollInput(String(r.tollAmount || 0));
                              setEditPayment(r.paymentMethod);
                            }}
                            className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                            aria-label="Editar recibo"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                        )}
                        {isAdminUser && r.id && onDeleteReceipt && (
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => {
                              if (locked) {
                                setReceiptActionFeedback(
                                  'Exclusão bloqueada: este recibo está vinculado a um repasse pendente, em disputa ou vencido.'
                                );
                                return;
                              }
                              setDeletingReceipt(r);
                            }}
                            title={
                              locked
                                ? 'Bloqueado por repasse ativo'
                                : 'Excluir recibo'
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-300 hover:bg-red-50 hover:text-[#D61F1F] dark:hover:bg-red-950/40 disabled:opacity-60"
                            aria-label="Excluir recibo"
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

                    <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
                      <button
                        type="button"
                        onClick={() => void handleDownloadReceiptPdf(r)}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity"
                      >
                        <FileText className="h-3.5 w-3.5 text-[#D61F1F] shrink-0" />
                        <span>Baixar PDF</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSendReceiptWhatsApp(r)}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-zinc-950/20 dark:border-zinc-600 bg-white dark:bg-[#09090B] px-3 text-xs font-semibold text-zinc-950 dark:text-white hover:bg-zinc-100 dark:hover:bg-[#18181B] transition-colors"
                      >
                        <MessageCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300 shrink-0" />
                        <span>Enviar no WhatsApp</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSendReceiptEmail(r)}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#09090B] px-3 text-xs font-semibold text-zinc-950 dark:text-white hover:bg-zinc-100 dark:hover:bg-[#18181B] transition-colors"
                      >
                        <Mail className="h-3.5 w-3.5 text-[#D61F1F] shrink-0" />
                        <span>Enviar por E-mail</span>
                      </button>

                      {canWebSharePdf && (
                        <button
                          type="button"
                          onClick={() => void handleShareReceiptPdfFile(r)}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#D61F1F]/50 bg-[#D61F1F]/15 px-3 text-xs font-semibold text-[#D61F1F] dark:text-red-300 hover:bg-[#D61F1F]/25 transition-colors"
                        >
                          <Share2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Compartilhar PDF</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subView === 'financeiro' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start w-full min-w-0">
          <form
            onSubmit={(e) => void handleSubmitExpense(e)}
            className="lg:col-span-5 w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2 text-base font-bold text-zinc-950 dark:text-white">
              <Wrench className="h-4 w-4 text-zinc-950 dark:text-white shrink-0" />
              Lançar Despesa ou Manutenção
            </div>

            <select
              value={expCategory}
              onChange={(e) =>
                setExpCategory(e.target.value as ExpenseRecord['category'])
              }
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white"
            >
              <option value="combustivel">Combustível / Etanol / GNV</option>
              <option value="manutencao">Manutenção / Troca de Óleo / Pneus</option>
              <option value="lavagem">Lavagem e Higienização</option>
              <option value="seguro">Seguro / IPVA / Parcela</option>
              <option value="outros">Outros Gastos</option>
            </select>

            <input
              type="text"
              required
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="Descrição (ex: Troca de óleo 5W30 + filtro)"
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />

            <div className="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2.5 w-full min-w-0">
              <input
                type="number"
                step="0.5"
                required
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="Valor R$"
                className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 tabular-nums"
              />
              <input
                type="number"
                value={expOdometer}
                onChange={(e) => setExpOdometer(e.target.value)}
                placeholder="KM atual"
                className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 tabular-nums"
              />
              <input
                type="number"
                value={expNextMaint}
                onChange={(e) => setExpNextMaint(e.target.value)}
                placeholder="Próx. KM"
                className="w-full min-w-0 min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={savingExp}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Registrar Lançamento
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4 w-full min-w-0">
            <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-white">
                <Car className="h-4 w-4 text-emerald-500 shrink-0" />
                Controle de Manutenção Preventiva ({maintenanceRecords.length})
              </div>
              {maintenanceRecords.length === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-200">
                  Registre revisões informando o KM atual e o KM da próxima troca para acompanhar alertas aqui.
                </p>
              ) : (
                <div className="space-y-2">
                  {maintenanceRecords.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-100 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 p-3 text-xs min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-zinc-900 dark:text-white break-words">
                          {m.description}
                        </div>
                        <div className="text-zinc-600 dark:text-zinc-200 tabular-nums break-words">
                          {m.dateStr} · Atual: {m.odometerKm || '-'} km · Próxima: {m.nextMaintenanceKm || '-'} km
                        </div>
                      </div>
                      <span className="font-bold text-red-600 dark:text-red-300 tabular-nums shrink-0">
                        {formatCurrency(m.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
              <h4 className="text-sm font-bold text-zinc-950 dark:text-white">
                Histórico de Despesas ({expenses.length})
              </h4>
              {expenses.length === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-200">Nenhuma despesa registrada.</p>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-700">
                  {expenses.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-zinc-950 dark:text-white break-words">
                          {e.description}
                        </div>
                        <div className="text-zinc-600 dark:text-zinc-200">
                          {e.category} · {e.dateStr}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-bold text-[#DC2626] dark:text-red-300 tabular-nums">
                          -{formatCurrency(e.amount)}
                        </span>
                        {isAdminUser && e.id && onDeleteExpense && (
                          <button
                            type="button"
                            onClick={() => setDeletingExpense(e)}
                            className="p-1.5 text-zinc-500 dark:text-zinc-300 hover:text-red-600"
                            aria-label="Excluir despesa"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subView === 'fidelidade' && (
        <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 space-y-4">
          <div className="flex items-center gap-2 text-base font-bold text-zinc-900 dark:text-white">
            <Award className="h-5 w-5 text-emerald-500" />
            Programa de Fidelidade {BRAND_NAME}
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-200">
            Cada corrida registrada acumula pontos para seus clientes particulares. Ao atingir 100 pontos, você pode oferecer desconto ou corrida bônus.
          </p>

          {clients.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-600 dark:text-zinc-200">
              Cadastre clientes na aba Clientes para acompanhar a pontuação de fidelidade.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {clients.map((c) => {
                const pct = Math.min(100, c.loyaltyPoints || 0);
                return (
                  <div
                    key={c.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                        {c.name}
                      </span>
                      <span className="text-xs font-bold text-emerald-600 dark:text-emerald-300 tabular-nums">
                        {c.loyaltyPoints} pts
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-200 tabular-nums">
                      {c.totalRides} corridas · Total: {formatCurrency(c.totalSpent)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {isAdminUser && editingReceipt && editingReceipt.id && onUpdateReceipt && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setEditingReceipt(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Editar Recibo
              </h3>
              <button
                type="button"
                onClick={() => setEditingReceipt(null)}
                className="p-1 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              value={editClientName}
              onChange={(e) => setEditClientName(e.target.value)}
              placeholder="Nome do passageiro"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="tel"
              value={editClientPhone}
              onChange={(e) => setEditClientPhone(e.target.value)}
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
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={editFareInput}
                onChange={(e) => setEditFareInput(e.target.value)}
                placeholder="Total (R$)"
                className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
              />
              <input
                type="text"
                inputMode="decimal"
                value={editTollInput}
                onChange={(e) => setEditTollInput(e.target.value)}
                placeholder="Pedágio"
                className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
              />
              <select
                value={editPayment}
                onChange={(e) => setEditPayment(e.target.value as PaymentMethod)}
                className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-2 text-xs text-zinc-950 dark:text-white"
              >
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="debito">Débito</option>
                <option value="credito">Crédito</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingReceipt(null)}
                className="min-h-[40px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const nextFare = parseBrDecimal(editFareInput) || editingReceipt.fare;
                  const nextToll = parseBrDecimal(editTollInput);
                  const feeAmount = Number(
                    ((nextFare * (editingReceipt.platformFeePercent || 0)) / 100).toFixed(2)
                  );
                  await onUpdateReceipt(editingReceipt.id!, {
                    clientName: editClientName.trim() || editingReceipt.clientName,
                    clientPhone: editClientPhone.trim(),
                    originAddress: editOrigin.trim(),
                    destAddress: editDest.trim(),
                    fare: nextFare,
                    tollAmount: nextToll,
                    paymentMethod: editPayment,
                    platformFeeAmount: feeAmount,
                    netAmount: Number((nextFare - feeAmount).toFixed(2)),
                  });
                  setEditingReceipt(null);
                  setReceiptActionFeedback('Recibo atualizado!');
                }}
                className="min-h-[40px] rounded-xl bg-emerald-600 text-xs font-bold text-white"
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdminUser && deletingReceipt && deletingReceipt.id && onDeleteReceipt && (
        <div
          className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !deletingSingleBusy && setDeletingReceipt(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-sm font-extrabold">Excluir Recibo?</h3>
              </div>
              <button
                type="button"
                disabled={deletingSingleBusy}
                onClick={() => setDeletingReceipt(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Deseja apagar permanentemente o recibo de{' '}
              <strong>{deletingReceipt.clientName}</strong> ({deletingReceipt.dateStr} ·{' '}
              {formatCurrency(deletingReceipt.fare)})?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={deletingSingleBusy}
                onClick={() => setDeletingReceipt(null)}
                className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingSingleBusy}
                onClick={async () => {
                  if (!deletingReceipt.id) return;
                  if (isReceiptAuditLocked(deletingReceipt, activeTransfers)) {
                    setDeletingReceipt(null);
                    setReceiptActionFeedback(
                      'Exclusão bloqueada: este recibo está vinculado a um repasse pendente, em disputa ou vencido.'
                    );
                    return;
                  }
                  setDeletingSingleBusy(true);
                  try {
                    await onDeleteReceipt(deletingReceipt.id);
                    setReceiptActionFeedback(
                      `Recibo de ${deletingReceipt.clientName} excluído.`
                    );
                    setDeletingReceipt(null);
                  } catch (err) {
                    setReceiptActionFeedback(
                      err instanceof Error
                        ? err.message
                        : 'Não foi possível excluir o recibo.'
                    );
                  } finally {
                    setDeletingSingleBusy(false);
                  }
                }}
                className="min-h-[42px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingSingleBusy ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdminUser && deletingExpense && deletingExpense.id && onDeleteExpense && (
        <div
          className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !deletingSingleBusy && setDeletingExpense(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-red-300 dark:border-red-800 bg-white dark:bg-black p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-300">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h3 className="text-sm font-extrabold">Excluir Despesa?</h3>
              </div>
              <button
                type="button"
                disabled={deletingSingleBusy}
                onClick={() => setDeletingExpense(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed">
              Deseja apagar o lançamento{' '}
              <strong>{deletingExpense.description}</strong> (
              {formatCurrency(deletingExpense.amount)})?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={deletingSingleBusy}
                onClick={() => setDeletingExpense(null)}
                className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-900 dark:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingSingleBusy}
                onClick={async () => {
                  if (!deletingExpense.id) return;
                  setDeletingSingleBusy(true);
                  try {
                    await onDeleteExpense(deletingExpense.id);
                    setDeletingExpense(null);
                  } finally {
                    setDeletingSingleBusy(false);
                  }
                }}
                className="min-h-[42px] rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {deletingSingleBusy ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
