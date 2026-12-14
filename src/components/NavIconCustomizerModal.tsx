import React, { useState } from 'react';
import { Check, Palette, RotateCw, X } from 'lucide-react';
import {
  NAV_ICON_COLOR_PALETTE,
  NAV_ICON_MODELS,
  normalizeNavIconModel,
  sanitizeHexColor,
} from '../lib/navIcons';
import type { NavIconModel, NavIconPreference } from '../types';

interface NavIconSvgProps {
  model: NavIconModel | unknown;
  color: string;
  size?: number;
  rotationDeg?: number;
}

function isLightHex(hex: string): boolean {
  const clean = sanitizeHexColor(hex, '#10B981').slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.65;
}

/**
 * Componente SVG vetorial puro em React para pré-visualização instantânea
 * dos 4 modelos (Seta Destacada, Hatch, Sedã e Carro Elétrico).
 */
export const NavIconSvg: React.FC<NavIconSvgProps> = ({
  model: rawModel,
  color,
  size = 44,
  rotationDeg = 0,
}) => {
  const model = normalizeNavIconModel(rawModel);
  const body = sanitizeHexColor(color, '#10B981');
  const lightBody = isLightHex(body);
  const outline = lightBody ? '#09090B' : '#FFFFFF';
  const subtleStroke = lightBody ? '#18181B' : '#09090B';
  const glass = '#0F172A';
  const glassHighlight = 'rgba(255,255,255,0.22)';

  const wrapperStyle: React.CSSProperties = {
    transform: `rotate(${rotationDeg}deg)`,
    transition: 'transform 0.3s ease-out',
    filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.45))',
  };

  if (model === 'seta') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        style={wrapperStyle}
        aria-hidden="true"
      >
        <circle cx="24" cy="24" r="21" fill="#09090B" stroke="#FFFFFF" strokeWidth="3" />
        <circle
          cx="24"
          cy="24"
          r="17.5"
          stroke={body}
          strokeWidth="1.6"
          strokeOpacity="0.7"
        />
        <path
          d="M24 9L35.5 34.5L24 29L12.5 34.5L24 9Z"
          fill={body}
          stroke={outline}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path d="M24 12.2L29.5 29L24 26.5V12.2Z" fill="#FFFFFF" fillOpacity="0.28" />
      </svg>
    );
  }

  if (model === 'hatch') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        style={wrapperStyle}
        aria-hidden="true"
      >
        <rect
          x="10.5"
          y="6.5"
          width="27"
          height="35"
          rx="9"
          fill="none"
          stroke={outline}
          strokeWidth="2"
          strokeOpacity="0.88"
        />
        <path d="M9 17.5L12.8 18.4V20.6L9 19.8Z" fill={body} stroke={subtleStroke} strokeWidth="1" />
        <path d="M39 17.5L35.2 18.4V20.6L39 19.8Z" fill={body} stroke={subtleStroke} strokeWidth="1" />
        <path
          d="M12 15C12 10 16.2 8 24 8C31.8 8 36 10 36 15V34.5C36 38.2 33 40 29 40H19C15 40 12 38.2 12 34.5V15Z"
          fill={body}
          stroke={subtleStroke}
          strokeWidth="1.5"
        />
        <path d="M14.2 10.2C15.8 9.2 17.8 9.2 19 9.8L18.2 11.5H14.5L14.2 10.2Z" fill="#FEF08A" />
        <path d="M33.8 10.2C32.2 9.2 30.2 9.2 29 9.8L29.8 11.5H33.5L33.8 10.2Z" fill="#FEF08A" />
        <path
          d="M15.4 16.5C15.8 14.8 18 14 24 14C30 14 32.2 14.8 32.6 16.5L31.4 22.5H16.6L15.4 16.5Z"
          fill={glass}
        />
        <path d="M17.2 16L21.8 15.4L20.4 21.5H17.2V16Z" fill={glassHighlight} />
        <rect x="16.6" y="22.5" width="14.8" height="10.2" rx="2.5" fill={body} stroke={subtleStroke} strokeWidth="1" />
        <path
          d="M16.8 33H31.2L30.4 36.8C29.8 37.5 27.6 37.8 24 37.8C20.4 37.8 18.2 37.5 17.6 36.8L16.8 33Z"
          fill={glass}
        />
        <path d="M15.5 38.2H32.5" stroke={subtleStroke} strokeOpacity="0.35" strokeWidth="1.4" strokeLinecap="round" />
        <rect x="13.8" y="38.2" width="4.8" height="2" rx="1" fill="#EF4444" />
        <rect x="29.4" y="38.2" width="4.8" height="2" rx="1" fill="#EF4444" />
      </svg>
    );
  }

  if (model === 'seda') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        style={wrapperStyle}
        aria-hidden="true"
      >
        <rect
          x="11.5"
          y="2.5"
          width="25"
          height="43"
          rx="8.5"
          fill="none"
          stroke={outline}
          strokeWidth="2"
          strokeOpacity="0.88"
        />
        <path d="M9.5 15L13 16V18.5L9.5 17.6Z" fill={body} stroke={subtleStroke} strokeWidth="1" />
        <path d="M38.5 15L35 16V18.5L38.5 17.6Z" fill={body} stroke={subtleStroke} strokeWidth="1" />
        <rect x="13" y="4" width="22" height="40" rx="7.5" fill={body} stroke={subtleStroke} strokeWidth="1.5" />
        <path d="M14.5 6C16 5.2 18 5.2 19.2 5.8L18.5 7.4H14.8L14.5 6Z" fill="#FEF08A" />
        <path d="M33.5 6C32 5.2 30 5.2 28.8 5.8L29.5 7.4H33.2L33.5 6Z" fill="#FEF08A" />
        <path
          d="M15.8 14C16 12.6 18 11.8 24 11.8C30 11.8 32 12.6 32.2 14L31 20H17L15.8 14Z"
          fill={glass}
        />
        <path d="M17.5 13.5L22 13L20.5 19H17.5V13.5Z" fill={glassHighlight} />
        <rect x="17" y="20" width="14" height="10" rx="2" fill={body} stroke={subtleStroke} strokeWidth="1" />
        <path
          d="M16.8 30.2H31.2L30.2 35.4C29.5 36 27 36.4 24 36.4C21 36.4 18.5 36 17.8 35.4L16.8 30.2Z"
          fill={glass}
        />
        <path d="M15.8 39.2H32.2" stroke={subtleStroke} strokeOpacity="0.28" strokeWidth="1.2" strokeLinecap="round" />
        <rect x="14" y="41.5" width="5" height="2" rx="1" fill="#EF4444" />
        <rect x="29" y="41.5" width="5" height="2" rx="1" fill="#EF4444" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      style={wrapperStyle}
      aria-hidden="true"
    >
      <rect
        x="11"
        y="3.5"
        width="26"
        height="41"
        rx="9.5"
        fill="none"
        stroke={outline}
        strokeWidth="2"
        strokeOpacity="0.9"
      />
      <path d="M9.5 16L13 16.8V19L9.5 18.2Z" fill={body} stroke={subtleStroke} strokeWidth="1" />
      <path d="M38.5 16L35 16.8V19L38.5 18.2Z" fill={body} stroke={subtleStroke} strokeWidth="1" />
      <rect x="12.5" y="5" width="23" height="38" rx="8.5" fill={body} stroke={subtleStroke} strokeWidth="1.5" />
      <path
        d="M15.5 7.5C18.5 6.4 29.5 6.4 32.5 7.5"
        stroke="#38BDF8"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <path
        d="M16 14.5C16.2 12.2 19 11 24 11C29 11 31.8 12.2 32 14.5L31.4 35.5C31 37.5 28.5 38.5 24 38.5C19.5 38.5 17 37.5 16.6 35.5L16 14.5Z"
        fill={glass}
      />
      <path
        d="M18.2 14.5C20 13.5 22.5 13.5 23.5 13.6L21.5 35.5H18.5L18.2 14.5Z"
        fill={glassHighlight}
      />
      <circle cx="24" cy="9.2" r="1" fill="#38BDF8" />
      <path d="M15.5 40.8H32.5" stroke="#EF4444" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
};

