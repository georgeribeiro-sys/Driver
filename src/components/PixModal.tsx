import React, { useEffect, useState } from 'react';
import { Check, Copy, QrCode, Split, X } from 'lucide-react';
import { formatCurrency } from '../lib/geo';
import { generatePixPayload, generateQrDataUrl } from '../lib/pix';

export interface SplitPixTarget {
  label: string;
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amount: number;
}

interface PixModalProps {
  open: boolean;
  onClose: () => void;
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amount: number;
  title?: string;
  subtitle?: string;
  splitTarget?: SplitPixTarget | null;
}

interface QrBoxState {
  payload: string;
  qrUrl: string;
}

export const PixModal: React.FC<PixModalProps> = ({
  open,
  onClose,
  pixKey,
  merchantName,
  merchantCity,
  amount,
  title = 'Pagamento via Pix',
  subtitle = 'Aponte a câmera do banco ou copie o código Pix abaixo.',
  splitTarget = null,
}) => {
  const [primaryQr, setPrimaryQr] = useState<QrBoxState>({ payload: '', qrUrl: '' });
  const [splitQr, setSplitQr] = useState<QrBoxState>({ payload: '', qrUrl: '' });
  const [copiedId, setCopiedId] = useState<'primary' | 'split' | null>(null);

  useEffect(() => {
    if (!open || !pixKey.trim()) {
      setPrimaryQr({ payload: '', qrUrl: '' });
    } else {
      const emv = generatePixPayload({
        key: pixKey,
        merchantName,
        merchantCity,
        amount,
      });
      void generateQrDataUrl(emv, 240).then((qrUrl) => {
        setPrimaryQr({ payload: emv, qrUrl });
      });
    }

    if (!open || !splitTarget || !splitTarget.pixKey.trim() || splitTarget.amount <= 0) {
      setSplitQr({ payload: '', qrUrl: '' });
    } else {
      const emvSplit = generatePixPayload({
        key: splitTarget.pixKey,
        merchantName: splitTarget.merchantName,
        merchantCity: splitTarget.merchantCity,
        amount: splitTarget.amount,
      });
      void generateQrDataUrl(emvSplit, 240).then((qrUrl) => {
        setSplitQr({ payload: emvSplit, qrUrl });
      });
    }
  }, [open, pixKey, merchantName, merchantCity, amount, splitTarget]);

  if (!open) return null;

  const handleCopy = async (payload: string, id: 'primary' | 'split') => {
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2200);
    } catch {
      // Fallback
    }
  };

  const hasSplit = Boolean(splitTarget && splitTarget.amount > 0);
  const grandTotal = amount + (hasSplit ? splitTarget!.amount : 0);

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto overscroll-contain rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 sm:p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-zinc-950 dark:text-white break-words">
              {hasSplit ? 'Pix Dividido (Atual + Pendência)' : title}
            </h3>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-200 break-words">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-zinc-600 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#18181B]"
            aria-label="Fechar Pix"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {hasSplit && (
          <div className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 p-3 flex items-center justify-between gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
            <span className="inline-flex items-center gap-1.5">
              <Split className="h-4 w-4" /> Total Geral (2 Pix separados)
            </span>
            <span className="text-base font-black tabular-nums">
              {formatCurrency(grandTotal)}
            </span>
          </div>
        )}

        {/* Bloco 1: Corrida Atual / Principal */}
        <div className="flex flex-col items-center rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4 sm:p-5">
          <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
            {hasSplit ? '1. Corrida Atual (Motorista Atual)' : 'Valor a pagar'}
          </div>
          <div className="mt-1 text-2xl sm:text-3xl font-extrabold text-zinc-950 dark:text-white tabular-nums">
            {formatCurrency(amount)}
          </div>

          {!pixKey.trim() ? (
            <div className="mt-3 flex flex-col items-center py-4 text-center text-xs text-amber-600 dark:text-amber-300">
              <QrCode className="h-8 w-8 mb-1.5 opacity-60" />
              Chave Pix do motorista não informada.
            </div>
          ) : (
            <>
              {primaryQr.qrUrl && (
                <img
                  src={primaryQr.qrUrl}
                  alt="QR Code Pix Principal Driver"
                  className="mt-3 h-44 w-44 max-w-full rounded-xl border border-[#E5E7EB] bg-white p-2"
                />
              )}
              <div className="mt-3 w-full min-w-0">
                <div className="text-[11px] font-medium text-zinc-600 dark:text-zinc-300 mb-1">
                  Pix Copia e Cola ({merchantName})
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="text"
                    readOnly
                    value={primaryQr.payload}
                    className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 py-2 font-mono text-xs text-zinc-950 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy(primaryQr.payload, 'primary')}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-zinc-950 dark:bg-white px-3 py-2 text-xs font-semibold text-white dark:text-zinc-950 shrink-0"
                  >
                    {copiedId === 'primary' ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copiedId === 'primary' ? 'Copiado!' : 'Copiar'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Bloco 2: Pendência Anterior (Credor Diferente - Cenário B Pix Dividido) */}
        {hasSplit && splitTarget && (
          <div className="flex flex-col items-center rounded-2xl border border-amber-400/50 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/20 p-4 sm:p-5">
            <div className="text-xs font-bold text-amber-800 dark:text-amber-300">
              2. {splitTarget.label}
            </div>
            <div className="mt-1 text-2xl sm:text-3xl font-extrabold text-zinc-950 dark:text-white tabular-nums">
              {formatCurrency(splitTarget.amount)}
            </div>

            {!splitTarget.pixKey.trim() ? (
              <div className="mt-3 text-center text-xs text-amber-700 dark:text-amber-300">
                Credor sem chave Pix cadastrada: receba no carro e registre o repasse 24h.
              </div>
            ) : (
              <>
                {splitQr.qrUrl && (
                  <img
                    src={splitQr.qrUrl}
                    alt="QR Code Pix Credor Anterior Driver"
                    className="mt-3 h-44 w-44 max-w-full rounded-xl border border-[#E5E7EB] bg-white p-2"
                  />
                )}
                <div className="mt-3 w-full min-w-0">
                  <div className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    Pix Credor ({splitTarget.merchantName})
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="text"
                      readOnly
                      value={splitQr.payload}
                      className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 py-2 font-mono text-xs text-zinc-950 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy(splitQr.payload, 'split')}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white shrink-0"
                    >
                      {copiedId === 'split' ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      {copiedId === 'split' ? 'Copiado!' : 'Copiar'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="min-h-[42px] w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-white hover:bg-zinc-100 dark:hover:bg-zinc-900"
        >
          Fechar
        </button>
      </div>
    </div>
  );
};
