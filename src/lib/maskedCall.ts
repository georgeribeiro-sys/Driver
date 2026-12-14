import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import type { ActiveRideCall, MaskedCallTarget } from '../types';

export interface StartMaskedCallResponse {
  ok?: boolean;
  callId: string;
  target: MaskedCallTarget;
  callerRole: 'driver' | 'passenger';
  calleeLabel: string;
  status: 'chamando';
  startedAtMs: number;
  error?: string;
}

function createStaticFallbackCall(params: {
  target: MaskedCallTarget;
  callerRole: 'driver' | 'passenger';
}): StartMaskedCallResponse {
  const randomSuffix = Math.random().toString(36).slice(2, 8) || 'drv';
  return {
    ok: true,
    callId: `call_${Date.now()}_${randomSuffix}`,
    target: params.target,
    callerRole: params.callerRole,
    calleeLabel:
      params.target === 'central'
        ? 'Atendimento Central DRIVER'
        : params.callerRole === 'driver'
        ? 'Passageiro'
        : 'Motorista',
    status: 'chamando',
    startedAtMs: Date.now(),
  };
}

export async function startMaskedRideCall(params: {
  rideId: string;
  target: MaskedCallTarget;
  callerRole: 'driver' | 'passenger';
  callerUid: string;
}): Promise<ActiveRideCall> {
  let resolved: Partial<StartMaskedCallResponse> | null = null;

  try {
    const response = await fetch('/api/calls/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rideId: params.rideId,
        target: params.target,
        callerRole: params.callerRole,
      }),
    });

    const contentType = response.headers.get('content-type') || '';
    if (response.ok && contentType.includes('application/json')) {
      const parsed = (await response.json().catch(() => null)) as
        | Partial<StartMaskedCallResponse>
        | null;
      if (parsed?.callId && parsed?.calleeLabel) {
        resolved = parsed;
      }
    }
  } catch {
    // Fallback automático para hospedagem estática (Firebase Hosting)
  }

  const fallback = createStaticFallbackCall({
    target: params.target,
    callerRole: params.callerRole,
  });

  const nextCall: ActiveRideCall = {
    callId: resolved?.callId || fallback.callId,
    target: resolved?.target || fallback.target,
    callerRole: resolved?.callerRole || fallback.callerRole,
    callerUid: params.callerUid,
    calleeLabel: resolved?.calleeLabel || fallback.calleeLabel,
    status: 'chamando',
    startedAtMs:
      typeof resolved?.startedAtMs === 'number'
        ? resolved.startedAtMs
        : fallback.startedAtMs,
    connectedAtMs: null,
    endedAtMs: null,
  };

  await updateDoc(doc(db, 'rides', params.rideId), {
    activeCall: nextCall,
    updatedAt: serverTimestamp(),
  });

  return nextCall;
}

export async function answerMaskedRideCall(
  rideId: string,
  call: ActiveRideCall
): Promise<ActiveRideCall> {
  const updated: ActiveRideCall = {
    ...call,
    status: 'conectada',
    connectedAtMs: Date.now(),
    endedAtMs: null,
  };
  await updateDoc(doc(db, 'rides', rideId), {
    activeCall: updated,
    updatedAt: serverTimestamp(),
  });
  return updated;
}

export async function endMaskedRideCall(
  rideId: string,
  call: ActiveRideCall
): Promise<ActiveRideCall> {
  const updated: ActiveRideCall = {
    ...call,
    status: 'encerrada',
    endedAtMs: Date.now(),
  };
  await updateDoc(doc(db, 'rides', rideId), {
    activeCall: updated,
    updatedAt: serverTimestamp(),
  });
  return updated;
}
