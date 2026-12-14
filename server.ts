import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';
import type {Request, Response} from 'express';
import {OFFICIAL_FAQ_100} from './src/lib/faqBase.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function stripSensitiveCentralInfo(text: string): string {
  if (!text) return '';
  let clean = text
    .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9\s*)?\d{4}[-\s.]\d{4}/g, '[atendimento interno no app]')
    .replace(/https?:\/\/(?:wa\.me|api\.whatsapp\.com)\/[^\s)]+/gi, '[atendimento interno no app]')
    .replace(/tel:[+\d\s()-]+/gi, '[atendimento interno no app]');

  const envNumber = (process.env.CENTRAL_WHATSAPP_NUMBER || '').replace(/\D/g, '');
  if (envNumber.length >= 8) {
    const escaped = envNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    clean = clean.replace(new RegExp(escaped, 'gi'), '[atendimento interno no app]');
    const local8 = envNumber.slice(-8);
    if (local8.length === 8) {
      clean = clean.replace(
        new RegExp(`${local8.slice(0, 4)}[-\\s.]?${local8.slice(4)}`, 'gi'),
        '[atendimento interno no app]'
      );
    }
  }
  return clean;
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxAttempts = 3
) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
  throw lastError;
}

const OFFICIAL_AI_TRAINING_BASE = `# PAPEL E OBJETIVO
Você é o Assistente Virtual Oficial da plataforma **Driver** de mobilidade urbana particular. Seu objetivo é atender, orientar cadastros, tirar dúvidas e dar suporte operacional e de segurança para **Motoristas Parceiros** e **Passageiros**, mantendo um tom profissional, ágil, cordial, claro e focado na segurança de ambos.

# REGRA INVIOLÁVEL DE ATENDIMENTO INTERNO (SEGURANÇA)
- Todo suporte humano e atendimento com a Central acontece **exclusivamente dentro do aplicativo** pelo chat interno (**Falar com a Central / Ticket Interno**) ou pelo próprio Assistente IA.
- **JAMAIS** informe, confirme, sugira ou cite números de telefone ou WhatsApp da Central em qualquer resposta.

# REGRAS DE NEGÓCIO OFICIAIS DO DRIVER
1. **Cadastro e Vistoria de Motoristas (aba Ao Vivo):**
   - CNH Categoria B (ou superior) dentro da validade com observação **EAR** obrigatória e data de validade informada.
   - CRLV vigente dentro da validade com data de validade informada.
   - Selfie real tirada na hora pela câmera (não aceita foto da galeria).
   - **Vistoria do Veículo por IA ao vivo** na câmera (frente, lateral, placa e interior) avaliada automaticamente antes da aprovação do ADM.
   - **Não exigimos certidão de antecedentes criminais** e **não gravamos vídeo/áudio contínuo das corridas**.
   - Se CNH ou CRLV estiver a <= 30 dias do vencimento, há alertas a cada 2 dias; se vencer, o acesso fica bloqueado até renovação.

2. **Tempo Real, Embarque Leve e Chamada com Foto Ampliada:**
   - Card de chamada mostra foto ampliada do passageiro (com fallback de iniciais), nome, nota média e data de cadastro.
   - Aceite instantâneo no primeiro clique e chat em tempo real com rolagem automática.
   - Embarque leve via código numérico de 4 dígitos exibido ao passageiro, confirmação pelos últimos 4 dígitos do celular cadastrado ou botão contingencial **Iniciar sem código**.

3. **Cálculo de Corridas, Paradas Extras, Tempo Parado e Pedágio:**
   - Fórmula: Taxa de embarque + (Distância km × R$/km) + ((Tempo deslocamento + Tempo parado com corrida aberta) × R$/min), respeitando a tarifa mínima.
   - Parada extra ou troca de destino solicitada em corrida emite **alerta sonoro de 30 segundos** para o motorista; se aceitar, aplica **taxa de embarque + 10%** por parada extra e recalcula a rota MapLibre/OSRM; se passar de 30s sem aceite, recusa automaticamente.
   - Campo **Pedágio** no encerramento soma exatamente ao total antes do pagamento e do recibo PDF.

4. **Pendências, Pix Dividido e Repasses em 24h:**
   - Cliente com 1 corrida pendente pode fazer apenas mais 1 corrida extra somando e discriminando Corrida Atual + Pendência Anterior = Total; com 2 ou mais pendências fica bloqueado.
   - Pagamentos no carro (Pix EMV CRC16, Dinheiro, Débito com taxa editável, Crédito com taxa + juros 2x a 12x).
   - Quando outro motorista recebe pendência de um colega credor: gera Pix Dividido (Cenário B) ou repasse em até **24 horas** (aviso a cada 3h, comprovante foto obrigatório no Pix, código de 4 dígitos opcional na entrega em dinheiro, confirmação dupla pelo credor, trava de exclusão em registros com repasse aberto/em disputa/vencido e bloqueio automático após 24h sem confirmação).`;

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({limit: '15mb'}));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({status: 'ok', service: 'driver', timestamp: new Date().toISOString()});
  });

  const handleSupportAssistant = async (req: Request, res: Response) => {
    try {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Chave da API Gemini não configurada no servidor. Configure GEMINI_API_KEY para ativar o Atendimento Virtual.',
        });
        return;
      }

      const {
        message,
        role = 'driver',
        history = [],
        customInstructions = '',
        faq = [],
      } = req.body as {
        message?: string;
        role?: 'driver' | 'passenger';
        history?: Array<{sender: 'user' | 'assistant'; text: string}>;
        customInstructions?: string;
        faq?: Array<{question: string; answer: string}>;
      };

      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({error: 'Envie uma pergunta válida para o atendimento.'});
        return;
      }

      const effectiveFaq = Array.isArray(faq) && faq.length > 0 ? faq : OFFICIAL_FAQ_100;
      const faqContext = effectiveFaq
        .slice(0, 100)
        .map((item, idx) => `${idx + 1}. P: ${item.question}\nR: ${item.answer}`)
        .join('\n');

      const historyContext =
        Array.isArray(history) && history.length > 0
          ? history
              .slice(-16)
              .map((h) => `${h.sender === 'user' ? 'Usuário' : 'Assistente'}: ${h.text}`)
              .join('\n')
          : '';

      const systemInstruction = `${OFFICIAL_AI_TRAINING_BASE}

Perfil selecionado neste atendimento: ${
        role === 'passenger'
          ? 'Passageiro buscando atendimento, suporte ou orientações de corrida no Driver.'
          : 'Motorista parceiro utilizando o aplicativo Driver.'
      }

${customInstructions?.trim() ? `Instruções adicionais do ADM:\n${stripSensitiveCentralInfo(customInstructions.trim())}\n` : ''}
Base Oficial de Conhecimento (FAQ completo):
${stripSensitiveCentralInfo(faqContext)}
`;

      const prompt = historyContext
        ? `Histórico recente desta conversa (use memória contextual e não repita perguntas já respondidas):\n${historyContext}\n\nNova mensagem do usuário:\n${message.trim()}`
        : message.trim();

      const response = await generateWithRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
        },
      });

      const rawReply = response.text?.trim();
      if (!rawReply) {
        res.status(502).json({error: 'Não foi possível gerar resposta no momento. Tente novamente.'});
        return;
      }

      const reply = stripSensitiveCentralInfo(rawReply);
      res.json({reply});
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : 'Erro interno ao consultar a IA.';
      const isBusy =
        rawMsg.includes('503') ||
        rawMsg.includes('UNAVAILABLE') ||
        rawMsg.includes('high demand');
      res.status(isBusy ? 503 : 500).json({
        error: isBusy
          ? 'O Atendimento Virtual IA está com alta demanda neste instante. Aguarde alguns segundos e envie novamente.'
          : `Falha no Atendimento Virtual IA: ${rawMsg}`,
      });
    }
  };

  // Rotas oficiais de atendimento no servidor (/api/assistant e alias legado /api/ai/support)
  app.post('/api/assistant', handleSupportAssistant);
  app.post('/api/ai/support', handleSupportAssistant);

  // Vistoria veicular ao vivo por IA (fotos e quadros do vídeo do carro)
  app.post('/api/inspect-vehicle', async (req: Request, res: Response) => {
    try {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Chave da API Gemini não configurada no servidor para executar a vistoria veicular por IA.',
        });
        return;
      }

      const {
        frames = [],
        vehicleModel = '',
        vehiclePlate = '',
        vehicleColor = '',
      } = req.body as {
        frames?: string[];
        vehicleModel?: string;
        vehiclePlate?: string;
        vehicleColor?: string;
      };

      if (!Array.isArray(frames) || frames.length === 0) {
        res.status(400).json({error: 'Capture ao menos 1 foto ou quadro de vídeo ao vivo do veículo para análise.'});
        return;
      }

      const imageParts = frames
        .slice(0, 6)
        .map((frame) => {
          const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(frame);
          const mimeType = match ? match[1] : 'image/jpeg';
          const data = match ? match[2] : frame;
          return {
            inlineData: {
              mimeType,
              data,
            },
          };
        })
        .filter((part) => Boolean(part.inlineData.data));

      if (imageParts.length === 0) {
        res.status(400).json({error: 'As imagens capturadas estão inválidas.'});
        return;
      }

      const response = await generateWithRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: [
          ...imageParts,
          {
            text: `Analise estas imagens capturadas ao vivo do veículo cadastrado no sistema Driver.\nModelo informado: ${vehicleModel || 'Não informado'}\nPlaca informada: ${vehiclePlate || 'Não informada'}\nCor informada: ${vehicleColor || 'Não informada'}\n\nAvalie condições visuais da lataria/vidros/faróis, higiene aparente interna/externa, visibilidade da placa e coerência geral para transporte particular de passageiros. Responda no JSON estruturado.`,
          },
        ],
        config: {
          systemInstruction:
            'Você é o vistoriador veicular oficial da plataforma Driver. Analise as imagens reais capturadas ao vivo pela câmera com objetividade. Se a imagem estiver escura, borrada, não mostrar um automóvel ou apresentar avarias graves evidentes, marque approved=false e detalhe em alerts.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              approved: {type: Type.BOOLEAN},
              summary: {type: Type.STRING},
              plateVisible: {type: Type.BOOLEAN},
              exteriorCondition: {type: Type.STRING},
              interiorCondition: {type: Type.STRING},
              alerts: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
              },
            },
            required: ['approved', 'summary', 'plateVisible', 'exteriorCondition', 'interiorCondition', 'alerts'],
          },
          thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        approved?: boolean;
        summary?: string;
        plateVisible?: boolean;
        exteriorCondition?: string;
        interiorCondition?: string;
        alerts?: string[];
      };

      res.json({
        approved: Boolean(parsed.approved),
        summary: stripSensitiveCentralInfo(parsed.summary || 'Vistoria concluída.'),
        plateVisible: Boolean(parsed.plateVisible),
        exteriorCondition: parsed.exteriorCondition || 'Analisada',
        interiorCondition: parsed.interiorCondition || 'Analisada',
        alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
        inspectedAt: new Date().toISOString(),
      });
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : 'Erro interno na vistoria por IA.';
      res.status(500).json({error: `Falha ao processar vistoria veicular: ${rawMsg}`});
    }
  });

  // Respostas Criadas por IA para o motorista responder clientes
  app.post('/api/ai/reply-suggestions', async (req: Request, res: Response) => {
    try {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Chave da API Gemini não configurada no servidor. Configure GEMINI_API_KEY para gerar sugestões de resposta.',
        });
        return;
      }

      const {conversationText, clientName, clientContext, tone = 'cordial'} = req.body as {
        conversationText?: string;
        clientName?: string;
        clientContext?: string;
        tone?: string;
      };

      if (!conversationText || !conversationText.trim()) {
        res.status(400).json({error: 'Cole ou dite a conversa do cliente antes de gerar respostas.'});
        return;
      }

      const response = await generateWithRetry(ai, {
        model: 'gemini-4-hydrogen',
        contents: `Cliente: ${clientName || 'Passageiro'}\nContexto salvo: ${clientContext || 'Sem observações prévias'}\nTom desejado: ${tone}\n\nConversa recebida:\n${conversationText.trim()}`,
        config: {
          systemInstruction:
            'Você é um assistente de comunicação para motoristas particulares da plataforma Driver. Gere 3 opções curtas e naturais de resposta pronta em português do Brasil, sem jamais mencionar telefone de central.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: {type: Type.STRING, description: 'Título curto da abordagem (ex: Confirmação rápida)'},
                    message: {type: Type.STRING, description: 'Texto pronto para enviar'},
                  },
                },
              },
            },
          },
          thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
        },
      });

      const parsed = JSON.parse((response.text ?? '{"suggestions":[]}').trim()) as {
        suggestions?: Array<{label: string; message: string}>;
      };
      const sanitized = (parsed.suggestions ?? []).map((s) => ({
        label: stripSensitiveCentralInfo(s.label),
        message: stripSensitiveCentralInfo(s.message),
      }));
      res.json({suggestions: sanitized});
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro ao gerar sugestões.';
      res.status(500).json({error: `Falha ao criar respostas com IA: ${msg}`});
    }
  });

  // Chamada direta mascarada no aplicativo (sem expor nenhum número de telefone ao frontend)
  app.post('/api/calls/start', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      rideId?: unknown;
      target?: unknown;
      callerRole?: unknown;
    };

    const target = body.target === 'central' ? 'central' : body.target === 'counterpart' ? 'counterpart' : null;
    if (!target) {
      res.status(400).json({error: 'Destino de chamada inválido. Use counterpart ou central.'});
      return;
    }

    const callerRole = body.callerRole === 'passenger' ? 'passenger' : 'driver';
    const rawRideId = typeof body.rideId === 'string' ? body.rideId.trim() : '';
    const isValidRideId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawRideId);

    if (target === 'counterpart' && !isValidRideId) {
      res.status(400).json({error: 'Informe um rideId válido para iniciar a chamada protegida.'});
      return;
    }
    if (rawRideId && !isValidRideId) {
      res.status(400).json({error: 'Identificador de corrida inválido.'});
      return;
    }

    // Resolução de destino estritamente no servidor (nunca retornada nem registrada para o cliente)
    const _serverResolvedChannel =
      target === 'central'
        ? (process.env.CENTRAL_WHATSAPP_NUMBER ? 'central_bridge_configured' : 'central_internal_desk')
        : `ride_bridge_${rawRideId}`;
    void _serverResolvedChannel;

    const calleeLabel =
      target === 'central'
        ? 'Atendimento Central DRIVER'
        : callerRole === 'driver'
        ? 'Passageiro'
        : 'Motorista';

    const callId = `call_${crypto.randomBytes(8).toString('hex')}`;
    const startedAtMs = Date.now();

    res.status(200).json({
      ok: true,
      callId,
      target,
      callerRole,
      calleeLabel,
      status: 'chamando',
      channelMode: 'in_app_masked',
      startedAtMs,
    });
  });

  const applyPassengerManifestHtml = (html: string): string =>
    html
      .replace(
        /<link\s+rel=["']manifest["'][^>]*>/i,
        '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">'
      )
      .replace(/<title>Driver(?: Mobilidade)?<\/title>/i, '<title>Driver Passageiro</title>')
      .replace(
        /<meta name="apple-mobile-web-app-title" content="[^"]*"\s*\/?>/,
        '<meta name="apple-mobile-web-app-title" content="Driver Passageiro" />'
      );

  const applyDriverManifestHtml = (html: string): string =>
    html.replace(
      /<link\s+rel=["']manifest["'][^>]*>/i,
      '<link rel="manifest" href="/driver-manifest.json" crossorigin="use-credentials">'
    );

  const setCorsForCredentials = (req: Request, res: Response) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
  };

  const resolvePublicOrDistFile = (fileName: string): string | null => {
    const candidates = isProduction
      ? [path.resolve(__dirname, 'dist', fileName), path.resolve(__dirname, 'public', fileName)]
      : [path.resolve(__dirname, 'public', fileName), path.resolve(__dirname, 'dist', fileName)];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  };

  // Mantém / e /passageiro ativos na mesma base SPA, redirecionando apenas legado /?client=1 -> /passageiro
  app.get('/', (req: Request, res: Response, next) => {
    if (req.query.client === '1') {
      const nextParams = new URLSearchParams();
      for (const [k, v] of Object.entries(req.query)) {
        if (k === 'client') continue;
        if (typeof v === 'string' && v.trim()) {
          nextParams.set(k, v);
        }
      }
      const qs = nextParams.toString();
      res.redirect(302, qs ? `/passageiro?${qs}` : '/passageiro');
      return;
    }
    next();
  });

  // Garante 200 OK e Content-Type exato para Service Worker (/service-worker.js e alias /sw.js)
  app.get(['/service-worker.js', '/sw.js'], (_req: Request, res: Response) => {
    const swFile = resolvePublicOrDistFile('service-worker.js');
    if (!swFile) {
      res.status(404).type('text/plain').send('Service Worker não encontrado.');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.status(200).sendFile(swFile);
  });

  // Garante 200 OK e Content-Type application/manifest+json para manifestos (/manifest.json, /driver-manifest.json, /client-manifest.json)
  app.get(['/client-manifest.json', '/driver-manifest.json', '/manifest.json'], (req: Request, res: Response) => {
    const rawName = req.path.replace(/^\//, '');
    const fileName = rawName === 'manifest.json' ? 'driver-manifest.json' : rawName;
    const manifestFile = resolvePublicOrDistFile(fileName);
    if (!manifestFile) {
      res.status(404).type('text/plain').send('Manifesto não encontrado.');
      return;
    }
    setCorsForCredentials(req, res);
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).sendFile(manifestFile);
  });

  // Garante 200 OK e image/png para todos os ícones PWA sem jamais cair em fallback HTML
  app.get(
    ['/pwa-192x192.png', '/pwa-512x512.png', '/pwa-maskable-512x512.png', '/apple-touch-icon.png'],
    (req: Request, res: Response) => {
      const fileName = req.path.replace(/^\//, '');
      const iconFile = resolvePublicOrDistFile(fileName);
      if (!iconFile) {
        res.status(404).type('text/plain').send('Ícone PWA não encontrado.');
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.status(200).sendFile(iconFile);
    }
  );

  app.use((req, res, next) => {
    const reqPath = req.path;
    if (reqPath === '/sw.js' || reqPath === '/dev-sw.js' || reqPath === '/registerSW.js') {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
    } else if (reqPath === '/manifest.webmanifest') {
      if (req.url !== '/manifest.webmanifest') {
        req.url = '/manifest.webmanifest';
      }
      setCorsForCredentials(req, res);
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    }
    next();
  });

  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false},
      appType: 'spa',
    });

    app.get(['/passageiro', '/passageiro/*'], async (req: Request, res: Response, next) => {
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        const rawTemplate = fs.readFileSync(templatePath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        res.status(200).set({'Content-Type': 'text/html; charset=utf-8'}).end(applyPassengerManifestHtml(transformed));
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });

    app.get(['/', '/motorista', '/motorista/'], async (req: Request, res: Response, next) => {
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        const rawTemplate = fs.readFileSync(templatePath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        res.status(200).set({'Content-Type': 'text/html; charset=utf-8'}).end(applyDriverManifestHtml(transformed));
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.get('/manifest.webmanifest', (req: Request, res: Response) => {
        const manifestFile = path.join(distPath, 'manifest.webmanifest');
        if (!fs.existsSync(manifestFile)) {
          res.status(404).type('text/plain').send('Manifesto não encontrado.');
          return;
        }
        setCorsForCredentials(req, res);
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).sendFile(manifestFile);
      });

      app.use(
        express.static(distPath, {
          index: false,
          setHeaders: (res, filePath) => {
            if (
              filePath.endsWith('.webmanifest') ||
              filePath.endsWith('client-manifest.json') ||
              filePath.endsWith('driver-manifest.json')
            ) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            }
            if (
              filePath.endsWith('service-worker.js') ||
              filePath.endsWith('sw.js') ||
              filePath.endsWith('registerSW.js')
            ) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
              res.setHeader('Service-Worker-Allowed', '/');
            }
          },
        })
      );
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({error: 'Rota da API não encontrada.'});
          return;
        }
        const rawHtml = fs.readFileSync(path.join(distPath, 'index.html'), 'utf-8');
        const html = req.path.startsWith('/passageiro')
          ? applyPassengerManifestHtml(rawHtml)
          : applyDriverManifestHtml(rawHtml);
        res.status(200).set({'Content-Type': 'text/html; charset=utf-8'}).send(html);
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Driver servidor ativo na porta ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor Driver:', err);
  process.exit(1);
});
