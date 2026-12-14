import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import App from './App.tsx';
import './index.css';

const SW_RELOAD_GUARD_KEY = 'driver_sw_last_reload_at';
const SW_RELOAD_COOLDOWN_MS = 15000;
const SW_UPDATE_THROTTLE_MS = 30000;

async function initServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations
        .filter((reg) => {
          const scriptUrl =
            reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
          return !scriptUrl.endsWith('/service-worker.js');
        })
        .map((reg) => reg.unregister().catch(() => false))
    );
  } catch {
    // ignore
  }

  const hadController = Boolean(navigator.serviceWorker.controller);
  let hasTriggeredReload = false;

  const safeReloadForUpdate = () => {
    if (!hadController || hasTriggeredReload) return;
    try {
      const lastReloadAt = Number(window.sessionStorage.getItem(SW_RELOAD_GUARD_KEY) || '0');
      if (Date.now() - lastReloadAt < SW_RELOAD_COOLDOWN_MS) {
        return;
      }
      hasTriggeredReload = true;
      window.sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      hasTriggeredReload = true;
    }
    window.dispatchEvent(new Event('driver-before-sw-reload'));
    window.setTimeout(() => {
      window.location.reload();
    }, 80);
  };

  navigator.serviceWorker.addEventListener('controllerchange', safeReloadForUpdate);

  const activateWorker = (worker: ServiceWorker | null | undefined) => {
    if (!worker) return;
    try {
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      // ignore
    }
  };

  try {
    const registration = await navigator.serviceWorker.register('/service-worker.js', {
      scope: '/',
      type: 'classic',
      updateViaCache: 'none',
    });

    if (registration) {
      window.dispatchEvent(new Event('driver-pwa-sw-ready'));

      if (registration.waiting) {
        activateWorker(registration.waiting);
      }

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            activateWorker(installing);
          }
        });
      });

      let lastUpdateCheckAt = Date.now();
      const checkForSwUpdate = () => {
        const now = Date.now();
        if (now - lastUpdateCheckAt < SW_UPDATE_THROTTLE_MS) return;
        lastUpdateCheckAt = now;
        void registration.update().catch(() => {});
      };

      void registration.update().catch(() => {});

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkForSwUpdate();
        }
      });
      window.addEventListener('online', checkForSwUpdate);
      window.addEventListener('focus', checkForSwUpdate);
    }
  } catch (error) {
    console.warn('Service Worker não pôde ser registrado neste contexto:', error);
  }
}

void initServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
