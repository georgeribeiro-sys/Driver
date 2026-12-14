import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  ShieldCheck,
} from 'lucide-react';
import { BRAND_EMBLEM_URL, BRAND_NAME, sanitizeBrandText } from '../lib/brand';

export interface MaskedCallModalProps {
  open: boolean;
  calleeLabel: string;
  status: 'iniciando' | 'chamando' | 'conectada' | 'encerrada';
  startedAtMs: number | null;
  connectedAtMs?: number | null;
  isIncoming?: boolean;
  muted: boolean;
  errorMsg?: string;
  onToggleMute: () => void;
  onAnswer?: () => void;
  onEndCall: () => void;
}

function formatCallDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const MaskedCallModal: React.FC<MaskedCallModalProps> = ({
  open,
  calleeLabel,
  status,
  startedAtMs,
  connectedAtMs = null,
  isIncoming = false,
  muted,
  errorMsg = '',
  onToggleMute,
  onAnswer,
  onEndCall,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);

  const safeLabel = sanitizeBrandText(calleeLabel || 'Atendimento Central DRIVER')
    .replace(/\d{4,}/g, '')
    .trim() || 'Atendimento Central DRIVER';

  // Cronômetro em tempo real apenas quando conectada (ou 00:00 enquanto chama)
  useEffect(() => {
    if (!open || status !== 'conectada') {
      setElapsedSec(0);
      return;
    }
    const baseMs = connectedAtMs || startedAtMs || Date.now();
    const updateTick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    updateTick();
    const id = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(id);
  }, [open, status, connectedAtMs, startedAtMs]);

  // Gerencia stream local de microfone com respeito imediato ao botão Mudo e limpeza ao encerrar
  useEffect(() => {
    if (!open || status !== 'conectada') {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      void navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          stream.getAudioTracks().forEach((t) => {
            t.enabled = !muted;
          });
        })
        .catch(() => {
          // Segue chamada protegida no app mesmo se microfone estiver indisponível no dispositivo
        });
    }

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open, status]);

  useEffect(() => {
    if (!streamRef.current) return;
    streamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
  }, [muted]);

  // Tom discreto de chamada enquanto está tocando
  useEffect(() => {
    if (!open || status !== 'chamando') return;
    let ctx: AudioContext | null = null;
    const playRingTone = () => {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!ctx) ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = isIncoming ? 520 : 425;
        gain.gain.setValueAtTime(0.001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.045, ctx.currentTime + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.48);
      } catch {
        // Ignore browser audio restriction
      }
    };

    playRingTone();
    const timer = window.setInterval(playRingTone, 2400);
    return () => {
      window.clearInterval(timer);
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, [open, status, isIncoming]);

  if (!open) return null;

  const statusText =
    status === 'iniciando'
      ? 'Conectando canal protegido...'
      : status === 'chamando'
      ? isIncoming
        ? 'Chamada protegida recebida no app'
        : 'Chamando no aplicativo...'
      : status === 'conectada'
      ? 'Chamada protegida em andamento'
      : 'Chamada encerrada';

  return (
    <div
      className="fixed inset-0 z-[1150] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={`Chamada protegida: ${safeLabel}`}
    >
      <div className="w-full max-w-sm rounded-3xl border border-zinc-700 bg-zinc-950 p-6 text-white shadow-2xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>Privacidade Ativa · Telefone Oculto</span>
          </div>

          <div className="relative mt-2">
            <img
              src={BRAND_EMBLEM_URL}
              alt={BRAND_NAME}
              referrerPolicy="no-referrer"
              className={`h-24 w-24 rounded-full object-cover border-2 ${
                status === 'conectada'
                  ? 'border-emerald-400 shadow-[0_0_25px_rgba(16,185,129,0.4)]'
                  : 'border-[#D61F1F] animate-pulse'
              } bg-black`}
            />
            <div className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white border-2 border-zinc-950">
              {isIncoming && status === 'chamando' ? (
                <PhoneIncoming className="h-4 w-4" />
              ) : (
                <PhoneCall className="h-4 w-4" />
              )}
            </div>
          </div>

          <div className="space-y-1">
            <h3 className="text-xl font-extrabold tracking-tight text-white">
              {safeLabel}
            </h3>
            <p className="text-xs font-semibold text-zinc-300">{statusText}</p>
          </div>

          <div className="font-mono text-3xl font-black tracking-wider text-emerald-400 tabular-nums">
            {status === 'conectada' ? formatCallDuration(elapsedSec) : '00:00'}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-red-500/40 bg-red-950/50 p-2.5 text-center text-xs font-semibold text-red-200">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-center gap-4 pt-1">
          {isIncoming && status === 'chamando' && onAnswer && (
            <button
              type="button"
              onClick={onAnswer}
              className="flex h-14 min-w-[116px] items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 text-sm font-extrabold text-white shadow-lg hover:bg-emerald-500 transition-colors"
            >
              <PhoneCall className="h-4 w-4" />
              Atender
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            className={`flex h-14 min-w-[104px] items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold transition-colors ${
              muted
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : 'border-zinc-700 bg-zinc-900 text-white hover:bg-zinc-800'
            }`}
            aria-label={muted ? 'Ativar microfone' : 'Silenciar microfone'}
          >
            {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            <span>{muted ? 'Mudo' : 'Áudio'}</span>
          </button>

          <button
            type="button"
            onClick={onEndCall}
            className="flex h-14 min-w-[116px] items-center justify-center gap-2 rounded-2xl bg-[#D61F1F] px-5 text-sm font-extrabold text-white shadow-lg hover:bg-red-700 transition-colors"
            aria-label="Encerrar chamada"
          >
            <PhoneOff className="h-4 w-4" />
            <span>Encerrar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
