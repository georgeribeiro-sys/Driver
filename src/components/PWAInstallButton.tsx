import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import {
  BRAND_EMBLEM_URL,
  BRAND_NAME,
} from '../lib/brand';

interface PWAInstallButtonProps {
  label?: string;
  compactMobile?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  label = 'Instalar App',
  compactMobile = false,
}) => {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isEmbedded,
    isInAppWebView,
    isRestrictedPreview,
    isSecureHttps,
    swActive,
    install,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [blockedReason, setBlockedReason] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const isPassengerRoute =
    typeof window !== 'undefined' &&
    (window.location.pathname.startsWith('/passageiro') ||
      new URLSearchParams(window.location.search).get('client') === '1');

  const appTitle = isPassengerRoute ? 'Driver Passageiro' : BRAND_NAME;

  const installUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${isPassengerRoute ? '/passageiro' : '/'}`
      : '';

  useEffect(() => {
    if (!showGuide || !installUrl) return;
    let cancelled = false;
    void QRCode.toDataURL(installUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#09090B', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showGuide, installUrl]);

  const handleCopyUrl = async () => {
    if (!installUrl) return;
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Silencioso caso clipboard esteja bloqueado
    }
  };

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      const result = await install();
      if (result === 'accepted') return;
      setBlockedReason(
        result === 'error'
          ? 'O navegador exibiu bloqueio ou "Não é possível instalar o app" neste momento. Crie o atalho diretamente pelo menu abaixo.'
          : 'A instalação automática não foi concluída. Você pode adicionar o atalho na tela inicial seguindo o passo a passo abaixo.'
      );
      setShowGuide(true);
      return;
    }

    if (isEmbedded || isInAppWebView) {
      setBlockedReason(
        'Você está dentro de um navegador integrado ou painel de prévia (WebView). O Chrome bloqueia o prompt automático aqui — abra o link em uma aba normal do Chrome ou Safari.'
      );
    } else if (isRestrictedPreview) {
      setBlockedReason(
        'Você está no link de prévia (ais-pre / ais-dev). Para colocar o ícone na hora sem travar em "Instalando...", toque no menu ⋮ do Chrome → "Adicionar à tela inicial" → "Criar atalho" (ou publique o app para usar "Instalar app" direto).'
      );
    } else if (!isSecureHttps) {
      setBlockedReason(
        'Para instalar diretamente como aplicativo, acesse o endereço em conexão segura HTTPS.'
      );
    } else {
      setBlockedReason('');
    }
    setShowGuide(true);
  };

  if (isInstalled) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void handlePrimaryClick()}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
          isInstallable
            ? 'bg-emerald-600 text-white hover:bg-emerald-500'
            : 'border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50'
        } ${
          compactMobile
            ? 'h-8 w-8 p-0 sm:w-auto sm:min-h-[38px] sm:px-2.5'
            : 'min-h-[40px] px-3 py-1.5'
        }`}
        title={isIOS ? 'Instalar no iPhone' : label}
        aria-label={isIOS ? 'Instalar no iPhone' : label}
      >
        <Download className="h-4 w-4 shrink-0" />
        <span className={compactMobile ? 'hidden sm:inline' : ''}>
          {isIOS && !isInstallable ? 'Instalar no iPhone' : label}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`Instalar ${appTitle}`}
        >
          <div
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-3xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <img
                  src={BRAND_EMBLEM_URL}
                  alt={`Escudo oficial ${BRAND_NAME}`}
                  referrerPolicy="no-referrer"
                  className="h-11 w-11 rounded-full object-cover border border-[#D61F1F]/70 bg-black shrink-0"
                />
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-zinc-950 dark:text-white flex items-center gap-1.5">
                    <Smartphone className="h-4 w-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
                    <span className="truncate">Instalar {appTitle}</span>
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                    Instale o aplicativo com ícone oficial na tela inicial do celular, em modo tela cheia (standalone).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-800 dark:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800"
                aria-label="Fechar janela"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInstallable && (
              <button
                type="button"
                onClick={() => void handlePrimaryClick()}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white shadow-sm hover:bg-emerald-500 transition-colors"
              >
                <Download className="h-4 w-4 shrink-0" />
                Instalar Aplicativo Agora
              </button>
            )}

            {(blockedReason || isEmbedded || isInAppWebView || isRestrictedPreview) && (
              <div className="rounded-2xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-100 space-y-2.5">
                <div className="flex items-start gap-2 font-semibold leading-relaxed">
                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    {blockedReason ||
                      'Para instalar o aplicativo oficial com ícone na tela inicial, abra este endereço diretamente no navegador Chrome ou Safari.'}
                  </span>
                </div>
                {installUrl && (isEmbedded || isInAppWebView) && (
                  <a
                    href={installUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white text-brand-crisp hover:bg-emerald-500 transition-colors"
                  >
                    <ExternalLink className="h-4 w-4 shrink-0" />
                    Abrir no Chrome / Navegador para Instalar
                  </a>
                )}
              </div>
            )}

            {/* Passo a passo claro para Android e iOS */}
            <div className="space-y-3 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4 text-xs leading-relaxed text-zinc-800 dark:text-zinc-100">
              {isIOS ? (
                <div>
                  <div className="font-bold text-zinc-950 dark:text-white mb-1">
                    No iPhone / iPad (Safari):
                  </div>
                  1. Abra o link diretamente no navegador <strong>Safari</strong>.<br />
                  2. Toque em <strong>Compartilhar</strong> (ícone de quadrado com seta para cima).<br />
                  3. Toque em <strong>&quot;Adicionar à Tela de Início&quot;</strong> e confirme em <strong>Adicionar</strong>.
                </div>
              ) : (
                <>
                  <div>
                    <div className="font-bold text-zinc-950 dark:text-white mb-1">
                      {isAndroid ? 'No Android (Chrome):' : 'No Android (Chrome):'}
                    </div>
                    1. Abra o link diretamente no <strong>Google Chrome</strong> (fora de prévia interna ou WhatsApp).<br />
                    2. Toque no menu <strong>⋮</strong> no canto superior direito.<br />
                    3. Toque em <strong>&quot;Adicionar à tela inicial&quot;</strong> e escolha <strong>&quot;Criar atalho&quot;</strong> (ou <strong>&quot;Instalar app&quot;</strong> após publicar o aplicativo).
                  </div>
                  <div className="border-t border-zinc-200 dark:border-zinc-700 pt-2.5">
                    <div className="font-bold text-zinc-950 dark:text-white mb-1">
                      No iPhone / iPad (Safari):
                    </div>
                    Toque em <strong>Compartilhar</strong> → <strong>&quot;Adicionar à Tela de Início&quot;</strong>.
                  </div>
                  <div className="border-t border-zinc-200 dark:border-zinc-700 pt-2.5">
                    <div className="font-bold text-zinc-950 dark:text-white mb-1">
                      Ficou travado em &quot;Instalando...&quot; ou deu &quot;Já instalado&quot;?
                    </div>
                    1. No link de prévia (<code>ais-pre</code>), use <strong>⋮ → Adicionar à tela inicial → Criar atalho</strong> para o ícone ir na hora sem depender da Play Store.<br />
                    2. Se tentou instalar antes, conecte no <strong>Wi-Fi</strong>, limpe downloads pendentes na Play Store e procure na <strong>Gaveta de Aplicativos</strong> por <strong>Driver Passageiro</strong>.
                  </div>
                </>
              )}

              <div className="border-t border-zinc-200 dark:border-zinc-700 pt-2 text-[11px] text-zinc-600 dark:text-zinc-300 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Conexão: <strong>{isSecureHttps ? 'HTTPS ativo' : 'Requer HTTPS'}</strong>
                </span>
                <span>
                  Offline/PWA: <strong>{swActive ? 'Pronto' : 'Sincronizando'}</strong>
                </span>
              </div>
            </div>

            {/* QR Code + Link direto */}
            {qrDataUrl && (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4">
                <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-800 dark:text-zinc-100">
                  <QrCode className="h-4 w-4 text-emerald-600 dark:text-emerald-300" />
                  Aponte a câmera do celular para abrir
                </div>
                <img
                  src={qrDataUrl}
                  alt={`QR Code para instalar ${BRAND_NAME} no celular`}
                  className="h-32 w-32 sm:h-36 sm:w-36 rounded-xl bg-white p-1.5 border border-zinc-200"
                />
                <div className="flex w-full items-center gap-2 pt-1 min-w-0">
                  <input
                    type="text"
                    readOnly
                    value={installUrl}
                    className="w-full min-w-0 min-h-[38px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 text-[11px] text-zinc-800 dark:text-zinc-100 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl bg-zinc-950 dark:bg-white px-3 text-xs font-semibold text-white dark:text-zinc-950"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </div>
            )}

            <div className="text-center text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
              Dúvidas na instalação? Use o botão <strong>Atendimento IA / Central</strong> dentro do app.
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-zinc-950 dark:bg-white py-2.5 text-sm font-bold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity"
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[900] flex max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">Modo Offline — Dados locais salvos com segurança</span>
    </div>
  );
};
