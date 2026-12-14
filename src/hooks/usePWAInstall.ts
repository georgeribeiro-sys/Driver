import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PWAInstallResult = 'accepted' | 'dismissed' | 'unavailable' | 'error';

declare global {
  interface Window {
    __driverDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? window.__driverDeferredInstallPrompt ?? null : null
  );
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isEmbedded, setIsEmbedded] = useState(false);
  const [isInAppWebView, setIsInAppWebView] = useState(false);
  const [isRestrictedPreview, setIsRestrictedPreview] = useState(false);
  const [isSecureHttps, setIsSecureHttps] = useState(true);
  const [swActive, setSwActive] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    try {
      setIsEmbedded(window.self !== window.top);
    } catch {
      setIsEmbedded(true);
    }

    setIsSecureHttps(window.isSecureContext);

    const host = window.location.hostname.toLowerCase();
    setIsRestrictedPreview(/^ais-(pre|dev)-/.test(host));

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));
    setIsAndroid(/android/.test(userAgent));
    setIsInAppWebView(
      /\bwv\b|instagram|fban|fbav|whatsapp|micromessenger|line\/|gsa\//.test(userAgent)
    );

    const syncSwState = () => {
      if (!('serviceWorker' in navigator)) return;
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg?.active || navigator.serviceWorker.controller) {
            setSwActive(true);
          }
        })
        .catch(() => {});
    };

    if ('serviceWorker' in navigator) {
      syncSwState();
      void navigator.serviceWorker.ready
        .then(() => {
          setSwActive(true);
        })
        .catch(() => {});
      navigator.serviceWorker.addEventListener('controllerchange', syncSwState);
    }

    if (window.__driverDeferredInstallPrompt) {
      setDeferredPrompt(window.__driverDeferredInstallPrompt);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__driverDeferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleEarlyPromptReady = () => {
      if (window.__driverDeferredInstallPrompt) {
        setDeferredPrompt(window.__driverDeferredInstallPrompt);
      }
    };

    const handleAppInstalled = () => {
      window.__driverDeferredInstallPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('driver-pwa-prompt-ready', handleEarlyPromptReady);
    window.addEventListener('driver-pwa-sw-ready', syncSwState);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', syncSwState);
      }
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('driver-pwa-prompt-ready', handleEarlyPromptReady);
      window.removeEventListener('driver-pwa-sw-ready', syncSwState);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async (): Promise<PWAInstallResult> => {
    const promptToUse = deferredPrompt ?? window.__driverDeferredInstallPrompt ?? null;
    if (!promptToUse) return 'unavailable';
    try {
      await promptToUse.prompt();
      const { outcome } = await promptToUse.userChoice;
      if (outcome === 'accepted') {
        window.__driverDeferredInstallPrompt = null;
        setIsInstalled(true);
        setDeferredPrompt(null);
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      window.__driverDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      return 'error';
    }
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    isAndroid,
    isEmbedded,
    isInAppWebView,
    isRestrictedPreview,
    isSecureHttps,
    swActive,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
