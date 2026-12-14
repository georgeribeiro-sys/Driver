import { buildWhatsAppUrl, formatCurrency } from './geo';
import type { ReceiptRecord } from '../types';

import {
  BRAND_EMBLEM_URL,
  BRAND_NAME,
} from './brand';

export const DRIVER_EMBLEM_URL = BRAND_EMBLEM_URL;

export interface EmbeddedJpegAsset {
  bytes: Uint8Array;
  width: number;
  height: number;
}

let cachedEmblemJpeg: EmbeddedJpegAsset | null = null;
let emblemPreloadPromise: Promise<EmbeddedJpegAsset | null> | null = null;

/**
 * Pré-carrega o emblema circular dos quatro carros em formato JPEG leve (256x256)
 * com recorte circular em #09090B para embutir nativamente no cabeçalho dos PDFs.
 */
export function preloadReceiptEmblemJpeg(): Promise<EmbeddedJpegAsset | null> {
  if (cachedEmblemJpeg) return Promise.resolve(cachedEmblemJpeg);
  if (emblemPreloadPromise) return emblemPreloadPromise;
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  emblemPreloadPromise = new Promise<EmbeddedJpegAsset | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#09090B';
        ctx.fillRect(0, 0, size, size);
        ctx.save();
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, 0, 0, size, size);
        ctx.restore();

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(null);
              return;
            }
            void blob
              .arrayBuffer()
              .then((buf) => {
                cachedEmblemJpeg = {
                  bytes: new Uint8Array(buf),
                  width: size,
                  height: size,
                };
                resolve(cachedEmblemJpeg);
              })
              .catch(() => resolve(null));
          },
          'image/jpeg',
          0.9
        );
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = DRIVER_EMBLEM_URL;
  });

  return emblemPreloadPromise;
}

if (typeof window !== 'undefined') {
  void preloadReceiptEmblemJpeg();
}

export interface ReceiptComputedDetails {
  rideCode: string; // CR-XXXX
  passengerToken: string; // DR-XXXX
  statusLabel: string;
  dateTimeLabel: string;
  paymentLabel: string;
  estimatedValueLabel: string;
  pdfFileName: string;
}

/**
 * Gera um sufixo determinístico de 4 dígitos/caracteres maiúsculos (ex: 4829)
 * a partir de uma semente textual, garantindo consistência para códigos CR-XXXX e DR-XXXX.
 */
function hashFourDigits(seed: string, salt: number): string {
  let hash = 2166136261 ^ salt;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = hash >>> 0;
  const num = positive % 10000;
  return num.toString().padStart(4, '0');
}

function formatDateBr(dateStr: string): string {
  if (!dateStr) return new Date().toLocaleDateString('pt-BR');
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return dateStr;
}

