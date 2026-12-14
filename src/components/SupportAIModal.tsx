import React, { useEffect, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bot,
  Headset,
  Loader2,
  MessageSquarePlus,
  Send,
  User,
  X,
} from 'lucide-react';
import { BRAND_EMBLEM_URL, BRAND_NAME, sanitizeBrandText } from '../lib/brand';
import { OFFICIAL_FAQ_100 } from '../lib/faqBase';
import { db, translateFriendlyError } from '../lib/firebase';
import type { CentralSettings, CentralTicket, CentralTicketMessage } from '../types';

interface SupportAIModalProps {
  open: boolean;
  onClose: () => void;
  settings: CentralSettings;
  defaultRole?: 'driver' | 'passenger';
  user?: FirebaseUser | null;
  userName?: string;
  userPhone?: string;
}

interface ChatItem {
  sender: 'user' | 'assistant';
  text: string;
}

const DRIVER_QUICK_CHIPS = [
  'Como faço para me cadastrar como motorista?',
  'Como funciona a vistoria do veículo por IA?',
  'Como funciona o repasse em 24h entre motoristas?',
  'Como funciona o Modo Economia em tela cheia?',
];

const PASSENGER_QUICK_CHIPS = [
  'Como peço uma corrida?',
  'Onde vejo meu código de embarque de 4 dígitos?',
  'Posso adicionar parada extra durante a viagem?',
  'Como funciona a pendência de 1 corrida?',
];

function renderFormattedText(text: string): React.ReactNode {
  const safeText = sanitizeBrandText(text);
  const lines = safeText.split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <React.Fragment key={lineIdx}>
        {parts.map((part, partIdx) => {
          if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return (
              <strong key={partIdx} className="font-bold">
                {part.slice(2, -2)}
              </strong>
            );
          }
          return <React.Fragment key={partIdx}>{part}</React.Fragment>;
        })}
        {lineIdx < lines.length - 1 && <br />}
      </React.Fragment>
    );
  });
}

