import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Video,
  XCircle,
} from 'lucide-react';
import type { VehicleInspectionReport } from '../types';

interface VehicleLiveInspectionProps {
  vehicleModel: string;
  vehiclePlate: string;
  vehicleColor: string;
  existingReport?: VehicleInspectionReport | null;
  onReportGenerated: (report: VehicleInspectionReport) => void;
}

export const VehicleLiveInspection: React.FC<VehicleLiveInspectionProps> = ({
  vehicleModel,
  vehiclePlate,
  vehicleColor,
  existingReport = null,
  onReportGenerated,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [frames, setFrames] = useState<string[]>(existingReport?.previewPhotos || []);
  const [capturingVideo, setCapturingVideo] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => () => stopCamera(), []);

  const startCamera = async () => {
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setErrorMsg('Não foi possível abrir a câmera traseira. Libere a permissão no navegador.');
    }
  };

  const grabFrame = (): string | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * ratio);
    canvas.height = Math.round(video.videoHeight * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.72);
  };

  const handleCapturePhoto = () => {
    const img = grabFrame();
    if (!img) return;
    setFrames((prev) => [...prev.slice(-4), img]);
  };

  const handleRecordWalkaround = async () => {
    if (!cameraActive) return;
    setCapturingVideo(true);
    const captured: string[] = [];
    for (let i = 0; i < 4; i++) {
      const f = grabFrame();
      if (f) captured.push(f);
      await new Promise((r) => setTimeout(r, 1100));
    }
    setFrames((prev) => [...prev, ...captured].slice(-5));
    setCapturingVideo(false);
  };

  const handleRunAiInspection = async () => {
    if (frames.length === 0) {
      setErrorMsg('Capture ao menos 1 foto ou vídeo curto do carro ao vivo.');
      return;
    }
    setAnalyzing(true);
    setErrorMsg('');
    const buildManualFallbackReport = (): VehicleInspectionReport => ({
      approved: false,
      summary:
        'Fotos ao vivo capturadas e encaminhadas para conferência manual da Central DRIVER.',
      plateVisible: Boolean(vehiclePlate.trim()),
      exteriorCondition: 'Registrado ao vivo pela câmera do motorista',
      interiorCondition: 'Aguardando conferência da Central DRIVER',
      alerts: [
        'Análise automática IA indisponível na hospedagem estática; as imagens seguem anexadas para aprovação da Central.',
      ],
      inspectedAt: new Date().toLocaleString('pt-BR'),
      previewPhotos: frames.slice(0, 3),
    });
    try {
      const res = await fetch('/api/inspect-vehicle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frames: frames.slice(0, 5),
          vehicleModel,
          vehiclePlate,
          vehicleColor,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        onReportGenerated(buildManualFallbackReport());
        stopCamera();
        return;
      }
      const data = (await res.json()) as VehicleInspectionReport & { error?: string };
      if (!data || typeof data.summary !== 'string') {
        onReportGenerated(buildManualFallbackReport());
        stopCamera();
        return;
      }
      const finalReport: VehicleInspectionReport = {
        ...data,
        previewPhotos: frames.slice(0, 3),
      };
      onReportGenerated(finalReport);
      stopCamera();
    } catch {
      onReportGenerated(buildManualFallbackReport());
      stopCamera();
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          <span className="text-xs font-extrabold text-zinc-950 dark:text-white">
            Vistoria Veicular ao Vivo por IA
          </span>
        </div>
        {existingReport && (
          <span
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold ${
              existingReport.approved
                ? 'bg-emerald-600 text-white'
                : 'bg-amber-500 text-zinc-950'
            }`}
          >
            {existingReport.approved ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <XCircle className="h-3.5 w-3.5" />
            )}
            {existingReport.approved ? 'Laudo Aprovado IA' : 'Revisão Necessária'}
          </span>
        )}
      </div>

      <p className="text-[11px] text-zinc-600 dark:text-zinc-300">
        Capture ao vivo pela câmera a frente/placa, laterais e interior do veículo para análise automática da IA no servidor (sem antecedentes criminais).
      </p>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-2.5 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {!cameraActive ? (
        <button
          type="button"
          onClick={() => void startCamera()}
          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-bold text-white dark:text-zinc-950 hover:opacity-90"
        >
          <Camera className="h-4 w-4" />
          Abrir Câmera para Vistoria do Veículo
        </button>
      ) : (
        <div className="space-y-2.5">
          <div className="relative overflow-hidden rounded-xl bg-black aspect-video border border-zinc-700">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={capturingVideo}
              onClick={handleCapturePhoto}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Camera className="h-3.5 w-3.5" />
              Capturar Foto ({frames.length}/5)
            </button>
            <button
              type="button"
              disabled={capturingVideo}
              onClick={() => void handleRecordWalkaround()}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Video className="h-3.5 w-3.5" />
              {capturingVideo ? 'Capturando 4s...' : 'Vídeo Giro 4s'}
            </button>
            <button
              type="button"
              onClick={stopCamera}
              className="min-h-[40px] rounded-xl border border-zinc-400 dark:border-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-200"
            >
              Fechar Câmera
            </button>
          </div>
        </div>
      )}

      {frames.length > 0 && (
        <div className="space-y-2">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {frames.map((src, i) => (
              <img
                key={i}
                src={src}
                alt={`Vistoria ${i + 1}`}
                className="h-16 w-20 rounded-lg object-cover border border-zinc-300 dark:border-zinc-700 shrink-0"
              />
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={analyzing}
              onClick={() => void handleRunAiInspection()}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {analyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Analisando veículo pela IA...
                </>
              ) : (
                'Analisar e Gerar Laudo IA'
              )}
            </button>
            <button
              type="button"
              onClick={() => setFrames([])}
              className="min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-3 text-xs font-semibold text-zinc-700 dark:text-zinc-200"
            >
              Limpar
            </button>
          </div>
        </div>
      )}

      {existingReport && (
        <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3 text-xs space-y-1">
          <div className="font-bold text-zinc-900 dark:text-white">
            Laudo: {existingReport.summary}
          </div>
          <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
            Placa visível: {existingReport.plateVisible ? 'Sim' : 'Não'} · Lataria:{' '}
            {existingReport.exteriorCondition} · Interior: {existingReport.interiorCondition}
          </div>
          {existingReport.alerts.length > 0 && (
            <ul className="list-disc pl-4 text-[11px] text-amber-600 dark:text-amber-300">
              {existingReport.alerts.map((al, i) => (
                <li key={i}>{al}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