function extractDateFromTimestamp(createdAt: unknown): Date | null {
  if (!createdAt) return null;
  if (createdAt instanceof Date && !Number.isNaN(createdAt.getTime())) {
    return createdAt;
  }
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
    const d = new Date(createdAt);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof createdAt === 'string') {
    const d = new Date(createdAt);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof createdAt === 'object') {
    const maybe = createdAt as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      const d = maybe.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof maybe.seconds === 'number') {
      const d = new Date(maybe.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

/**
 * Extrai e padroniza os metadados oficiais do recibo DRIVER (CR-XXXX, DR-XXXX, status e data/hora).
 */
export function getReceiptDetails(receipt: ReceiptRecord): ReceiptComputedDetails {
  const rideSeed =
    receipt.rideId ||
    receipt.id ||
    `${receipt.dateStr}|${receipt.clientName}|${receipt.originAddress}|${receipt.fare}`;
  const passengerSeed =
    receipt.clientPhone?.replace(/\D/g, '') ||
    receipt.clientName ||
    receipt.ownerUid ||
    rideSeed;

  const rideCode =
    receipt.rideCode && /^CR-/i.test(receipt.rideCode)
      ? receipt.rideCode.toUpperCase()
      : `CR-${hashFourDigits(rideSeed, 17)}`;

  const passengerToken =
    receipt.passengerToken && /^DR-/i.test(receipt.passengerToken)
      ? receipt.passengerToken.toUpperCase()
      : `DR-${hashFourDigits(passengerSeed, 73)}`;

  const statusLabel = receipt.statusLabel || 'Concluída';

  let dateTimeLabel = receipt.dateTimeStr || '';
  if (!dateTimeLabel) {
    const tsDate = extractDateFromTimestamp(receipt.createdAt);
    if (tsDate) {
      const d = tsDate.toLocaleDateString('pt-BR');
      const t = tsDate.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      dateTimeLabel = `${d} às ${t}`;
    } else {
      dateTimeLabel = `${formatDateBr(receipt.dateStr)} (operação registrada)`;
    }
  }

  const paymentMap: Record<ReceiptRecord['paymentMethod'], string> = {
    pix: 'Pix',
    dinheiro: 'Dinheiro',
    debito: 'Cartão de Débito',
    credito:
      receipt.installments > 1
        ? `Cartão de Crédito (${receipt.installments}x)`
        : 'Cartão de Crédito',
  };
  const paymentLabel = paymentMap[receipt.paymentMethod] || receipt.paymentMethod.toUpperCase();
  const estimatedValueLabel = formatCurrency(receipt.fare || 0);
  const pdfFileName = `recibo-Driver-Mobilidade-${rideCode}.pdf`;

  return {
    rideCode,
    passengerToken,
    statusLabel,
    dateTimeLabel,
    paymentLabel,
    estimatedValueLabel,
    pdfFileName,
  };
}

/**
 * Monta o texto completo e padronizado do recibo para WhatsApp, E-mail e Web Share.
 */
export function buildReceiptShareText(
  receipt: ReceiptRecord,
  driverName: string
): string {
  const details = getReceiptDetails(receipt);
  const breakdown: string[] = [];
  if ((receipt.stoppedOpenRideMin || 0) > 0) {
    breakdown.push(`Tempo parado com corrida aberta: ${Math.round(receipt.stoppedOpenRideMin || 0)} min`);
  }
  if ((receipt.tollAmount || 0) > 0) {
    breakdown.push(`Pedágio: ${formatCurrency(receipt.tollAmount || 0)}`);
  }
  if ((receipt.pendingDebtAmount || 0) > 0) {
    const currentRidePart = Math.max(0, (receipt.fare || 0) - (receipt.pendingDebtAmount || 0));
    breakdown.push(`Corrida atual: ${formatCurrency(currentRidePart)}`);
    breakdown.push(`Pendência anterior quitada: ${formatCurrency(receipt.pendingDebtAmount || 0)}`);
  }

  return [
    `*${BRAND_NAME}*`,
    'Comprovante Digital de Corrida',
    '',
    `Código da corrida: *${details.rideCode}*`,
    `Token do passageiro: *${details.passengerToken}*`,
    `Passageiro: ${receipt.clientName || 'Não informado'}`,
    `Telefone: ${receipt.clientPhone?.trim() || 'Não informado'}`,
    `Origem: ${receipt.originAddress}`,
    `Destino: ${receipt.destAddress}`,
    `Distância: ${receipt.distanceKm.toFixed(1)} km`,
    `Pagamento: ${details.paymentLabel}`,
    ...breakdown,
    `Total da operação: *${details.estimatedValueLabel}*`,
    `Status atual: ${details.statusLabel}`,
    `Data/hora da operação: ${details.dateTimeLabel}`,
    `Motorista: ${driverName || `Motorista ${BRAND_NAME}`}`,
    `Central de Atendimento: Suporte Interno ${BRAND_NAME}`,
  ].join('\n');
}

/**
 * Versão em texto puro (sem marcadores de negrito) para corpo de e-mail (`mailto:`).
 */
export function buildReceiptEmailBody(
  receipt: ReceiptRecord,
  driverName: string
): string {
  const details = getReceiptDetails(receipt);
  const breakdown: string[] = [];
  if ((receipt.stoppedOpenRideMin || 0) > 0) {
    breakdown.push(`Tempo parado: ${Math.round(receipt.stoppedOpenRideMin || 0)} min`);
  }
  if ((receipt.tollAmount || 0) > 0) {
    breakdown.push(`Pedagio: ${formatCurrency(receipt.tollAmount || 0)}`);
  }
  if ((receipt.pendingDebtAmount || 0) > 0) {
    const currentRidePart = Math.max(0, (receipt.fare || 0) - (receipt.pendingDebtAmount || 0));
    breakdown.push(`Corrida atual: ${formatCurrency(currentRidePart)}`);
    breakdown.push(`Pendencia anterior: ${formatCurrency(receipt.pendingDebtAmount || 0)}`);
  }

  return [
    BRAND_NAME,
    'Comprovante Digital de Corrida',
    '----------------------------------------',
    `Código da corrida: ${details.rideCode}`,
    `Token do passageiro: ${details.passengerToken}`,
    `Passageiro: ${receipt.clientName || 'Não informado'}`,
    `Telefone: ${receipt.clientPhone?.trim() || 'Não informado'}`,
    `Origem: ${receipt.originAddress}`,
    `Destino: ${receipt.destAddress}`,
    `Distância: ${receipt.distanceKm.toFixed(1)} km`,
    `Pagamento: ${details.paymentLabel}`,
    ...breakdown,
    `Total da operacao: ${details.estimatedValueLabel}`,
    `Status atual: ${details.statusLabel}`,
    `Data/hora da operação: ${details.dateTimeLabel}`,
    `Motorista: ${driverName || `Motorista ${BRAND_NAME}`}`,
    `Central de Atendimento: Suporte Interno ${BRAND_NAME}`,
    '----------------------------------------',
    `Emitido via ${BRAND_NAME}.`,
  ].join('\n');
}

export function buildReceiptWhatsAppUrl(
  receipt: ReceiptRecord,
  driverName: string,
  recipientPhone?: string
): string {
  const targetPhone =
    recipientPhone?.replace(/\D/g, '') ||
    receipt.clientPhone?.replace(/\D/g, '') ||
    '';
  return buildWhatsAppUrl(targetPhone, buildReceiptShareText(receipt, driverName));
}

export function buildReceiptMailtoUrl(
  receipt: ReceiptRecord,
  driverName: string,
  recipientEmail?: string
): string {
  const details = getReceiptDetails(receipt);
  const to = (recipientEmail || '').trim();
  const subject = `Recibo ${BRAND_NAME} - Corrida ${details.rideCode}`;
  const body = buildReceiptEmailBody(receipt, driverName);
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(body)}`;
}

// ---------- Gerador Nativo PDF 1.4 no Navegador (sem dependências externas) ----------

const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  'ƒ': 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  'ˆ': 0x88,
  '‰': 0x89,
  'Š': 0x8a,
  '‹': 0x8b,
  'Œ': 0x8c,
  'Ž': 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  'š': 0x9a,
  '›': 0x9b,
  'œ': 0x9c,
  'ž': 0x9e,
  'Ÿ': 0x9f,
};

/**
 * Converte string UTF-16 em bytes WinAnsiEncoding compatíveis com fontes padrão Type1 do PDF.
 */
function encodeWinAnsiPdfLiteralBytes(text: string): number[] {
  const bytes: number[] = [0x28]; // '('
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    let byteVal: number;

    if (code >= 0x20 && code <= 0x7e) {
      byteVal = code;
    } else if (code >= 0xa0 && code <= 0xff) {
      byteVal = code;
    } else if (ch in WIN_ANSI_EXTRA) {
      byteVal = WIN_ANSI_EXTRA[ch];
    } else {
      const asciiFallback = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const fallbackCode = asciiFallback.charCodeAt(0);
      byteVal =
        fallbackCode >= 0x20 && fallbackCode <= 0x7e ? fallbackCode : 0x20;
    }

    // Escapa caracteres especiais do literal PDF: \, (, )
    if (byteVal === 0x5c || byteVal === 0x28 || byteVal === 0x29) {
      bytes.push(0x5c);
    }
    bytes.push(byteVal);
  }
  bytes.push(0x29); // ')'
  return bytes;
}

function appendAscii(target: number[], str: string): void {
  for (let i = 0; i < str.length; i++) {
    target.push(str.charCodeAt(i) & 0xff);
  }
}

function pdfTextOp(
  target: number[],
  font: 'F1' | 'F2',
  size: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  text: string
): void {
  appendAscii(
    target,
    `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${x.toFixed(
      2
    )} ${y.toFixed(2)} Tm `
  );
  const literal = encodeWinAnsiPdfLiteralBytes(text);
  for (let i = 0; i < literal.length; i++) {
    target.push(literal[i]);
  }
  appendAscii(target, ' Tj ET\n');
}

function wrapLines(text: string, maxChars: number, maxLines = 3): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim() || 'Não informado';
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        const lastIdx = lines.length - 1;
        if (lines[lastIdx].length >= maxChars - 1) {
          lines[lastIdx] = `${lines[lastIdx].slice(0, maxChars - 1)}…`;
        } else {
          lines[lastIdx] = `${lines[lastIdx]}…`;
        }
        return lines;
      }
      current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Monta os bytes de um documento PDF 1.4 válido diretamente no navegador.
 */
export function buildReceiptPdfBytes(
  receipt: ReceiptRecord,
  driverName: string,
  emblemOverride?: EmbeddedJpegAsset | null
): Uint8Array {
  const details = getReceiptDetails(receipt);
  const emblem = emblemOverride !== undefined ? emblemOverride : cachedEmblemJpeg;
  const content: number[] = [];

  // Página A4: 595 x 842 pt
  const pageW = 595;
  const pageH = 842;

  // Fundo branco da página
  appendAscii(content, `1 1 1 rg 0 0 ${pageW} ${pageH} re f\n`);

  // Cabeçalho preto (#09090B) + barra superior vermelha (#D61F1F)
  appendAscii(content, `0.035 0.035 0.043 rg 0 ${pageH - 124} ${pageW} 124 re f\n`);
  appendAscii(content, `0.839 0.122 0.122 rg 0 ${pageH - 12} ${pageW} 12 re f\n`);

  // Emblema circular com os quatro carros no topo do recibo
  const titleX = emblem ? 132 : 42;
  if (emblem) {
    const imgSize = 82;
    const imgX = 38;
    const imgY = pageH - 109;
    appendAscii(
      content,
      `q ${imgSize} 0 0 ${imgSize} ${imgX} ${imgY} cm /Im1 Do Q\n`
    );
  }

  // Identidade principal Driver Mobilidade
  pdfTextOp(content, 'F2', 20, titleX, pageH - 54, 1, 1, 1, 'DRIVER MOBILIDADE');
  pdfTextOp(
    content,
    'F1',
    10.5,
    titleX,
    pageH - 74,
    0.92,
    0.92,
    0.95,
    'Central de Atendimento Oficial'
  );
  pdfTextOp(
    content,
    'F1',
    9,
    titleX,
    pageH - 93,
    0.76,
    0.76,
    0.80,
    'Recibo Oficial de Operação e Transporte'
  );

  // Bloco de códigos no canto direito do cabeçalho
  appendAscii(content, `0.153 0.153 0.165 rg 382 ${pageH - 104} 171 68 re f\n`);
  appendAscii(content, `0.839 0.122 0.122 rg 382 ${pageH - 104} 4 68 re f\n`);
  pdfTextOp(content, 'F2', 8.5, 396, pageH - 54, 0.63, 0.63, 0.67, 'CÓDIGO DA CORRIDA');
  pdfTextOp(content, 'F2', 13, 396, pageH - 71, 1, 1, 1, details.rideCode);
  pdfTextOp(
    content,
    'F1',
    9.5,
    396,
    pageH - 91,
    0.89,
    0.89,
    0.91,
    `Token: ${details.passengerToken}`
  );

  // Faixa de status e data/hora
  appendAscii(content, `0.957 0.957 0.961 rg 42 ${pageH - 178} 511 40 re f\n`);
  appendAscii(content, `0.894 0.894 0.906 RG 0.8 w 42 ${pageH - 178} 511 40 re S\n`);
  pdfTextOp(content, 'F2', 8.5, 56, pageH - 153, 0.44, 0.44, 0.48, 'DATA / HORA DA OPERAÇÃO');
  pdfTextOp(content, 'F2', 10.5, 56, pageH - 168, 0.035, 0.035, 0.043, details.dateTimeLabel);
  pdfTextOp(content, 'F2', 8.5, 355, pageH - 153, 0.44, 0.44, 0.48, 'STATUS ATUAL');
  pdfTextOp(content, 'F2', 10.5, 355, pageH - 168, 0.839, 0.122, 0.122, details.statusLabel.toUpperCase());

  // Campos do recibo
  let cursorY = pageH - 216;

  const drawFieldRow = (label: string, valueLines: string[], rightLabel?: string, rightVal?: string) => {
    pdfTextOp(content, 'F2', 8.5, 42, cursorY, 0.44, 0.44, 0.48, label.toUpperCase());
    if (rightLabel && rightVal) {
      pdfTextOp(content, 'F2', 8.5, 315, cursorY, 0.44, 0.44, 0.48, rightLabel.toUpperCase());
    }
    cursorY -= 16;
    valueLines.forEach((line, idx) => {
      pdfTextOp(content, idx === 0 ? 'F2' : 'F1', 11.5, 42, cursorY, 0.035, 0.035, 0.043, line);
      if (idx === 0 && rightLabel && rightVal) {
        pdfTextOp(content, 'F2', 11.5, 315, cursorY, 0.035, 0.035, 0.043, rightVal);
      }
      cursorY -= 15;
    });
    cursorY -= 4;
    appendAscii(content, `0.894 0.894 0.906 RG 0.6 w 42 ${cursorY} m 553 ${cursorY} l S\n`);
    cursorY -= 20;
  };

  drawFieldRow(
    'Código da Corrida',
    [details.rideCode],
    'Token do Passageiro',
    details.passengerToken
  );

  drawFieldRow(
    'Passageiro',
    wrapLines(receipt.clientName || 'Não informado', 36, 1),
    'Telefone',
    receipt.clientPhone?.trim() || 'Não informado'
  );

  drawFieldRow('Origem (Embarque)', wrapLines(receipt.originAddress, 68, 3));
  drawFieldRow('Destino', wrapLines(receipt.destAddress, 68, 3));

  drawFieldRow(
    'Distância Percorrida',
    [`${receipt.distanceKm.toFixed(1)} km`],
    'Forma de Pagamento',
    details.paymentLabel
  );

  const extras: string[] = [];
  if ((receipt.tollAmount || 0) > 0) {
    extras.push(`Pedagio: ${formatCurrency(receipt.tollAmount || 0)}`);
  }
  if ((receipt.pendingDebtAmount || 0) > 0) {
    const basePart = Math.max(0, (receipt.fare || 0) - (receipt.pendingDebtAmount || 0));
    extras.push(`Atual: ${formatCurrency(basePart)} + Pendencia: ${formatCurrency(receipt.pendingDebtAmount || 0)}`);
  }
  if ((receipt.stoppedOpenRideMin || 0) > 0) {
    extras.push(`Parado: ${Math.round(receipt.stoppedOpenRideMin || 0)} min`);
  }

  // Destaque: Total da operação
  const boxBottom = cursorY - 66;
  appendAscii(content, `0.035 0.035 0.043 rg 42 ${boxBottom} 511 76 re f\n`);
  appendAscii(content, `0.839 0.122 0.122 rg 42 ${boxBottom} 6 76 re f\n`);
  pdfTextOp(content, 'F2', 9, 62, boxBottom + 54, 0.89, 0.89, 0.91, 'TOTAL DA OPERACAO');
  pdfTextOp(content, 'F2', 24, 62, boxBottom + 24, 1, 1, 1, details.estimatedValueLabel);
  if (extras.length > 0) {
    pdfTextOp(
      content,
      'F1',
      8,
      62,
      boxBottom + 8,
      0.85,
      0.85,
      0.88,
      extras.join(' | ').slice(0, 62)
    );
  }
  pdfTextOp(
    content,
    'F1',
    9.5,
    315,
    boxBottom + 48,
    0.75,
    0.75,
    0.78,
    `Status: ${details.statusLabel}`
  );
  pdfTextOp(
    content,
    'F1',
    9.5,
    315,
    boxBottom + 28,
    0.75,
    0.75,
    0.78,
    `Motorista: ${(driverName || `Motorista ${BRAND_NAME}`).slice(0, 32)}`
  );

  // Rodapé institucional
  appendAscii(content, `0.894 0.894 0.906 RG 0.6 w 42 74 m 553 74 l S\n`);
  pdfTextOp(
    content,
    'F2',
    9.5,
    42,
    56,
    0.035,
    0.035,
    0.043,
    `${BRAND_NAME} · Central de Atendimento`
  );
  pdfTextOp(
    content,
    'F1',
    8.5,
    42,
    42,
    0.44,
    0.44,
    0.48,
    `Recibo gerado digitalmente no navegador • ${details.rideCode} • ${details.passengerToken} • ${details.dateTimeLabel}`
  );

  // Montagem final do arquivo PDF com tabela xref precisa em bytes
  const streamBytes = new Uint8Array(content);
  const objects: Uint8Array[] = [];

  const strObj = (s: string) => {
    const out: number[] = [];
    appendAscii(out, s);
    return new Uint8Array(out);
  };

  objects.push(strObj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
  objects.push(strObj('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'));
  const resourcesDict = emblem
    ? '<< /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Im1 7 0 R >> >>'
    : '<< /Font << /F1 4 0 R /F2 5 0 R >> >>';
  objects.push(
    strObj(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources ${resourcesDict} /Contents 6 0 R >>\nendobj\n`
    )
  );
  objects.push(
    strObj(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n'
    )
  );
  objects.push(
    strObj(
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n'
    )
  );

  const streamHeader = strObj(`6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
  const streamFooter = strObj('\nendstream\nendobj\n');
  const obj6 = new Uint8Array(streamHeader.length + streamBytes.length + streamFooter.length);
  obj6.set(streamHeader, 0);
  obj6.set(streamBytes, streamHeader.length);
  obj6.set(streamFooter, streamHeader.length + streamBytes.length);
  objects.push(obj6);

  if (emblem) {
    const imgHeader = strObj(
      `7 0 obj\n<< /Type /XObject /Subtype /Image /Width ${emblem.width} /Height ${emblem.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${emblem.bytes.length} >>\nstream\n`
    );
    const imgFooter = strObj('\nendstream\nendobj\n');
    const obj7 = new Uint8Array(imgHeader.length + emblem.bytes.length + imgFooter.length);
    obj7.set(imgHeader, 0);
    obj7.set(emblem.bytes, imgHeader.length);
    obj7.set(imgFooter, imgHeader.length + emblem.bytes.length);
    objects.push(obj7);
  }

  const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const offsets: number[] = [];
  let cursor = header.length;
  for (const obj of objects) {
    offsets.push(cursor);
    cursor += obj.length;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${off.toString().padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const xrefTrailerBytes = strObj(xref + trailer);

  const finalPdf = new Uint8Array(cursor + xrefTrailerBytes.length);
  finalPdf.set(header, 0);
  let writePos = header.length;
  for (const obj of objects) {
    finalPdf.set(obj, writePos);
    writePos += obj.length;
  }
  finalPdf.set(xrefTrailerBytes, writePos);
  return finalPdf;
}

export function generateReceiptPdfBlob(
  receipt: ReceiptRecord,
  driverName: string
): Blob {
  const bytes = buildReceiptPdfBytes(receipt, driverName);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: 'application/pdf' });
}

export function createReceiptPdfFile(
  receipt: ReceiptRecord,
  driverName: string
): File {
  const details = getReceiptDetails(receipt);
  const blob = generateReceiptPdfBlob(receipt, driverName);
  return new File([blob], details.pdfFileName, { type: 'application/pdf' });
}

export async function downloadReceiptPdf(
  receipt: ReceiptRecord,
  driverName: string
): Promise<string> {
  await preloadReceiptEmblemJpeg();
  const details = getReceiptDetails(receipt);
  const blob = generateReceiptPdfBlob(receipt, driverName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = details.pdfFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return details.pdfFileName;
}

export function supportsPdfFileShare(
  receipt: ReceiptRecord,
  driverName: string
): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const file = createReceiptPdfFile(receipt, driverName);
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareReceiptPdfViaWebShare(
  receipt: ReceiptRecord,
  driverName: string
): Promise<'shared' | 'unsupported' | 'aborted'> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return 'unsupported';
  }
  const details = getReceiptDetails(receipt);
  const file = createReceiptPdfFile(receipt, driverName);
  if (!navigator.canShare({ files: [file] })) {
    return 'unsupported';
  }
  try {
    await navigator.share({
      title: `Recibo ${BRAND_NAME} - Corrida ${details.rideCode}`,
      text: buildReceiptEmailBody(receipt, driverName),
      files: [file],
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'aborted';
    }
    return 'unsupported';
  }
}
