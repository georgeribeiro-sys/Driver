import QRCode from 'qrcode';
import {
  BRAND_EMBLEM_RAW,
  BRAND_NAME,
} from './brand';

function formatEmvField(id: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${id}${len}${value}`;
}

function normalizeAscii(str: string, maxLen: number): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .,-]/g, '')
    .trim()
    .slice(0, maxLen);
}

function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface PixParams {
  key: string;
  merchantName: string;
  merchantCity: string;
  amount?: number;
  txid?: string;
}

export function generatePixPayload({
  key,
  merchantName,
  merchantCity,
  amount,
  txid = 'DRIVER',
}: PixParams): string {
  const cleanKey = key.trim();
  if (!cleanKey) return '';

  const gui = formatEmvField('00', 'br.gov.bcb.pix');
  const keyField = formatEmvField('01', cleanKey);
  const merchantAccount = formatEmvField('26', `${gui}${keyField}`);

  const payloadFormat = formatEmvField('00', '01');
  const mcc = formatEmvField('52', '0000');
  const currency = formatEmvField('53', '986');
  const amountField =
    amount && amount > 0 ? formatEmvField('54', amount.toFixed(2)) : '';
  const country = formatEmvField('58', 'BR');
  const nameField = formatEmvField(
    '59',
    normalizeAscii(merchantName || 'DRIVER', 25) || 'DRIVER'
  );
  const cityField = formatEmvField(
    '60',
    normalizeAscii(merchantCity || 'SAO PAULO', 15) || 'SAO PAULO'
  );
  const cleanTxId = normalizeAscii(txid, 20).replace(/\s+/g, '') || 'DRIVER';
  const additionalData = formatEmvField('62', formatEmvField('05', cleanTxId));

  const withoutCrc = `${payloadFormat}${merchantAccount}${mcc}${currency}${amountField}${country}${nameField}${cityField}${additionalData}6304`;
  const crc = computeCrc16Ccitt(withoutCrc);
  return `${withoutCrc}${crc}`;
}

export async function generateQrDataUrl(text: string, size = 260): Promise<string> {
  if (!text) return '';
  return QRCode.toDataURL(text, {
    width: size,
    margin: 2,
    color: {
      dark: '#09090B',
      light: '#FFFFFF',
    },
  });
}

export async function generateEstimateShareCard(params: {
  driverName: string;
  origin: string;
  dest: string;
  distanceKm: number;
  durationMin: number;
  fare: number;
  paymentLabel: string;
  pixQrDataUrl?: string;
}): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1120;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Fundo escuro elegante
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Faixa superior vermelha
  ctx.fillStyle = '#D61F1F';
  ctx.fillRect(0, 0, canvas.width, 16);

  // Carregar logo Driver Mobilidade
  await new Promise<void>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(115, 115, 62, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, 53, 53, 124, 124);
      ctx.restore();
      resolve();
    };
    img.onerror = () => resolve();
    img.src = BRAND_EMBLEM_RAW;
  });

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText('DRIVER MOBILIDADE', 205, 108);
  ctx.fillStyle = '#34D399';
  ctx.font = '600 22px sans-serif';
  ctx.fillText('ORÇAMENTO DE CORRIDA · DRIVER MOBILIDADE', 205, 146);

  // Cartão de rota
  ctx.fillStyle = '#18181B';
  ctx.fillRect(48, 210, 804, 280);
  ctx.strokeStyle = '#27272A';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 210, 804, 280);

  ctx.fillStyle = '#10B981';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('ORIGEM', 80, 260);
  ctx.fillStyle = '#F4F4F5';
  ctx.font = '24px sans-serif';
  ctx.fillText(params.origin.slice(0, 56), 80, 298);

  ctx.fillStyle = '#D61F1F';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('DESTINO', 80, 365);
  ctx.fillStyle = '#F4F4F5';
  ctx.font = '24px sans-serif';
  ctx.fillText(params.dest.slice(0, 56), 80, 403);

  ctx.fillStyle = '#A1A1AA';
  ctx.font = '22px sans-serif';
  ctx.fillText(
    `Distância: ${params.distanceKm.toFixed(1)} km   •   Tempo estimado: ${params.durationMin} min`,
    80,
    460
  );

  // Bloco de valor
  ctx.fillStyle = '#18181B';
  ctx.fillRect(48, 520, 804, 210);
  ctx.fillStyle = '#A1A1AA';
  ctx.font = '600 20px sans-serif';
  ctx.fillText('VALOR ESTIMADO', 80, 572);

  ctx.fillStyle = '#10B981';
  ctx.font = 'bold 64px sans-serif';
  ctx.fillText(
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(params.fare),
    80,
    648
  );
  ctx.fillStyle = '#E4E4E7';
  ctx.font = '22px sans-serif';
  ctx.fillText(`Pagamento: ${params.paymentLabel}`, 80, 696);

  if (params.pixQrDataUrl) {
    await new Promise<void>((resolve) => {
      const qr = new Image();
      qr.onload = () => {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(622, 540, 195, 195);
        ctx.drawImage(qr, 632, 550, 175, 175);
        resolve();
      };
      qr.onerror = () => resolve();
      qr.src = params.pixQrDataUrl!;
    });
  }

  // Rodapé do motorista
  ctx.fillStyle = '#E4E4E7';
  ctx.font = '22px sans-serif';
  ctx.fillText(`Motorista: ${params.driverName}`, 48, 820);
  ctx.fillText(
    `${BRAND_NAME} · Atendimento Central`,
    48,
    860
  );

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
