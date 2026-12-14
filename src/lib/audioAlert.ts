// Motor de alertas em 2º plano e interrupção imediata (crítico para fluxo de aceite sem bugs)

export const CALL_RINGTONE_URL = '/assets/aistudio/Missao-Impossivel__1__26ae9d1a.mp3';

const CALL_VIBRATION_PATTERN = [600, 200, 600, 200];
const CALL_NOTIFICATION_TAG = 'driver-incoming-ride';

let alertInterval: number | null = null;
let vibrationInterval: number | null = null;
let audioCtx: AudioContext | null = null;
let chatAudioCtx: AudioContext | null = null;
let customAudioEl: HTMLAudioElement | null = null;
let activeNotification: Notification | null = null;
let wakeLockSentinel: WakeLockSentinel | null = null;
let isAlertRunning = false;
let audioUnlocked = false;
let gestureRetryCleanup: (() => void) | null = null;

export type RingtoneMode = 'chime' | 'music';

function getOrCreateAudioElement(): HTMLAudioElement {
  if (!customAudioEl) {
    customAudioEl = new Audio(CALL_RINGTONE_URL);
    customAudioEl.preload = 'auto';
  } else if (!customAudioEl.src.endsWith(CALL_RINGTONE_URL)) {
    customAudioEl.src = CALL_RINGTONE_URL;
  }
  return customAudioEl;
}

function pulseCallVibration(): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(CALL_VIBRATION_PATTERN);
  } catch {
    // Silencioso caso o navegador exija gesto prévio
  }
}

/**
 * Desbloqueia áudio e vibração em navegadores mobile durante um gesto do usuário
 * (ex: ao ficar Online ou ativar o toque) mantendo o volume 100% sob controle do celular.
 */
export function unlockCallAudio(hapticConfirm = false): void {
  try {
    if (hapticConfirm && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(25);
      } catch {
        // ignore
      }
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
      if (!chatAudioCtx) chatAudioCtx = new AudioCtx();
      if (chatAudioCtx.state === 'suspended') {
        void chatAudioCtx.resume().catch(() => {});
      }
    }

    if (!audioUnlocked && typeof Audio !== 'undefined') {
      const el = getOrCreateAudioElement();
      el.muted = true;
      el.volume = 1.0;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p
          .then(() => {
            if (!isAlertRunning) {
              el.pause();
              el.currentTime = 0;
            }
            el.muted = false;
            el.volume = 1.0;
            audioUnlocked = true;
          })
          .catch(() => {
            el.muted = false;
            el.volume = 1.0;
          });
      }
    }
  } catch {
    // Silencioso caso o navegador bloqueie áudio antes de gesto
  }
}

function playSynthBeep(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const tones = [880, 1174.66, 1318.51];
    tones.forEach((freq, idx) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.8, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.27);
    });
  } catch {
    // Silencioso caso o navegador bloqueie áudio antes de gesto
  }
}

/**
 * Emite um bip curto e nítido (com vibração leve) quando uma nova mensagem
 * chega no chat da corrida para motorista ou passageiro.
 */
export function playChatMessageBeep(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([70, 40, 70]);
      } catch {
        // ignore
      }
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!chatAudioCtx) {
      chatAudioCtx = new AudioCtx();
    }

    const triggerTones = () => {
      if (!chatAudioCtx) return;
      const now = chatAudioCtx.currentTime;
      const notes = [987.77, 1318.51];
      notes.forEach((freq, idx) => {
        if (!chatAudioCtx) return;
        const osc = chatAudioCtx.createOscillator();
        const gain = chatAudioCtx.createGain();
        osc.type = 'sine';
        const startAt = now + idx * 0.11;
        osc.frequency.setValueAtTime(freq, startAt);
        gain.gain.setValueAtTime(0.001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.45, startAt + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.12);
        osc.connect(gain);
        gain.connect(chatAudioCtx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.14);
      });
    };

    if (chatAudioCtx.state === 'suspended') {
      void chatAudioCtx.resume().then(triggerTones).catch(() => {});
    } else {
      triggerTones();
    }
  } catch {
    // Silencioso caso bloqueado antes de interação
  }
}

function clearGestureRetry(): void {
  if (gestureRetryCleanup) {
    gestureRetryCleanup();
    gestureRetryCleanup = null;
  }
}

