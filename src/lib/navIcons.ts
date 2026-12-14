import type { NavIconModel, NavIconPreference } from '../types';

export const NAV_ICON_STORAGE_KEY = 'driver_nav_icon_pref';

export const DEFAULT_NAV_ICON_PREF: NavIconPreference = {
  model: 'seta',
  color: '#10B981',
};

export interface NavIconModelOption {
  id: NavIconModel;
  label: string;
  subtitle: string;
}

// Exatamente 4 modelos distintos entre si (vista superior / direcional)
export const NAV_ICON_MODELS: NavIconModelOption[] = [
  {
    id: 'seta',
    label: 'Seta Destacada',
    subtitle: 'GPS / Uber com halo',
  },
  {
    id: 'hatch',
    label: 'Hatch',
    subtitle: 'Traseira curta definida',
  },
  {
    id: 'seda',
    label: 'Sedã',
    subtitle: 'Porta-malas alongado',
  },
  {
    id: 'eletrico',
    label: 'Carro Elétrico',
    subtitle: 'Teto panorâmico e LED',
  },
];

export interface NavColorPreset {
  name: string;
  hex: string;
}

export const NAV_ICON_COLOR_PALETTE: NavColorPreset[] = [
  { name: 'Branco', hex: '#FFFFFF' },
  { name: 'Preto', hex: '#18181B' },
  { name: 'Prata', hex: '#9CA3AF' },
  { name: 'Vermelho', hex: '#D61F1F' },
  { name: 'Azul', hex: '#2563EB' },
  { name: 'Verde', hex: '#10B981' },
  { name: 'Amarelo', hex: '#FACC15' },
  { name: 'Laranja', hex: '#F97316' },
];

export function isValidNavIconModel(val: unknown): val is NavIconModel {
  return (
    val === 'seta' ||
    val === 'hatch' ||
    val === 'seda' ||
    val === 'eletrico'
  );
}

// Converte valores legados (como 'kwid') com segurança para um dos 4 modelos válidos
export function normalizeNavIconModel(val: unknown): NavIconModel {
  if (isValidNavIconModel(val)) return val;
  if (val === 'kwid') return 'hatch';
  return DEFAULT_NAV_ICON_PREF.model;
}

export function sanitizeHexColor(color: unknown, fallback = '#10B981'): string {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

// Calcula luminância relativa para ajustar contorno de alto contraste sobre o satélite Esri
function isLightColor(hex: string): boolean {
  const clean = sanitizeHexColor(hex, '#10B981').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65;
}

export function loadNavIconPreference(): NavIconPreference {
  if (typeof window === 'undefined') return DEFAULT_NAV_ICON_PREF;
  try {
    const raw = window.localStorage.getItem(NAV_ICON_STORAGE_KEY);
    if (!raw) return DEFAULT_NAV_ICON_PREF;
    const parsed = JSON.parse(raw) as { model?: unknown; color?: unknown };
    return {
      model: normalizeNavIconModel(parsed.model),
      color: sanitizeHexColor(parsed.color, DEFAULT_NAV_ICON_PREF.color),
    };
  } catch {
    return DEFAULT_NAV_ICON_PREF;
  }
}

export function saveNavIconPreferenceLocal(pref: NavIconPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      NAV_ICON_STORAGE_KEY,
      JSON.stringify({
        model: normalizeNavIconModel(pref.model),
        color: sanitizeHexColor(pref.color),
      })
    );
  } catch {
    // Ignora falha de armazenamento privado
  }
}

/**
 * Gera SVG vetorial nítido vista superior / direcional apontando para o Norte (0°).
 * Mantém vidros escuros, faróis/lanternas e contorno/halo de alto contraste sobre satélite Esri.
 */
