import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, SwitchCamera, X } from 'lucide-react';
import { useResolvedMediaUrl } from '../lib/storageUpload';

interface LiveCameraCaptureProps {
  label: string;
  helperText?: string;
  required?: boolean;
  value: Blob | null;
  existingUrl?: string | null;
  defaultFacing?: 'user' | 'environment';
  onCapture: (blob: Blob | null) => void;
}

export const LiveCameraCapture: React.FC<LiveCameraCaptureProps> = ({
  label,
  helperText = 'Foto real tirada no ato pela câmera (galeria desabilitada).',
  required = false,
  value,
  existingUrl,
  defaultFacing = 'user',
  onCapture,
}) => {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>(defaultFacing);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [cameraError, setCameraError] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    if (!value) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(value);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [value]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const startCamera = async (targetFacing: 'user' | 'environment' = facing) => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Seu navegador não liberou a câmera ao vivo. Fotos da galeria não são permitidas; acesse via HTTPS no Chrome ou Safari.'
      );
      return;
    }

    stopStream();
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: targetFacing },
          width: { ideal: 640 },
          height: { ideal: 640 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      window.requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setCameraError(
        'Permissão da câmera negada ou indisponível. Libere o acesso à câmera para tirar a foto real na hora.'
      );
      setCameraOpen(false);
    } finally {
      setStarting(false);
    }
  };

  const handleTakeSnapshot = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Aguarde a imagem da câmera carregar para capturar.');
      return;
    }

    const maxSide = 560;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(160, Math.round(video.videoWidth * scale));
    const height = Math.max(160, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facing === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError('Não foi possível registrar a foto. Tente novamente.');
          return;
        }
        onCapture(blob);
        stopStream();
      },
      'image/jpeg',
      0.82
    );
  };

  const handleSwitchCamera = () => {
    const next = facing === 'user' ? 'environment' : 'user';
    setFacing(next);
    if (cameraOpen) {
      void startCamera(next);
    }
  };

  const resolvedExistingUrl = useResolvedMediaUrl(existingUrl);
  const displayUrl = previewUrl || resolvedExistingUrl || '';

  return (
    <div className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-bold text-black dark:text-white flex items-center gap-1.5">
            <Camera className="h-4 w-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
            <span>
              {label}
              {required ? ' *' : ''}
            </span>
          </div>
          <p className="text-[11px] text-zinc-600 dark:text-zinc-200 break-words">
            {helperText}
          </p>
        </div>

        {value && !cameraOpen && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-300 shrink-0">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Foto ao vivo pronta
          </span>
        )}
      </div>

      {cameraOpen ? (
        <div className="space-y-2.5">
          <div className="relative overflow-hidden rounded-xl bg-black border border-zinc-700">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`w-full h-56 sm:h-64 object-cover ${
                facing === 'user' ? '-scale-x-100' : ''
              }`}
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2 text-xs font-semibold text-black dark:text-white"
            >
              <SwitchCamera className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Virar</span>
            </button>

            <button
              type="button"
              onClick={handleTakeSnapshot}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2 text-xs font-extrabold text-white text-brand-crisp hover:bg-emerald-500"
            >
              <Camera className="h-4 w-4 shrink-0" />
              <span className="truncate">Tirar Foto</span>
            </button>

            <button
              type="button"
              onClick={stopStream}
              className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-[#121214] px-2 text-xs font-semibold text-red-600 dark:text-red-300"
            >
              <X className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Fechar</span>
            </button>
          </div>
        </div>
      ) : displayUrl ? (
        <div className="flex flex-wrap items-center gap-3">
          <img
            src={displayUrl}
            alt="Foto ao vivo capturada"
            className="h-20 w-20 rounded-xl object-cover border border-emerald-500/50 bg-black shrink-0"
          />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="text-xs font-semibold text-black dark:text-white">
              {value
                ? 'Foto real capturada na hora com a câmera.'
                : 'Foto anterior cadastrada. Tire outra ao vivo se desejar atualizar.'}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={starting}
                onClick={() => void startCamera(facing)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-3 text-xs font-semibold text-white dark:text-black hover:opacity-90"
              >
                <Camera className="h-3.5 w-3.5" />
                Tirar Outra Foto
              </button>
              {value && (
                <button
                  type="button"
                  onClick={() => onCapture(null)}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-3 text-xs font-medium text-zinc-700 dark:text-zinc-200"
                >
                  Remover
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={starting}
          onClick={() => void startCamera(facing)}
          className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-500/60 bg-white dark:bg-black px-4 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
        >
          {starting ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Camera className="h-4 w-4" />
          )}
          {starting ? 'Abrindo câmera...' : 'Abrir Câmera e Tirar Foto Agora'}
        </button>
      )}

      {cameraError && (
        <p className="text-xs font-medium text-red-600 dark:text-red-300 break-words">
          {cameraError}
        </p>
      )}
    </div>
  );
};