export const SupportAIModal: React.FC<SupportAIModalProps> = ({
  open,
  onClose,
  settings,
  defaultRole = 'driver',
  user = null,
  userName = '',
  userPhone = '',
}) => {
  const [activeTab, setActiveTab] = useState<'ai' | 'central'>('ai');
  const [role, setRole] = useState<'driver' | 'passenger'>(defaultRole);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      sender: 'assistant',
      text: `Olá! Sou o Assistente Virtual Oficial do **${BRAND_NAME}**. Posso ajudar com cadastro, vistoria por IA, código de embarque, tarifas, paradas, repasses 24h e segurança. Se precisar falar com um atendente humano, acesse a aba **Falar com a Central** acima.`,
    },
  ]);

  // Estado do Atendimento Interno (Tickets)
  const [tickets, setTickets] = useState<CentralTicket[]>([]);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketText, setTicketText] = useState('');
  const [ticketReplyMap, setTicketReplyMap] = useState<Record<string, string>>({});
  const [sendingTicket, setSendingTicket] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setRole(defaultRole);
    }
  }, [open, defaultRole]);

  useEffect(() => {
    if (!open || !user?.uid) {
      setTickets([]);
      return;
    }
    const q = query(
      collection(db, 'centralTickets'),
      where('ownerUid', '==', user.uid),
      limit(15)
    );
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as CentralTicket), id: d.id }))
          .sort((a, b) => {
            const aT = (a.updatedAt as { seconds?: number } | undefined)?.seconds || 0;
            const bT = (b.updatedAt as { seconds?: number } | undefined)?.seconds || 0;
            return bT - aT;
          });
        setTickets(list);
      },
      () => {}
    );
  }, [open, user?.uid]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || !open || activeTab !== 'ai') return;
    window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [open, activeTab, messages.length, loading]);

  if (!open) return null;

  const findLocalFaqReply = (queryText: string): string => {
    const normalize = (value: string) =>
      value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ');

    const tokens = normalize(queryText)
      .split(/\s+/)
      .filter((w) => w.length >= 3);

    const pool = [
      ...(Array.isArray(settings.aiFaq) ? settings.aiFaq : []),
      ...OFFICIAL_FAQ_100,
    ];

    let bestScore = 0;
    let bestAnswer = '';

    for (const item of pool) {
      const qNorm = normalize(`${item.question || ''} ${item.answer || ''}`);
      if (!qNorm.trim()) continue;
      let score = 0;
      for (const token of tokens) {
        if (qNorm.includes(token)) {
          score += normalize(item.question || '').includes(token) ? 3 : 1;
        }
      }
      if (score > bestScore && item.answer) {
        bestScore = score;
        bestAnswer = item.answer;
      }
    }

    if (bestScore >= 3 && bestAnswer) {
      return sanitizeBrandText(bestAnswer);
    }

    return `Recebi sua dúvida sobre **${BRAND_NAME}**. No momento o atendimento por IA online está em modo estático; abra a aba **Falar com a Central** aqui em cima para enviar sua mensagem diretamente à equipe da Central ${BRAND_NAME}.`;
  };

  const sendMessageText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || loading) return;

    const historyBeforeSend = messages.slice(-16);
    const nextHistory: ChatItem[] = [...messages, { sender: 'user', text }];
    setMessages(nextHistory);
    setInput('');
    setErrorMsg('');
    setLoading(true);

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          role,
          history: historyBeforeSend,
          customInstructions: settings.aiInstructions,
          faq: settings.aiFaq,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        setMessages((prev) => [
          ...prev,
          { sender: 'assistant', text: findLocalFaqReply(text) },
        ]);
        return;
      }
      const data = (await res.json()) as { reply?: string; error?: string };
      if (!data.reply) {
        setMessages((prev) => [
          ...prev,
          { sender: 'assistant', text: findLocalFaqReply(text) },
        ]);
        return;
      }
      setMessages((prev) => [
        ...prev,
        { sender: 'assistant', text: sanitizeBrandText(data.reply!) },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { sender: 'assistant', text: findLocalFaqReply(text) },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendMessageText(input);
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid) {
      setErrorMsg('Aguarde a conexão da sua sessão para abrir um atendimento interno.');
      return;
    }
    const cleanSubj = ticketSubject.trim() || 'Atendimento Central Driver';
    const cleanMsg = ticketText.trim();
    if (!cleanMsg) return;

    setSendingTicket(true);
    setErrorMsg('');
    try {
      const firstMsg: CentralTicketMessage = {
        id: `m-${Date.now()}`,
        senderUid: user.uid,
        senderRole: 'user',
        senderName: userName || user.displayName || (role === 'driver' ? 'Motorista' : 'Passageiro'),
        text: cleanMsg,
        createdAtStr: new Date().toLocaleString('pt-BR'),
      };
      await addDoc(collection(db, 'centralTickets'), {
        ownerUid: user.uid,
        userRole: role,
        userName: userName || user.displayName || (role === 'driver' ? 'Motorista' : 'Passageiro'),
        ...(userPhone ? { userPhone } : {}),
        subject: cleanSubj.slice(0, 140),
        status: 'aberto',
        messages: [firstMsg],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTicketSubject('');
      setTicketText('');
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setSendingTicket(false);
    }
  };

  const handleReplyTicket = async (ticket: CentralTicket) => {
    if (!ticket.id || !user?.uid) return;
    const msgTxt = (ticketReplyMap[ticket.id] || '').trim();
    if (!msgTxt) return;
    setSendingTicket(true);
    try {
      const nextMsg: CentralTicketMessage = {
        id: `m-${Date.now()}`,
        senderUid: user.uid,
        senderRole: 'user',
        senderName: userName || user.displayName || 'Usuário',
        text: msgTxt,
        createdAtStr: new Date().toLocaleString('pt-BR'),
      };
      await updateDoc(doc(db, 'centralTickets', ticket.id), {
        status: 'aberto',
        messages: [...(ticket.messages || []), nextMsg].slice(-100),
        updatedAt: serverTimestamp(),
      });
      setTicketReplyMap((prev) => ({ ...prev, [ticket.id!]: '' }));
    } catch (err) {
      setErrorMsg(translateFriendlyError(err));
    } finally {
      setSendingTicket(false);
    }
  };

  const quickChips =
    role === 'passenger'
      ? PASSENGER_QUICK_CHIPS
      : settings.aiFaq.length > 0
      ? [
          ...DRIVER_QUICK_CHIPS.slice(0, 2),
          ...settings.aiFaq.slice(0, 2).map((f) => f.question),
        ]
      : DRIVER_QUICK_CHIPS;

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4 backdrop-blur-sm overscroll-contain"
      onClick={onClose}
    >
      <div
        className="flex h-[88dvh] max-h-[88dvh] sm:max-h-[650px] w-full max-w-lg min-w-0 flex-col rounded-t-3xl sm:rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] shadow-2xl overflow-hidden overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#E5E7EB] dark:border-zinc-700 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={BRAND_EMBLEM_URL}
              alt={`Escudo oficial ${BRAND_NAME}`}
              referrerPolicy="no-referrer"
              className="h-10 w-10 shrink-0 rounded-full object-cover border border-[#D61F1F]/70 bg-black"
            />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-zinc-950 dark:text-white truncate">
                Atendimento {BRAND_NAME}
              </h3>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-200 truncate">
                Suporte IA e Atendimento Interno da Central
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 px-2.5 text-xs font-bold text-zinc-700 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-[#18181B]"
            aria-label="Fechar atendimento"
          >
            <X className="h-4 w-4" />
            <span className="hidden min-[360px]:inline">Fechar</span>
          </button>
        </div>

        {/* Abas IA vs Atendimento Humano Interno (zero telefone exposto) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] dark:border-zinc-700 px-4 py-2.5">
          <div className="flex items-center gap-1 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-1 border border-[#E5E7EB] dark:border-zinc-700">
            <button
              type="button"
              onClick={() => setActiveTab('ai')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                activeTab === 'ai'
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-zinc-700 dark:text-zinc-200'
              }`}
            >
              <Bot className="h-3.5 w-3.5 text-emerald-500" />
              Assistente IA
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('central')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                activeTab === 'central'
                  ? 'bg-[#D61F1F] text-white shadow-sm'
                  : 'text-zinc-700 dark:text-zinc-200'
              }`}
            >
              <Headset className="h-3.5 w-3.5" />
              Falar com a Central
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-1 border border-[#E5E7EB] dark:border-zinc-700">
            <button
              type="button"
              onClick={() => setRole('driver')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                role === 'driver'
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-700 dark:text-zinc-200'
              }`}
            >
              Motorista
            </button>
            <button
              type="button"
              onClick={() => setRole('passenger')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                role === 'passenger'
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-700 dark:text-zinc-200'
              }`}
            >
              Passageiro
            </button>
          </div>
        </div>

        {activeTab === 'ai' ? (
          <>
            <div
              ref={chatScrollRef}
              className="flex-1 overflow-y-auto space-y-3 p-4 sm:p-5 scroll-smooth"
            >
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-2.5 ${
                    m.sender === 'user' ? 'flex-row-reverse' : ''
                  }`}
                >
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                      m.sender === 'user'
                        ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                        : 'bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-700 dark:text-zinc-200'
                    }`}
                  >
                    {m.sender === 'user' ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                  </div>
                  <div
                    className={`max-w-[82%] min-w-0 break-words rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.sender === 'user'
                        ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                        : 'bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100'
                    }`}
                  >
                    {renderFormattedText(m.text)}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-200">
                  <Loader2 className="h-4 w-4 animate-spin text-zinc-950 dark:text-white" />
                  Consultando base oficial de conhecimento Driver...
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                  {errorMsg}
                </div>
              )}
            </div>

            {quickChips.length > 0 && (
              <div className="flex gap-2 overflow-x-auto border-t border-[#E5E7EB] dark:border-zinc-700 px-4 sm:px-5 py-2.5">
                {quickChips.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={loading}
                    onClick={() => void sendMessageText(q)}
                    className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#18181B] px-3 py-1.5 text-xs text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSend(e)}
              className="flex items-center gap-2 border-t border-[#E5E7EB] dark:border-zinc-700 p-4 pb-safe"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  role === 'passenger'
                    ? 'Pergunte sobre corridas, embarque, paradas ou recibo...'
                    : 'Pergunte sobre CNH, vistoria IA, pedágio, repasse 24h...'
                }
                className="w-full min-h-[44px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:border-zinc-950 dark:focus:border-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-zinc-950 dark:bg-white px-4 text-white dark:text-zinc-950 hover:opacity-90 disabled:opacity-50 transition-opacity shrink-0"
                aria-label="Enviar mensagem"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              Atendimento direto e privado com a equipe da Central dentro do aplicativo. Suas mensagens são respondidas diretamente no painel abaixo.
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <form
              onSubmit={(e) => void handleCreateTicket(e)}
              className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 space-y-2.5"
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900 dark:text-white">
                <MessageSquarePlus className="h-4 w-4 text-[#D61F1F]" />
                Abrir novo atendimento interno
              </div>
              <input
                type="text"
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Assunto (ex: Objeto esquecido, repasse, aprovação)"
                className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 text-xs text-zinc-950 dark:text-white"
              />
              <textarea
                rows={2}
                value={ticketText}
                onChange={(e) => setTicketText(e.target.value)}
                placeholder="Descreva sua solicitação para a equipe da Central..."
                className="w-full rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-3 text-xs text-zinc-950 dark:text-white"
              />
              <button
                type="submit"
                disabled={sendingTicket || !ticketText.trim()}
                className="min-h-[42px] w-full rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {sendingTicket ? 'Enviando...' : 'Enviar para a Central'}
              </button>
            </form>

            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-300">
                Seus atendimentos ({tickets.length})
              </div>
              {tickets.length === 0 ? (
                <p className="text-xs text-zinc-600 dark:text-zinc-300">
                  Você ainda não abriu chamados internos com a Central.
                </p>
              ) : (
                tickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-zinc-950 dark:text-white truncate">
                        {t.subject}
                      </span>
                      <span
                        className={`rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase ${
                          t.status === 'respondido'
                            ? 'bg-emerald-600 text-white'
                            : t.status === 'encerrado'
                            ? 'bg-zinc-600 text-white'
                            : 'bg-amber-500 text-zinc-950'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {(t.messages || []).map((msg) => (
                        <div
                          key={msg.id}
                          className={`rounded-xl px-3 py-2 text-xs ${
                            msg.senderRole === 'adm'
                              ? 'bg-emerald-600/15 border border-emerald-500/30 text-zinc-900 dark:text-emerald-100'
                              : 'bg-white dark:bg-[#121214] text-zinc-800 dark:text-zinc-200'
                          }`}
                        >
                          <div className="text-[10px] font-bold opacity-75">
                            {msg.senderRole === 'adm' ? 'Central Driver' : msg.senderName} ·{' '}
                            {msg.createdAtStr}
                          </div>
                          <div>{msg.text}</div>
                        </div>
                      ))}
                    </div>
                    {t.id && t.status !== 'encerrado' && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={ticketReplyMap[t.id] || ''}
                          onChange={(e) =>
                            setTicketReplyMap((prev) => ({ ...prev, [t.id!]: e.target.value }))
                          }
                          placeholder="Responder neste chamado..."
                          className="w-full min-h-[38px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 text-xs text-zinc-950 dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={sendingTicket || !(ticketReplyMap[t.id] || '').trim()}
                          onClick={() => void handleReplyTicket(t)}
                          className="min-h-[38px] rounded-xl bg-zinc-950 dark:bg-white px-3 text-xs font-bold text-white dark:text-zinc-950 disabled:opacity-50"
                        >
                          Enviar
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