export function buildNavIconSvgString(
  rawModel: unknown = 'seta',
  rawColor = '#10B981',
  sizePx = 42
): string {
  const model = normalizeNavIconModel(rawModel);
  const body = sanitizeHexColor(rawColor, '#10B981');
  const lightBody = isLightColor(body);
  const outline = lightBody ? '#09090B' : '#FFFFFF';
  const subtleStroke = lightBody ? '#18181B' : '#09090B';
  const glass = '#0F172A';
  const glassHighlight = 'rgba(255,255,255,0.22)';

  if (model === 'seta') {
    return `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.55));">
      <circle cx="24" cy="24" r="21" fill="#09090B" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="24" cy="24" r="17.5" stroke="${body}" stroke-width="1.6" stroke-opacity="0.7"/>
      <path d="M24 9L35.5 34.5L24 29L12.5 34.5L24 9Z" fill="${body}" stroke="${outline}" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M24 12.2L29.5 29L24 26.5V12.2Z" fill="#FFFFFF" fill-opacity="0.28"/>
    </svg>`;
  }

  if (model === 'hatch') {
    // Hatch compacto: carroceria curta, capô arredondado, aerofólio traseiro marcado e vidro traseiro rente à tampa
    return `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.65));">
      <rect x="10.5" y="6.5" width="27" height="35" rx="9" fill="none" stroke="${outline}" stroke-width="2" stroke-opacity="0.88"/>
      <!-- Retrovisores -->
      <path d="M9 17.5L12.8 18.4V20.6L9 19.8Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
      <path d="M39 17.5L35.2 18.4V20.6L39 19.8Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
      <!-- Carroceria compacta de traseira curta -->
      <path d="M12 15C12 10 16.2 8 24 8C31.8 8 36 10 36 15V34.5C36 38.2 33 40 29 40H19C15 40 12 38.2 12 34.5V15Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1.5"/>
      <!-- Faróis -->
      <path d="M14.2 10.2C15.8 9.2 17.8 9.2 19 9.8L18.2 11.5H14.5L14.2 10.2Z" fill="#FEF08A"/>
      <path d="M33.8 10.2C32.2 9.2 30.2 9.2 29 9.8L29.8 11.5H33.5L33.8 10.2Z" fill="#FEF08A"/>
      <!-- Para-brisa dianteiro -->
      <path d="M15.4 16.5C15.8 14.8 18 14 24 14C30 14 32.2 14.8 32.6 16.5L31.4 22.5H16.6L15.4 16.5Z" fill="${glass}"/>
      <path d="M17.2 16L21.8 15.4L20.4 21.5H17.2V16Z" fill="${glassHighlight}"/>
      <!-- Teto compacto do hatch -->
      <rect x="16.6" y="22.5" width="14.8" height="10.2" rx="2.5" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
      <!-- Vidro traseiro curto e tampa vertical -->
      <path d="M16.8 33H31.2L30.4 36.8C29.8 37.5 27.6 37.8 24 37.8C20.4 37.8 18.2 37.5 17.6 36.8L16.8 33Z" fill="${glass}"/>
      <!-- Aerofólio discreto na borda traseira -->
      <path d="M15.5 38.2H32.5" stroke="${subtleStroke}" stroke-opacity="0.35" stroke-width="1.4" stroke-linecap="round"/>
      <!-- Lanternas traseiras -->
      <rect x="13.8" y="38.2" width="4.8" height="2" rx="1" fill="#EF4444"/>
      <rect x="29.4" y="38.2" width="4.8" height="2" rx="1" fill="#EF4444"/>
    </svg>`;
  }

  if (model === 'seda') {
    // Sedã clássico: capô e porta-malas alongados com 3 volumes bem definidos
    return `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.65));">
      <rect x="11.5" y="2.5" width="25" height="43" rx="8.5" fill="none" stroke="${outline}" stroke-width="2" stroke-opacity="0.88"/>
      <!-- Retrovisores -->
      <path d="M9.5 15L13 16V18.5L9.5 17.6Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
      <path d="M38.5 15L35 16V18.5L38.5 17.6Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
      <!-- Carroceria alongada de sedã -->
      <rect x="13" y="4" width="22" height="40" rx="7.5" fill="${body}" stroke="${subtleStroke}" stroke-width="1.5"/>
      <!-- Faróis -->
      <path d="M14.5 6C16 5.2 18 5.2 19.2 5.8L18.5 7.4H14.8L14.5 6Z" fill="#FEF08A"/>
      <path d="M33.5 6C32 5.2 30 5.2 28.8 5.8L29.5 7.4H33.2L33.5 6Z" fill="#FEF08A"/>
      <!-- Para-brisa -->
      <path d="M15.8 14C16 12.6 18 11.8 24 11.8C30 11.8 32 12.6 32.2 14L31 20H17L15.8 14Z" fill="${glass}"/>
      <path d="M17.5 13.5L22 13L20.5 19H17.5V13.5Z" fill="${glassHighlight}"/>
      <!-- Teto central -->
      <rect x="17" y="20" width="14" height="10" rx="2" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
      <!-- Vidro traseiro e porta-malas alongado bem visível -->
      <path d="M16.8 30.2H31.2L30.2 35.4C29.5 36 27 36.4 24 36.4C21 36.4 18.5 36 17.8 35.4L16.8 30.2Z" fill="${glass}"/>
      <path d="M15.8 39.2H32.2" stroke="${subtleStroke}" stroke-opacity="0.28" stroke-width="1.2" stroke-linecap="round"/>
      <!-- Lanternas traseiras -->
      <rect x="14" y="41.5" width="5" height="2" rx="1" fill="#EF4444"/>
      <rect x="29" y="41.5" width="5" height="2" rx="1" fill="#EF4444"/>
    </svg>`;
  }

  // eletrico: Carro Elétrico futurista com teto panorâmico integral e barra de LED frontal e traseira
  return `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 4px 8px rgba(0,0,0,0.65));">
    <rect x="11" y="3.5" width="26" height="41" rx="9.5" fill="none" stroke="${outline}" stroke-width="2" stroke-opacity="0.9"/>
    <!-- Retrovisores aerodinâmicos -->
    <path d="M9.5 16L13 16.8V19L9.5 18.2Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
    <path d="M38.5 16L35 16.8V19L38.5 18.2Z" fill="${body}" stroke="${subtleStroke}" stroke-width="1"/>
    <!-- Carroceria aerodinâmica -->
    <rect x="12.5" y="5" width="23" height="38" rx="8.5" fill="${body}" stroke="${subtleStroke}" stroke-width="1.5"/>
    <!-- Barra LED dianteira contínua -->
    <path d="M15.5 7.5C18.5 6.4 29.5 6.4 32.5 7.5" stroke="#38BDF8" stroke-width="2.3" stroke-linecap="round"/>
    <!-- Teto panorâmico integral escurecido -->
    <path d="M16 14.5C16.2 12.2 19 11 24 11C29 11 31.8 12.2 32 14.5L31.4 35.5C31 37.5 28.5 38.5 24 38.5C19.5 38.5 17 37.5 16.6 35.5L16 14.5Z" fill="${glass}"/>
    <!-- Reflexo aerodinâmico no teto -->
    <path d="M18.2 14.5C20 13.5 22.5 13.5 23.5 13.6L21.5 35.5H18.5L18.2 14.5Z" fill="${glassHighlight}"/>
    <!-- Detalhe de LED azulado no centro -->
    <circle cx="24" cy="9.2" r="1" fill="#38BDF8"/>
    <!-- Barra LED traseira contínua -->
    <path d="M15.5 40.8H32.5" stroke="#EF4444" stroke-width="2.3" stroke-linecap="round"/>
  </svg>`;
}