export function startIncomingRideAlert(options: {
  passengerName: string;
  originAddress: string;
  estimatedFare: number;
  ringtoneMode?: RingtoneMode;
  soundEnabled?: boolean;
  vibrationEnabled?: boolean;
  notificationsEnabled?: boolean;
}): void {
  // Garante limpeza de alerta anterior antes de iniciar novo ciclo
  stopAllRideAlerts();
  isAlertRunning = true;

  const {
    passengerName,
    originAddress,
    estimatedFare,
    ringtoneMode = 'music',
    soundEnabled = true,
    vibrationEnabled = true,
    notificationsEnabled = true,
  } = options;

  // Integra controles de mídia do sistema para o volume físico do celular comandar diretamente
  try {
    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: 'Nova Corrida — Driver Mobilidade',
        artist: passengerName,
        album: 'Driver Mobilidade',
      });
    }
  } catch {
    // ignore
  }

  if (soundEnabled) {
    if (ringtoneMode === 'music') {
      try {
        const el = getOrCreateAudioElement();
        el.muted = false;
        el.loop = true;
        // Volume em 1.0 para que o botão físico de volume do celular controle 100% da altura
        el.volume = 1.0;
        el.currentTime = 0;

        el.onended = () => {
          if (!isAlertRunning) return;
          try {
            el.volume = 1.0;
            el.currentTime = 0;
            void el.play().catch(() => {});
          } catch {
            // ignore
          }
        };

        void el.play().catch(() => {
          if (!isAlertRunning) return;
          playSynthBeep();
          if (alertInterval === null) {
            alertInterval = window.setInterval(() => {
              if (!isAlertRunning) return;
              playSynthBeep();
            }, 1800);
          }
          clearGestureRetry();
          const retryPlay = () => {
            clearGestureRetry();
            if (!isAlertRunning) return;
            if (alertInterval !== null) {
              window.clearInterval(alertInterval);
              alertInterval = null;
            }
            if (vibrationEnabled) {
              pulseCallVibration();
            }
            try {
              el.muted = false;
              el.loop = true;
              el.volume = 1.0;
              void el.play().catch(() => {});
            } catch {
              // ignore
            }
          };
          window.addEventListener('pointerdown', retryPlay, { once: true });
          window.addEventListener('keydown', retryPlay, { once: true });
          gestureRetryCleanup = () => {
            window.removeEventListener('pointerdown', retryPlay);
            window.removeEventListener('keydown', retryPlay);
          };
        });
      } catch {
        playSynthBeep();
      }
    } else {
      playSynthBeep();
      alertInterval = window.setInterval(() => {
        if (!isAlertRunning) return;
        playSynthBeep();
      }, 1800);
    }
  }

  // Vibração rítmica contínua enquanto a chamada estiver tocando
  if (vibrationEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    pulseCallVibration();
    vibrationInterval = window.setInterval(() => {
      if (!isAlertRunning) return;
      pulseCallVibration();
    }, 1550);
  }

  if (
    notificationsEnabled &&
    'Notification' in window &&
    Notification.permission === 'granted'
  ) {
    const bodyText = `${passengerName} • ${originAddress.slice(0, 60)} • R$ ${estimatedFare.toFixed(2)}`;
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((reg) => {
          if (!isAlertRunning) return;
          const swNotifOptions: NotificationOptions & {
            vibrate?: number[];
            renotify?: boolean;
          } = {
            body: bodyText,
            icon: '/pwa-192x192.png?v=7',
            tag: CALL_NOTIFICATION_TAG,
            requireInteraction: true,
            silent: !soundEnabled,
            vibrate: vibrationEnabled ? CALL_VIBRATION_PATTERN : undefined,
            renotify: true,
            data: { url: '/' },
          };
          return reg.showNotification('Nova Corrida — Driver Mobilidade!', swNotifOptions);
        })
        .catch(() => {
          try {
            activeNotification = new Notification('Nova Corrida — Driver Mobilidade!', {
              body: bodyText,
              icon: '/pwa-192x192.png?v=7',
              tag: CALL_NOTIFICATION_TAG,
              requireInteraction: true,
            });
            activeNotification.onclick = () => {
              try {
                window.focus();
              } catch {
                // ignore
              }
              activeNotification?.close();
            };
          } catch {
            // ignore
          }
        });
    } else {
      try {
        activeNotification = new Notification('Nova Corrida — Driver Mobilidade!', {
          body: bodyText,
          icon: '/pwa-192x192.png?v=7',
          tag: CALL_NOTIFICATION_TAG,
          requireInteraction: true,
        });
        activeNotification.onclick = () => {
          try {
            window.focus();
          } catch {
            // ignore
          }
          activeNotification?.close();
        };
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Interrompe IMEDIATAMENTE toque sonoro, vibração e notificações em segundo plano.
 * Deve ser chamado sincronamente no clique de Aceitar ou Recusar antes de qualquer await.
 */
export function stopAllRideAlerts(): void {
  isAlertRunning = false;
  clearGestureRetry();

  if (alertInterval !== null) {
    window.clearInterval(alertInterval);
    alertInterval = null;
  }

  if (vibrationInterval !== null) {
    window.clearInterval(vibrationInterval);
    vibrationInterval = null;
  }

  if (customAudioEl) {
    try {
      customAudioEl.onended = null;
      customAudioEl.pause();
      customAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }

  try {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
    }
  } catch {
    // ignore
  }

  if (audioCtx && audioCtx.state === 'running') {
    void audioCtx.suspend().catch(() => {});
  }

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }

  if (activeNotification) {
    try {
      activeNotification.close();
    } catch {
      // ignore
    }
    activeNotification = null;
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.ready
      .then((reg) => reg.getNotifications({ tag: CALL_NOTIFICATION_TAG }))
      .then((list) => {
        list.forEach((n) => n.close());
      })
      .catch(() => {});
  }
}

export async function requestWakeLock(enable: boolean): Promise<boolean> {
  if (!('wakeLock' in navigator)) return false;
  try {
    if (enable) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      return true;
    } else if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
      return false;
    }
  } catch {
    return false;
  }
  return false;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}