interface NavIconCustomizerModalProps {
  open: boolean;
  onClose: () => void;
  value: NavIconPreference;
  onChange: (next: NavIconPreference) => void;
}

export const NavIconCustomizerModal: React.FC<NavIconCustomizerModalProps> = ({
  open,
  onClose,
  value,
  onChange,
}) => {
  const [previewAngle, setPreviewAngle] = useState(0);

  if (!open) return null;

  const normalizedModel = normalizeNavIconModel(value.model);
  const activeModelMeta =
    NAV_ICON_MODELS.find((m) => m.id === normalizedModel) || NAV_ICON_MODELS[0];

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/70 p-2.5 sm:p-4 backdrop-blur-sm overscroll-contain"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[85dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-3xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-extrabold text-zinc-950 dark:text-white flex items-center gap-2">
              <Palette className="h-5 w-5 text-emerald-600 dark:text-emerald-300 shrink-0" />
              <span className="truncate">Personalizar Ícone no Mapa</span>
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
              Escolha um dos 4 modelos e a cor que aparece no GPS durante as corridas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5E7EB] dark:border-zinc-700 text-zinc-600 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white"
            aria-label="Fechar seletor de ícone"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Pré-visualização em tempo real sobre fundo simulando satélite + paleta de cores */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch w-full min-w-0">
          <div className="sm:col-span-5 relative overflow-hidden rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-gradient-to-br from-emerald-950 via-zinc-900 to-zinc-800 p-4 flex flex-col items-center justify-center min-h-[136px] min-w-0">
            <div
              className="pointer-events-none absolute inset-0 opacity-25"
              style={{
                backgroundImage:
                  'linear-gradient(125deg, transparent 44%, #ffffff 45%, #ffffff 47%, transparent 48%)',
              }}
            />
            <div className="relative z-10 flex flex-col items-center gap-2">
              <NavIconSvg
                model={normalizedModel}
                color={value.color}
                size={64}
                rotationDeg={previewAngle}
              />
              <span className="text-[11px] font-semibold text-zinc-200 text-center break-words">
                {activeModelMeta.label} · {value.color}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPreviewAngle((a) => (a + 45) % 360)}
              className="mt-2 inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/25 transition-colors"
            >
              <RotateCw className="h-3 w-3" />
              Testar rotação ({previewAngle}°)
            </button>
          </div>

          {/* Paleta Rápida de 8 Cores + Seletor Livre */}
          <div className="sm:col-span-7 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 sm:p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-zinc-950 dark:text-white">
                Cor do Ícone
              </span>
              <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-200 tabular-nums">
                {value.color}
              </span>
            </div>

            <div className="grid grid-cols-2 min-[380px]:grid-cols-4 gap-2 w-full min-w-0">
              {NAV_ICON_COLOR_PALETTE.map((swatch) => {
                const selected =
                  value.color.toUpperCase() === swatch.hex.toUpperCase();
                const isDark =
                  swatch.hex === '#18181B' ||
                  swatch.hex === '#2563EB' ||
                  swatch.hex === '#D61F1F';
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    onClick={() =>
                      onChange({
                        model: normalizedModel,
                        color: swatch.hex.toUpperCase(),
                      })
                    }
                    className={`flex min-h-[42px] items-center gap-1.5 rounded-xl border px-2 py-1.5 text-[11px] font-semibold transition-all min-w-0 ${
                      selected
                        ? 'border-zinc-950 dark:border-white bg-white dark:bg-[#121214] ring-2 ring-emerald-500/40'
                        : 'border-[#E5E7EB] dark:border-zinc-700 bg-white/80 dark:bg-[#121214] hover:border-zinc-400'
                    }`}
                    title={swatch.name}
                  >
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-300 dark:border-zinc-600"
                      style={{ backgroundColor: swatch.hex }}
                    >
                      {selected && (
                        <Check
                          className={`h-3 w-3 ${
                            isDark ? 'text-white' : 'text-zinc-950'
                          }`}
                        />
                      )}
                    </span>
                    <span className="truncate text-zinc-800 dark:text-zinc-200">
                      {swatch.name}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <label
                htmlFor="custom-nav-color-picker"
                className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Ou escolha qualquer cor livre:
              </label>
              <input
                id="custom-nav-color-picker"
                type="color"
                value={sanitizeHexColor(value.color)}
                onChange={(e) =>
                  onChange({
                    model: normalizedModel,
                    color: sanitizeHexColor(e.target.value),
                  })
                }
                className="h-9 w-12 cursor-pointer rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-transparent p-0.5 shrink-0"
              />
            </div>
          </div>
        </div>

        {/* Grade dos 4 Modelos Distintos */}
        <div className="space-y-2.5 w-full min-w-0">
          <div className="text-xs font-bold text-zinc-950 dark:text-white">
            Escolha o Modelo no Mapa (4 opções)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full min-w-0">
            {NAV_ICON_MODELS.map((opt) => {
              const isSelected = normalizedModel === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onChange({
                      model: opt.id,
                      color: sanitizeHexColor(value.color),
                    })
                  }
                  className={`flex flex-col items-center justify-between gap-2 rounded-2xl border p-3 text-center transition-all min-h-[114px] min-w-0 ${
                    isSelected
                      ? 'border-zinc-950 dark:border-white bg-emerald-50/70 dark:bg-emerald-950/30 ring-2 ring-emerald-500/40'
                      : 'border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] hover:border-zinc-400 dark:hover:border-zinc-500'
                  }`}
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-900/90 p-1">
                    <NavIconSvg model={opt.id} color={value.color} size={38} />
                  </div>
                  <div className="min-w-0 w-full">
                    <div className="text-xs font-bold text-zinc-950 dark:text-white truncate">
                      {opt.label}
                    </div>
                    <div className="text-[10px] text-zinc-600 dark:text-zinc-200 truncate">
                      {opt.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Rodapé de confirmação */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-700">
          <span className="text-[11px] text-zinc-600 dark:text-zinc-200">
            Salvo automaticamente no aparelho e no seu perfil.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full sm:w-auto rounded-xl bg-zinc-950 dark:bg-white px-6 text-xs font-bold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            Pronto, usar no mapa
          </button>
        </div>
      </div>
    </div>
  );
};
