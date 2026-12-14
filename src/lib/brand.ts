export const BRAND_NAME = 'Driver';
export const BRAND_FULL_NAME = 'Driver — Mobilidade';
export const BRAND_SHORT_NAME = 'Driver';
export const BRAND_PASSENGER_SUBTITLE = 'Passageiro';
export const BRAND_EMBLEM_RAW = '/assets/aistudio/1796904182692_2f76810f.jpg';
export const BRAND_EMBLEM_URL = '/assets/aistudio/1796904182692_2f76810f.jpg?v=8';

export function sanitizeBrandText(value: string): string {
  if (!value) return '';
  return value
    .replace(/zap\s*driver/gi, BRAND_NAME)
    .replace(/\bzap\b/gi, BRAND_NAME)
    .replace(/driver\s*[—–-]\s*driver\s+mobilidade/gi, BRAND_NAME)
    .replace(/driver\s+central/gi, BRAND_NAME)
    .replace(/driver\s+mobilidade/gi, BRAND_NAME)
    .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9\s*)?\d{4}[-\s.]\d{4}/g, '[atendimento interno no app]');
}
