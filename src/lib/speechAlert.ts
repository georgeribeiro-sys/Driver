let lastSpokenKey = '';
let lastSpokenAt = 0;

export function speakPtBr(text: string, dedupKey?: string, minIntervalMs = 4500): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  const now = Date.now();
  if (dedupKey && dedupKey === lastSpokenKey && now - lastSpokenAt < minIntervalMs) {
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pt-BR';
    utterance.rate = 1.03;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const ptVoice =
      voices.find((v) => v.lang.toLowerCase() === 'pt-br') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
    if (ptVoice) {
      utterance.voice = ptVoice;
    }

    window.speechSynthesis.speak(utterance);
    if (dedupKey) {
      lastSpokenKey = dedupKey;
      lastSpokenAt = now;
    }
    return true;
  } catch {
    return false;
  }
}

export function announceArrivalBelongings(rideId: string): boolean {
  return speakPtBr(
    'Atenção passageiro, estamos chegando ao destino. Por favor, verifique seus pertences antes de desembarcar.',
    `belongings-${rideId}`,
    60000
  );
}

export function announceExtraStopAlert(type: 'add_stop' | 'change_dest', address: string): boolean {
  const actionLabel =
    type === 'change_dest'
      ? `Alteração de destino solicitada para ${address}`
      : `Parada extra solicitada em ${address}`;
  return speakPtBr(
    `${actionLabel}. Você tem 30 segundos para aceitar ou recusar na tela.`,
    `stop-${type}-${address}`,
    12000
  );
}

export function announceTransferReminder(creditorName: string, amount: number, hoursLeft: number): boolean {
  const formatted = amount.toFixed(2).replace('.', ',');
  return speakPtBr(
    `Lembrete de repasse: você possui ${formatted} reais pendentes para transferir a ${creditorName}. Restam aproximadamente ${Math.max(1, Math.round(hoursLeft))} horas antes do bloqueio automático.`,
    `repasse-${creditorName}-${Math.floor(hoursLeft / 3)}`,
    30000
  );
}
