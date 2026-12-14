import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  Camera,
  Copy,
  Download,
  Edit3,
  Loader2,
  MessageCircle,
  Mic,
  Plus,
  QrCode,
  Send,
  Square,
  Star,
  Trash2,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import { BRAND_NAME } from '../lib/brand';
import { lookupClientProfileByPhone } from '../lib/clientLookup';
import { buildWhatsAppUrl, formatCurrency } from '../lib/geo';
import { compressPhotoFile, getInitials } from '../lib/imageUtils';
import { generateQrDataUrl } from '../lib/pix';
import type { ClientProfile, ClientRecord, ReceiptRecord } from '../types';

interface ClientesTabProps {
  clients: ClientRecord[];
  receipts: ReceiptRecord[];
  driverUid: string | null;
  driverName: string;
  quickTemplates: string[];
  onSaveTemplates: (next: string[]) => void;
  onAddClient: (
    client: Omit<ClientRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  isAdminUser?: boolean;
  onUpdateClient?: (id: string, patch: Partial<ClientRecord>) => Promise<void>;
  onDeleteClient?: (id: string) => Promise<void>;
  onClearAllClients?: () => Promise<void>;
}

export const ClientesTab: React.FC<ClientesTabProps> = ({
  clients,
  receipts,
  driverUid,
  driverName,
  quickTemplates,
  onSaveTemplates,
  onAddClient,
  isAdminUser = false,
  onUpdateClient,
  onDeleteClient,
  onClearAllClients,
}) => {
  const [selectedClient, setSelectedClient] = useState<ClientRecord | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [matchedProfile, setMatchedProfile] = useState<ClientProfile | null>(null);
  const [notes, setNotes] = useState('');
  const [favOrigin, setFavOrigin] = useState('');
  const [favDest, setFavDest] = useState('');
  const [savingClient, setSavingClient] = useState(false);

  // Edição e limpeza total de clientes
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editFavOrigin, setEditFavOrigin] = useState('');
  const [editFavDest, setEditFavDest] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPhotoUrl, setEditPhotoUrl] = useState('');
  const [confirmClearClients, setConfirmClearClients] = useState(false);

  // Mensagens rápidas
  const [newTemplate, setNewTemplate] = useState('');

  // Gravador de voz para WhatsApp
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceUrl, setVoiceUrl] = useState('');
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [voiceError, setVoiceError] = useState('');
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);

  // Respostas Criadas por IA
  const [conversationInput, setConversationInput] = useState('');
  const [aiTone, setAiTone] = useState('cordial e objetivo');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiSuggestions, setAiSuggestions] = useState<
    Array<{ label: string; message: string }>
  >([]);
  const [isDictating, setIsDictating] = useState(false);

  // Modal de QR Code do Link do Passageiro (Geral ou Cliente Específico)
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrTargetClient, setQrTargetClient] = useState<{
    name: string;
    phone: string;
  } | null>(null);
  const [clientLinkQr, setClientLinkQr] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedInlineLink, setCopiedInlineLink] = useState(false);

  const buildAutoEntryLink = (target?: { name?: string; phone?: string } | null) => {
    const params = new URLSearchParams();
    if (driverUid) params.set('driver', driverUid);
    if (target?.name?.trim()) params.set('nome', target.name.trim());
    if (target?.phone?.trim()) params.set('tel', target.phone.trim());
    const qs = params.toString();
    return `${window.location.origin}/passageiro${qs ? `?${qs}` : ''}`;
  };

  const draftAutoEntryLink = buildAutoEntryLink(
    name.trim() || phone.trim() ? { name, phone } : null
  );
  const activeQrLink = buildAutoEntryLink(qrTargetClient);

  useEffect(() => {
    if (!showQrModal) return;
    void generateQrDataUrl(activeQrLink, 300).then(setClientLinkQr);
  }, [showQrModal, activeQrLink]);

  useEffect(() => {
    return () => {
      if (voiceStreamRef.current) {
        voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Busca automática por telefone com debounce de 400ms
  useEffect(() => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8) {
      setMatchedProfile(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void lookupClientProfileByPhone(phone, driverUid || undefined).then(
        (profile) => {
          if (cancelled) return;
          setMatchedProfile(profile);
          if (profile) {
            if (!name.trim()) setName(profile.name);
            if (!photoUrl && profile.photoUrl) setPhotoUrl(profile.photoUrl);
          }
        }
      );
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phone, driverUid]);

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) return;
    setSavingClient(true);
    try {
      const savedName = name.trim();
      const savedPhone = phone.trim();
      await onAddClient({
        ownerUid: driverUid || 'local',
        name: savedName,
        phone: savedPhone,
        ...(photoUrl ? { photoUrl } : {}),
        rating: matchedProfile?.rating ?? 5.0,
        registeredAtStr:
          matchedProfile?.registeredAtStr ||
          new Date().toLocaleDateString('pt-BR'),
        notes: notes.trim(),
        favoriteOrigin: favOrigin.trim(),
        favoriteDest: favDest.trim(),
        totalRides: matchedProfile?.totalRides ?? 0,
        totalSpent: 0,
        loyaltyPoints: 10,
        blockedByDriver: false,
      });
      setQrTargetClient({ name: savedName, phone: savedPhone });
      setName('');
      setPhone('');
      setPhotoUrl('');
      setMatchedProfile(null);
      setNotes('');
      setFavOrigin('');
      setFavDest('');
    } finally {
      setSavingClient(false);
    }
  };

  // Gravador de áudio (Voice Message)
  const handleToggleVoiceRecord = async () => {
    setVoiceError('');
    if (isRecordingVoice) {
      voiceRecorderRef.current?.stop();
      setIsRecordingVoice(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Seu navegador não suporta gravação de áudio.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      voiceRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (voiceUrl) URL.revokeObjectURL(voiceUrl);
        setVoiceBlob(blob);
        setVoiceUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
      };

      recorder.start();
      setIsRecordingVoice(true);
    } catch {
      setVoiceError('Permissão de microfone negada para gravar mensagem de voz.');
    }
  };

  const handleShareVoice = async () => {
    if (!voiceBlob) return;
    const ext = voiceBlob.type.includes('ogg') ? 'ogg' : 'webm';
    const file = new File([voiceBlob], `audio-driver-mobilidade.${ext}`, {
      type: voiceBlob.type || 'audio/webm',
    });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: `Mensagem de voz ${BRAND_NAME}`,
        files: [file],
      });
    } else {
      const a = document.createElement('a');
      a.href = voiceUrl;
      a.download = `audio-driver-mobilidade.${ext}`;
      a.click();
    }
  };

  // Ditado por voz para conversa da IA
  const handleDictateConversation = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown })
        .webkitSpeechRecognition;
    if (!SpeechRec) {
      setAiError('Ditado por voz não suportado neste navegador. Cole o texto abaixo.');
      return;
    }

    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    };
    rec.lang = 'pt-BR';
    rec.interimResults = false;
    setIsDictating(true);
    setAiError('');
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setConversationInput((prev) => (prev ? `${prev}\n${transcript}` : transcript));
      }
    };
    rec.onerror = () => setIsDictating(false);
    rec.onend = () => setIsDictating(false);
    rec.start();
  };

  const handleGenerateAiReplies = async () => {
    if (!conversationInput.trim()) return;
    setAiLoading(true);
    setAiError('');
    const passengerName = selectedClient?.name || 'Passageiro';
    const buildLocalSuggestions = () => [
      {
        label: 'Resposta rápida',
        message: `Olá ${passengerName}, recebi sua mensagem! Estou disponível para atender você pela ${BRAND_NAME}. Pode me confirmar o horário e o endereço de embarque?`,
      },
      {
        label: 'Confirmar valor e rota',
        message: `Perfeito, ${passengerName}. Vou calcular sua rota agora no app ${BRAND_NAME} e já te envio a estimativa exata e o link direto de solicitação.`,
      },
      {
        label: 'Atendimento cordial',
        message: `Olá ${passengerName}! Agradeço o contato. Assim que confirmar a partida, sigo para o ponto combinado com total segurança e recibo em PDF.`,
      },
    ];
    try {
      const clientContext = selectedClient
        ? `Nome: ${selectedClient.name}, Corridas: ${selectedClient.totalRides}, Rota comum: ${selectedClient.favoriteOrigin || '-'} -> ${selectedClient.favoriteDest || '-'}, Obs: ${selectedClient.notes || '-'}`
        : 'Cliente geral';

      const res = await fetch('/api/ai/reply-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationText: conversationInput,
          clientName: passengerName,
          clientContext,
          tone: aiTone,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        setAiSuggestions(buildLocalSuggestions());
        return;
      }
      const data = (await res.json()) as {
        suggestions?: Array<{ label: string; message: string }>;
        error?: string;
      };
      if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
        setAiSuggestions(data.suggestions);
      } else {
        setAiSuggestions(buildLocalSuggestions());
      }
    } catch {
      setAiSuggestions(buildLocalSuggestions());
    } finally {
      setAiLoading(false);
    }
  };

  const clientHistory = selectedClient
    ? receipts.filter(
        (r) =>
          r.clientPhone === selectedClient.phone ||
          r.clientName.toLowerCase() === selectedClient.name.toLowerCase()
      )
    : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start w-full max-w-full min-w-0">
      {/* Coluna 1: Cadastro e Lista de Clientes */}
      <div className="lg:col-span-5 space-y-5 w-full min-w-0">
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-zinc-950 dark:text-white">
                Link e QR Code do Passageiro
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                Entrada automática direta no app para pedir corrida com você
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setQrTargetClient(
                  selectedClient
                    ? { name: selectedClient.name, phone: selectedClient.phone }
                    : null
                );
                setShowQrModal(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white text-brand-crisp hover:bg-emerald-500 whitespace-nowrap shrink-0"
            >
              <QrCode className="h-4 w-4" />
              Abrir QR Code
            </button>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <input
              type="text"
              readOnly
              value={buildAutoEntryLink(
                selectedClient
                  ? { name: selectedClient.name, phone: selectedClient.phone }
                  : null
              )}
              className="w-full min-w-0 min-h-[38px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-2.5 font-mono text-[11px] text-zinc-900 dark:text-zinc-100"
            />
            <button
              type="button"
              onClick={async () => {
                const link = buildAutoEntryLink(
                  selectedClient
                    ? { name: selectedClient.name, phone: selectedClient.phone }
                    : null
                );
                await navigator.clipboard.writeText(link);
                setCopiedInlineLink(true);
                window.setTimeout(() => setCopiedInlineLink(false), 2000);
              }}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#18181B] px-3 text-xs font-semibold text-zinc-950 dark:text-white"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedInlineLink ? 'Copiado!' : 'Copiar'}
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleCreateClient(e)}
          className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-zinc-950 dark:text-white">
            <UserPlus className="h-4 w-4 text-zinc-950 dark:text-white shrink-0" />
            Cadastrar Novo Cliente
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full min-w-0">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome do cliente"
              className="w-full min-w-0 min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Telefone / WhatsApp ((00) 00000-0000)"
              className="w-full min-w-0 min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
          </div>
          {matchedProfile && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-[11px] text-emerald-900 dark:text-emerald-200">
              <Star className="h-3.5 w-3.5 text-amber-500 fill-current shrink-0" />
              <span className="truncate">
                Cliente encontrado: {matchedProfile.name} · Nota {Number(matchedProfile.rating || 5).toFixed(1)} · Cadastro {matchedProfile.registeredAtStr}
              </span>
            </div>
          )}
          <div className="flex items-center gap-3 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-2.5">
            {photoUrl ? (
              <img
                src={photoUrl}
                alt="Foto do cliente"
                className="h-12 w-12 rounded-full object-cover border border-emerald-500 shrink-0"
              />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-900 text-xs font-black text-white shrink-0">
                {getInitials(name || 'CL')}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-100">
                Foto do passageiro (opcional, até 400x400px)
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-zinc-950 dark:bg-white px-2.5 py-1 text-[11px] font-bold text-white dark:text-zinc-950">
                  <Camera className="h-3 w-3" />
                  Escolher Foto
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const dataUrl = await compressPhotoFile(file, 400, 0.78);
                        setPhotoUrl(dataUrl);
                      } catch {
                        // ignore invalid image
                      }
                    }}
                  />
                </label>
                {photoUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoUrl('')}
                    className="text-[11px] font-semibold text-red-600 dark:text-red-300"
                  >
                    Remover foto
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full min-w-0">
            <input
              type="text"
              value={favOrigin}
              onChange={(e) => setFavOrigin(e.target.value)}
              placeholder="Origem frequente"
              className="w-full min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
            <input
              type="text"
              value={favDest}
              onChange={(e) => setFavDest(e.target.value)}
              placeholder="Destino frequente"
              className="w-full min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
          </div>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Observações (ex: prefere ar ligado, pagamento Pix)"
            className="w-full min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="submit"
              disabled={savingClient}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Salvar Cliente
            </button>
            <button
              type="button"
              onClick={() => {
                setQrTargetClient(
                  name.trim() || phone.trim() ? { name, phone } : null
                );
                setShowQrModal(true);
              }}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 px-4 text-xs font-semibold text-emerald-700 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/50"
            >
              <QrCode className="h-4 w-4" />
              QR e Link Automático
            </button>
          </div>
          <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 py-2 space-y-1">
            <div className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
              Link automático deste cliente:
            </div>
            <div className="truncate font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
              {draftAutoEntryLink}
            </div>
          </div>
        </form>

        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
              Carteira de Clientes ({clients.length})
            </h3>
            {isAdminUser && clients.length > 0 && onClearAllClients && (
              <button
                type="button"
                onClick={() => setConfirmClearClients(true)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-red-300 dark:border-red-800 px-2.5 text-[11px] font-bold text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="h-3 w-3" />
                Limpar tudo
              </button>
            )}
          </div>

          {isAdminUser && confirmClearClients && onClearAllClients && (
            <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Excluir todos os clientes cadastrados?
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClearClients(false)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onClearAllClients();
                    setSelectedClient(null);
                    setConfirmClearClients(false);
                  }}
                  className="rounded-lg bg-red-600 px-2.5 py-1 font-bold text-white"
                >
                  Confirmar
                </button>
              </div>
            </div>
          )}

          {clients.length === 0 ? (
            <p className="text-xs text-zinc-600 dark:text-zinc-200">Nenhum cliente cadastrado ainda.</p>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {clients.map((c) => (
                <div
                  key={c.id}
                  onClick={() => setSelectedClient(c)}
                  className={`flex cursor-pointer items-center justify-between gap-2 py-3 px-2 rounded-xl transition-colors ${
                    selectedClient?.id === c.id
                      ? 'bg-zinc-100 dark:bg-zinc-800'
                      : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {c.photoUrl ? (
                      <img
                        src={c.photoUrl}
                        alt={c.name}
                        className="h-10 w-10 rounded-full object-cover border border-zinc-300 dark:border-zinc-700 shrink-0"
                      />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-900 text-xs font-black text-white shrink-0">
                        {getInitials(c.name)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-white">
                        <span className="truncate">{c.name}</span>
                        {c.blockedByDriver && (
                          <span className="text-[11px] font-semibold text-red-600 dark:text-red-300">
                            (Bloqueado)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-200 tabular-nums truncate">
                        {c.phone} · {c.loyaltyPoints} pts
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedClient(c);
                        setQrTargetClient({ name: c.name, phone: c.phone });
                        setShowQrModal(true);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                      title={`QR Code e Link automático de ${c.name}`}
                      aria-label={`QR Code de ${c.name}`}
                    >
                      <QrCode className="h-3.5 w-3.5" />
                    </button>
                    {isAdminUser && c.id && onUpdateClient && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingClient(c);
                          setEditName(c.name);
                          setEditPhone(c.phone);
                          setEditFavOrigin(c.favoriteOrigin || '');
                          setEditFavDest(c.favoriteDest || '');
                          setEditNotes(c.notes || '');
                          setEditPhotoUrl(c.photoUrl || '');
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                        aria-label="Editar cliente"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <a
                      href={buildWhatsAppUrl(c.phone, `Olá ${c.name}, tudo bem?`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white"
                      aria-label="WhatsApp do cliente"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                    </a>
                    {isAdminUser && c.id && onDeleteClient && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onDeleteClient(c.id!);
                          if (selectedClient?.id === c.id) setSelectedClient(null);
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-500 dark:text-zinc-300 hover:text-red-600"
                        aria-label="Excluir cliente"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Coluna 2: Extrato, Gravador de Voz, Mensagens Rápidas e Respostas por IA */}
      <div className="lg:col-span-7 space-y-5 w-full min-w-0">
        {selectedClient && (
          <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-3 min-w-0">
                {selectedClient.photoUrl ? (
                  <img
                    src={selectedClient.photoUrl}
                    alt={selectedClient.name}
                    className="h-12 w-12 rounded-full object-cover border border-emerald-500 shrink-0"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-900 text-xs font-black text-white shrink-0">
                    {getInitials(selectedClient.name)}
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-zinc-950 dark:text-white break-words">
                    Extrato de {selectedClient.name}
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                    {selectedClient.notes || 'Sem observações'} · {clientHistory.length} corridas encontradas
                    {selectedClient.registeredAtStr ? ` · Cadastro: ${selectedClient.registeredAtStr}` : ''}
                  </p>
                </div>
              </div>
              {isAdminUser && selectedClient.id && onUpdateClient && (
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateClient(selectedClient.id!, {
                      blockedByDriver: !selectedClient.blockedByDriver,
                    })
                  }
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shrink-0 ${
                    selectedClient.blockedByDriver
                      ? 'bg-emerald-600 text-white text-brand-crisp'
                      : 'border border-red-300 dark:border-red-800 text-red-600 dark:text-red-300'
                  }`}
                >
                  <Ban className="h-3.5 w-3.5" />
                  {selectedClient.blockedByDriver
                    ? 'Desbloquear Cliente'
                    : 'Bloquear para Mim'}
                </button>
              )}
            </div>

            {clientHistory.length > 0 && (
              <div className="max-h-40 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800 text-xs">
                {clientHistory.map((h) => (
                  <div key={h.id} className="flex justify-between gap-2 py-2 min-w-0">
                    <span className="truncate min-w-0 text-zinc-800 dark:text-zinc-100">
                      {h.dateStr} · {h.originAddress} → {h.destAddress}
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-300 tabular-nums shrink-0">
                      {formatCurrency(h.fare)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Respostas Criadas por IA */}
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Bot className="h-5 w-5 text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                  Respostas Criadas por IA
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                  Cole a conversa do WhatsApp ou dite por voz para gerar respostas com contexto
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDictateConversation}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold shrink-0 ${
                isDictating
                  ? 'bg-red-600 text-white text-brand-crisp'
                  : 'bg-[#F6F6F6] dark:bg-[#18181B] border border-transparent dark:border-zinc-700 text-zinc-800 dark:text-zinc-100'
              }`}
            >
              <Mic className="h-3.5 w-3.5" />
              {isDictating ? 'Ouvindo...' : 'Ditar por Voz'}
            </button>
          </div>

          <textarea
            rows={3}
            value={conversationInput}
            onChange={(e) => setConversationInput(e.target.value)}
            placeholder="Ex: Oi motorista, você consegue me pegar às 07h30 no metrô para ir ao aeroporto? Quanto fica?"
            className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
          />

          <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
            <select
              value={aiTone}
              onChange={(e) => setAiTone(e.target.value)}
              className="w-full sm:w-auto min-w-0 min-h-[42px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            >
              <option value="cordial e objetivo">Tom cordial e objetivo</option>
              <option value="executivo formal">Tom executivo formal</option>
              <option value="amigável e próximo">Tom amigável e próximo</option>
            </select>
            <button
              type="button"
              disabled={aiLoading || !conversationInput.trim()}
              onClick={() => void handleGenerateAiReplies()}
              className="inline-flex min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50"
            >
              {aiLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Bot className="h-4 w-4" />
              )}
              Gerar Respostas com IA
            </button>
          </div>

          {aiError && (
            <p className="text-xs text-red-600 dark:text-red-300 break-words">{aiError}</p>
          )}

          {aiSuggestions.length > 0 && (
            <div className="space-y-2.5 pt-2">
              {aiSuggestions.map((s, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 space-y-2 min-w-0"
                >
                  <div className="text-xs font-bold text-zinc-950 dark:text-white break-words">
                    {s.label}
                  </div>
                  <p className="text-xs text-zinc-800 dark:text-zinc-200 break-words">{s.message}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={buildWhatsAppUrl(selectedClient?.phone || '', s.message)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[11px] font-semibold text-white text-brand-crisp"
                    >
                      <Send className="h-3 w-3" />
                      Enviar no WhatsApp
                    </a>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(s.message)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#E5E7EB] dark:border-zinc-700 px-3 text-[11px] font-medium text-zinc-900 dark:text-zinc-100"
                    >
                      <Copy className="h-3 w-3" />
                      Copiar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Gravador de Mensagens de Voz para WhatsApp */}
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Volume2 className="h-4 w-4 text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                  Gravador de Mensagem de Voz
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
                  Grave um áudio rápido e envie no WhatsApp do cliente
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleVoiceRecord()}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-semibold text-white text-brand-crisp shrink-0 ${
                isRecordingVoice
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {isRecordingVoice ? (
                <>
                  <Square className="h-3.5 w-3.5" />
                  Parar Gravação
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  Gravar Áudio
                </>
              )}
            </button>
          </div>

          {voiceError && <p className="text-xs text-red-600 dark:text-red-300 break-words">{voiceError}</p>}

          {voiceUrl && (
            <div className="flex flex-col sm:flex-row items-center gap-3 w-full min-w-0 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
              <audio controls src={voiceUrl} className="w-full max-w-full min-w-0 h-10" />
              <button
                type="button"
                onClick={() => void handleShareVoice()}
                className="inline-flex min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white text-brand-crisp whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Compartilhar Áudio
              </button>
            </div>
          )}
        </div>

        {/* Mensagens Rápidas Prontas */}
        <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
            Mensagens Rápidas para WhatsApp
          </h3>

          <div className="flex gap-2 min-w-0">
            <input
              type="text"
              value={newTemplate}
              onChange={(e) => setNewTemplate(e.target.value)}
              placeholder="Adicionar nova mensagem rápida..."
              className="w-full min-w-0 min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400"
            />
            <button
              type="button"
              onClick={() => {
                if (!newTemplate.trim()) return;
                onSaveTemplates([...quickTemplates, newTemplate.trim()]);
                setNewTemplate('');
              }}
              className="min-h-[40px] rounded-xl bg-zinc-950 dark:bg-white px-4 text-xs font-semibold text-white dark:text-zinc-950 whitespace-nowrap shrink-0"
            >
              Adicionar
            </button>
          </div>

          <div className="space-y-2">
            {quickTemplates.map((tpl, i) => (
              <div
                key={i}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3 text-xs min-w-0"
              >
                <span className="text-zinc-800 dark:text-zinc-100 break-words min-w-0">{tpl}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={buildWhatsAppUrl(selectedClient?.phone || '', tpl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white text-brand-crisp"
                  >
                    <Send className="h-3 w-3" />
                    Enviar
                  </a>
                  <button
                    type="button"
                    onClick={() =>
                      onSaveTemplates(quickTemplates.filter((_, idx) => idx !== i))
                    }
                    className="p-1.5 text-zinc-500 dark:text-zinc-300 hover:text-red-600"
                    aria-label="Remover mensagem"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Modal de QR Code do Passageiro */}
      {showQrModal && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-3 sm:p-4 backdrop-blur-sm overscroll-contain"
          onClick={() => setShowQrModal(false)}
        >
          <div
            className="w-full max-w-sm max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 sm:p-6 text-center space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-zinc-900 dark:text-white truncate">
                {qrTargetClient?.name
                  ? `QR Code · ${qrTargetClient.name}`
                  : 'QR Code para Passageiros'}
              </h3>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="p-2 text-zinc-600 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg"
                aria-label="Fechar QR Code"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {qrTargetClient && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setQrTargetClient(null)}
                  className="rounded-lg border border-[#E5E7EB] dark:border-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Usar link geral sem nome
                </button>
              </div>
            )}

            <p className="text-xs text-zinc-600 dark:text-zinc-200">
              {qrTargetClient?.name
                ? `Ao ler este QR Code ou abrir o link, ${qrTargetClient.name} entra automaticamente com nome e telefone preenchidos.`
                : `Imprima para deixar no veículo ou envie o link para o cliente pedir corrida direto com ${driverName}.`}
            </p>

            {clientLinkQr && (
              <img
                src={clientLinkQr}
                alt={`QR Code Link Passageiro ${BRAND_NAME}`}
                className="mx-auto h-52 w-52 sm:h-56 sm:w-56 rounded-2xl border border-zinc-200 bg-white p-2"
              />
            )}

            <input
              type="text"
              readOnly
              value={activeQrLink}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 py-2 font-mono text-[11px] text-zinc-950 dark:text-white"
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(activeQrLink);
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 2000);
                }}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#18181B] text-xs font-semibold text-zinc-950 dark:text-white"
              >
                <Copy className="h-3.5 w-3.5" />
                {copiedLink ? 'Copiado!' : 'Copiar Link'}
              </button>
              <a
                href={buildWhatsAppUrl(
                  qrTargetClient?.phone || selectedClient?.phone || '',
                  `Entre direto na ${BRAND_NAME} pelo seu link automático: ${activeQrLink}`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-semibold text-white text-brand-crisp"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Enviar Link
              </a>
            </div>

            {clientLinkQr && (
              <a
                href={clientLinkQr}
                download={`qrcode-driver-mobilidade-${(qrTargetClient?.name || 'passageiro')
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')}.png`}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Baixar Imagem do QR Code
              </a>
            )}

            <button
              type="button"
              onClick={() => setShowQrModal(false)}
              className="min-h-[42px] w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-xs font-bold text-zinc-800 dark:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {isAdminUser && editingClient && editingClient.id && onUpdateClient && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setEditingClient(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">
                Editar Cliente
              </h3>
              <button
                type="button"
                onClick={() => setEditingClient(null)}
                className="p-1 text-zinc-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center gap-3">
              {editPhotoUrl ? (
                <img
                  src={editPhotoUrl}
                  alt={editName}
                  className="h-12 w-12 rounded-full object-cover border border-emerald-500 shrink-0"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-900 text-xs font-black text-white shrink-0">
                  {getInitials(editName)}
                </div>
              )}
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-zinc-950 dark:bg-white px-3 py-1.5 text-[11px] font-bold text-white dark:text-zinc-950">
                <Camera className="h-3.5 w-3.5" />
                Trocar Foto
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const dataUrl = await compressPhotoFile(file, 400, 0.78);
                    setEditPhotoUrl(dataUrl);
                  }}
                />
              </label>
            </div>
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Nome"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="tel"
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              placeholder="Telefone"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editFavOrigin}
              onChange={(e) => setEditFavOrigin(e.target.value)}
              placeholder="Origem frequente"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editFavDest}
              onChange={(e) => setEditFavDest(e.target.value)}
              placeholder="Destino frequente"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <input
              type="text"
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Observações"
              className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3 text-xs text-zinc-950 dark:text-white"
            />
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingClient(null)}
                className="min-h-[40px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const patch: Partial<ClientRecord> = {
                    name: editName.trim() || editingClient.name,
                    phone: editPhone.trim() || editingClient.phone,
                    favoriteOrigin: editFavOrigin.trim(),
                    favoriteDest: editFavDest.trim(),
                    notes: editNotes.trim(),
                    ...(editPhotoUrl ? { photoUrl: editPhotoUrl } : {}),
                  };
                  await onUpdateClient(editingClient.id!, patch);
                  setSelectedClient((prev) =>
                    prev && prev.id === editingClient.id ? { ...prev, ...patch } : prev
                  );
                  setEditingClient(null);
                }}
                className="min-h-[40px] rounded-xl bg-emerald-600 text-xs font-bold text-white"
              >
                Salvar Alterações
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
