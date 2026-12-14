import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Check,
  Copy,
  CreditCard,
  Edit3,
  MessageCircle,
  Navigation,
  Plus,
  QrCode,
  Share2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { AddressAutocomplete } from './AddressAutocomplete';
import { ErrorBoundary } from './ErrorBoundary';
import { LeafletMap, type MapMarkerItem } from './LeafletMap';
import { BRAND_NAME } from '../lib/brand';
import {
  buildWhatsAppUrl,
  calculateRoute,
  computeRideFare,
  formatCurrency,
  parseBrDecimal,
  reverseGeocode,
} from '../lib/geo';
import {
  generateEstimateShareCard,
  generatePixPayload,
  generateQrDataUrl,
} from '../lib/pix';
import type {
  CentralSettings,
  FarePreset,
  GeoSuggestion,
  InstallmentInterest,
  PaymentMethod,
  RideStop,
} from '../types';

interface EstimarTabProps {
  presets: FarePreset[];
  onSavePresets: (next: FarePreset[]) => void;
  installmentRates: InstallmentInterest[];
  onSaveInstallmentRates: (next: InstallmentInterest[]) => void;
  driverName: string;
  driverPixKey: string;
  driverPixCity: string;
  onSaveDriverPix: (key: string, city: string) => void;
  centralSettings: CentralSettings;
  isAdminUser?: boolean;
}

export const EstimarTab: React.FC<EstimarTabProps> = ({
  presets,
  onSavePresets,
  installmentRates,
  onSaveInstallmentRates,
  driverName,
  driverPixKey,
  driverPixCity,
  onSaveDriverPix,
  centralSettings,
  isAdminUser = false,
}) => {
  const [originText, setOriginText] = useState('');
  const [destText, setDestText] = useState('');
  const [originCoord, setOriginCoord] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [destCoord, setDestCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [stops, setStops] = useState<RideStop[]>([]);
  const [stopText, setStopText] = useState('');
  const [stopCoord, setStopCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [pickingMode, setPickingMode] = useState<'origin' | 'dest' | 'stop' | null>(null);

  const [routeCoords, setRouteCoords] = useState<[number, number][]>([]);
  const [distanceKm, setDistanceKm] = useState<number>(0);
  const [durationMin, setDurationMin] = useState<number>(0);
  const [routeSource, setRouteSource] = useState<'osrm' | 'haversine' | null>(null);
  const [calculating, setCalculating] = useState(false);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    presets[0]?.id || 'urbano'
  );
  const [editingPresets, setEditingPresets] = useState(false);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');
  const [installments, setInstallments] = useState<number>(1);
  const [debitFeeInput, setDebitFeeInput] = useState<string>('1.99');
  const [editingRates, setEditingRates] = useState(false);

  const [clientPhone, setClientPhone] = useState('');
  const [pixQrUrl, setPixQrUrl] = useState('');
  const [pixPayload, setPixPayload] = useState('');
  const [copiedPix, setCopiedPix] = useState(false);
  const [sharingCard, setSharingCard] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState('');

  const activePreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || presets[0],
    [presets, selectedPresetId]
  );

  const hasRouteCalculated = Boolean(originCoord && destCoord && distanceKm > 0);

  const baseFareEstimate = useMemo(() => {
    if (!activePreset || !hasRouteCalculated) return 0;
    return computeRideFare({
      baseFare: activePreset.baseFare,
      perKm: activePreset.perKm,
      perMin: activePreset.perMin,
      minFare: activePreset.minFare,
      distanceKm,
      movingMin: durationMin,
      stopsCount: stops.length,
    }).total;
  }, [activePreset, hasRouteCalculated, distanceKm, durationMin, stops.length]);

  const activeRate = useMemo(() => {
    return (
      installmentRates.find((r) => r.installments === installments)?.ratePercent ?? 0
    );
  }, [installmentRates, installments]);

  const debitFeePercent = useMemo(
    () => parseBrDecimal(debitFeeInput),
    [debitFeeInput]
  );

  const totalWithInterest = useMemo(() => {
    if (paymentMethod === 'credito') {
      return Number((baseFareEstimate * (1 + activeRate / 100)).toFixed(2));
    }
    if (paymentMethod === 'debito') {
      return Number((baseFareEstimate * (1 + debitFeePercent / 100)).toFixed(2));
    }
    return baseFareEstimate;
  }, [baseFareEstimate, paymentMethod, activeRate, debitFeePercent]);

  const perInstallmentValue = useMemo(() => {
    return Number((totalWithInterest / Math.max(1, installments)).toFixed(2));
  }, [totalWithInterest, installments]);

  const activePixKey = driverPixKey.trim() || centralSettings.pixKey.trim();
  const activePixCity = driverPixCity.trim() || centralSettings.pixCity || 'São Paulo';

  useEffect(() => {
    if (!originCoord || !destCoord) {
      setRouteCoords([]);
      setDistanceKm(0);
      setDurationMin(0);
      setRouteSource(null);
      return;
    }
    setCalculating(true);
    void calculateRoute(originCoord, destCoord, stops)
      .then((res) => {
        setDistanceKm(res.distanceKm);
        setDurationMin(res.durationMin);
        setRouteCoords(res.coordinates);
        setRouteSource(res.source);
      })
      .finally(() => setCalculating(false));
  }, [originCoord, destCoord, stops]);

  useEffect(() => {
    if (paymentMethod !== 'pix' || !activePixKey || baseFareEstimate <= 0) {
      setPixPayload('');
      setPixQrUrl('');
      return;
    }
    const payload = generatePixPayload({
      key: activePixKey,
      merchantName: driverName || BRAND_NAME,
      merchantCity: activePixCity,
      amount: baseFareEstimate,
    });
    setPixPayload(payload);
    void generateQrDataUrl(payload, 220).then(setPixQrUrl);
  }, [paymentMethod, activePixKey, activePixCity, driverName, baseFareEstimate]);

  const handleMapClick = (lat: number, lng: number) => {
    if (!pickingMode) return;
    const target = pickingMode;
    setPickingMode(null);
    void reverseGeocode(lat, lng).then((addr) => {
      if (target === 'origin') {
        setOriginText(addr);
        setOriginCoord({ lat, lng });
      } else if (target === 'dest') {
        setDestText(addr);
        setDestCoord({ lat, lng });
      } else if (target === 'stop') {
        setStops((prev) => [
          ...prev,
          { id: String(Date.now()), address: addr, lat, lng },
        ]);
      }
    });
  };

  // Permite arrastar o pino verde (origem) ou vermelho (destino) direto no mapa
  const handleMarkerDragEnd = (id: string, lat: number, lng: number) => {
    void reverseGeocode(lat, lng).then((addr) => {
      if (id === 'origin') {
        setOriginText(addr);
        setOriginCoord({ lat, lng });
      } else if (id === 'dest') {
        setDestText(addr);
        setDestCoord({ lat, lng });
      }
    });
  };

  const markers: MapMarkerItem[] = useMemo(() => {
    const list: MapMarkerItem[] = [];
    if (originCoord) {
      list.push({
        id: 'origin',
        lat: originCoord.lat,
        lng: originCoord.lng,
        label: `Origem: ${originText || 'Ponto de embarque'}`,
        kind: 'origin',
        draggable: true,
      });
    }
    stops.forEach((s, idx) => {
      list.push({
        id: `stop_${s.id}`,
        lat: s.lat,
        lng: s.lng,
        label: `Parada ${idx + 1}: ${s.address}`,
        kind: 'stop',
        stopOrder: idx + 1,
      });
    });
    if (destCoord) {
      list.push({
        id: 'dest',
        lat: destCoord.lat,
        lng: destCoord.lng,
        label: `Destino: ${destText || 'Ponto final'}`,
        kind: 'dest',
        draggable: true,
      });
    }
    return list;
  }, [originCoord, destCoord, originText, destText, stops]);

  const handleUpdatePresetField = (
    field: keyof Omit<FarePreset, 'id' | 'name'>,
    val: string
  ) => {
    const num = Math.max(0, parseFloat(val) || 0);
    onSavePresets(
      presets.map((p) => (p.id === activePreset.id ? { ...p, [field]: num } : p))
    );
  };

  const handleUpdateInstallmentRate = (numInstallments: number, val: string) => {
    const rate = Math.max(0, parseFloat(val) || 0);
    onSaveInstallmentRates(
      installmentRates.map((item) =>
        item.installments === numInstallments
          ? { ...item, ratePercent: rate }
          : item
      )
    );
  };

  const handleCopyPix = async () => {
    if (!pixPayload) return;
    await navigator.clipboard.writeText(pixPayload);
    setCopiedPix(true);
    window.setTimeout(() => setCopiedPix(false), 2000);
  };

  const paymentLabel =
    paymentMethod === 'pix'
      ? 'Pix Instantâneo'
      : paymentMethod === 'dinheiro'
      ? 'Dinheiro'
      : paymentMethod === 'debito'
      ? `Débito (+${debitFeePercent.toFixed(2)}%)`
      : `Crédito ${installments}x de ${formatCurrency(perInstallmentValue)}`;

  const handleSendWhatsApp = () => {
    const lines = [
      `*${BRAND_NAME} — Orçamento de Corrida*`,
      `Motorista: ${driverName || `Motorista ${BRAND_NAME}`}`,
      `Origem: ${originText || 'A combinar'}`,
      ...(stops.length > 0
        ? [`Paradas extras (${stops.length}): ${stops.map((s) => s.address).join(' | ')}`]
        : []),
      `Destino: ${destText || 'A combinar'}`,
      `Distância: ${distanceKm.toFixed(1)} km (${durationMin} min)`,
      `Valor: *${formatCurrency(totalWithInterest)}*`,
      `Pagamento: ${paymentLabel}`,
    ];
    if (paymentMethod === 'pix' && pixPayload) {
      lines.push('', `Pix Copia e Cola:`, pixPayload);
    }
    window.open(
      buildWhatsAppUrl(clientPhone, lines.join('\n')),
      '_blank',
      'noopener,noreferrer'
    );
  };

  const handleGenerateVisualCard = async () => {
    setSharingCard(true);
    setFeedbackMsg('');
    try {
      const blob = await generateEstimateShareCard({
        driverName: driverName || `Motorista ${BRAND_NAME}`,
        origin: originText || 'Origem não informada',
        dest: destText || 'Destino não informado',
        distanceKm,
        durationMin,
        fare: totalWithInterest,
        paymentLabel,
        pixQrDataUrl: paymentMethod === 'pix' ? pixQrUrl : undefined,
      });
      if (!blob) throw new Error('Não foi possível gerar a imagem.');

      const file = new File([blob], 'orcamento-driver-mobilidade.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `Orçamento ${BRAND_NAME}`,
          text: `Corrida estimada em ${formatCurrency(totalWithInterest)}`,
          files: [file],
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'orcamento-driver-mobilidade.png';
        a.click();
        URL.revokeObjectURL(url);
        setFeedbackMsg('Cartão visual baixado! Envie a imagem no WhatsApp do cliente.');
      }
    } catch {
      setFeedbackMsg('Cartão visual salvo para envio.');
    } finally {
      setSharingCard(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 sm:gap-5">
      {/* 1. Primeiro: Tabela de Tarifas */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight text-zinc-950 dark:text-white">
              Estimar Corrida
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-200 break-words">
              Escolha a tabela de tarifa e defina embarque e destino
            </p>
          </div>
          {calculating && (
            <span className="text-xs font-semibold text-[#16A34A] dark:text-emerald-300">
              Calculando rota...
            </span>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
              Tabela de Tarifa
            </span>
            {isAdminUser && (
              <button
                type="button"
                onClick={() => setEditingPresets((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-950 dark:text-white hover:underline whitespace-nowrap"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {editingPresets ? 'Concluir edição' : 'Editar valores'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 w-full min-w-0">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPresetId(p.id)}
                className={`min-h-[44px] min-w-0 rounded-xl px-1.5 sm:px-2.5 py-2 text-xs font-semibold transition-colors truncate ${
                  selectedPresetId === p.id
                    ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                    : 'bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          {isAdminUser && editingPresets && activePreset && (
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl bg-[#F6F6F6] dark:bg-[#09090B] p-3 border border-[#E5E7EB] dark:border-zinc-700">
              <div>
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                  Bandeirada (R$)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={activePreset.baseFare}
                  onChange={(e) => handleUpdatePresetField('baseFare', e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 py-1.5 text-xs text-zinc-950 dark:text-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                  Por Km (R$)
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={activePreset.perKm}
                  onChange={(e) => handleUpdatePresetField('perKm', e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 py-1.5 text-xs text-zinc-950 dark:text-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                  Por Min (R$)
                </label>
                <input
                  type="number"
                  step="0.05"
                  value={activePreset.perMin}
                  onChange={(e) => handleUpdatePresetField('perMin', e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 py-1.5 text-xs text-zinc-950 dark:text-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                  Mínima (R$)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={activePreset.minFare}
                  onChange={(e) => handleUpdatePresetField('minFare', e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 py-1.5 text-xs text-zinc-950 dark:text-white tabular-nums"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Logo abaixo: Origem e Destino */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-3">
        <div className="flex gap-2.5 sm:gap-3 w-full min-w-0">
          <div
            className="flex flex-col items-center pt-10 pb-5 shrink-0"
            aria-hidden="true"
          >
            <span className="h-3 w-3 rounded-full bg-[#16A34A] ring-4 ring-[#16A34A]/15" />
            <span className="my-1.5 w-0.5 flex-1 bg-zinc-300 dark:bg-zinc-700" />
            <span className="h-3 w-3 rounded-sm bg-[#DC2626] ring-4 ring-[#DC2626]/15" />
          </div>

          <div className="flex-1 min-w-0 space-y-3.5">
            <AddressAutocomplete
              label="Origem (Embarque)"
              value={originText}
              onChangeText={(txt) => {
                setOriginText(txt);
                if (!txt.trim()) setOriginCoord(null);
              }}
              onSelectLocation={(loc: GeoSuggestion) =>
                setOriginCoord({ lat: loc.lat, lng: loc.lng })
              }
              onRequestMapPick={() =>
                setPickingMode((prev) => (prev === 'origin' ? null : 'origin'))
              }
              isPickingOnMap={pickingMode === 'origin'}
              allowGps
              placeholder="Endereço de partida ou use o GPS..."
            />

            <AddressAutocomplete
              label="Destino"
              value={destText}
              onChangeText={(txt) => {
                setDestText(txt);
                if (!txt.trim()) setDestCoord(null);
              }}
              onSelectLocation={(loc: GeoSuggestion) =>
                setDestCoord({ lat: loc.lat, lng: loc.lng })
              }
              onRequestMapPick={() =>
                setPickingMode((prev) => (prev === 'dest' ? null : 'dest'))
              }
              isPickingOnMap={pickingMode === 'dest'}
              placeholder="Endereço final do passageiro..."
            />

            {/* Paradas extras opcionais (+10% bandeirada por parada) */}
            <div className="space-y-2 pt-1 border-t border-zinc-100 dark:border-zinc-800">
              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <AddressAutocomplete
                    label={`Parada extra (${stops.length})`}
                    value={stopText}
                    onChangeText={(txt) => {
                      setStopText(txt);
                      if (!txt.trim()) setStopCoord(null);
                    }}
                    onSelectLocation={(loc: GeoSuggestion) =>
                      setStopCoord({ lat: loc.lat, lng: loc.lng })
                    }
                    onRequestMapPick={() =>
                      setPickingMode((prev) => (prev === 'stop' ? null : 'stop'))
                    }
                    isPickingOnMap={pickingMode === 'stop'}
                    placeholder="Adicionar parada intermediária opcional..."
                  />
                </div>
                <button
                  type="button"
                  disabled={!stopCoord || !stopText.trim()}
                  onClick={() => {
                    if (!stopCoord || !stopText.trim()) return;
                    setStops((prev) => [
                      ...prev,
                      {
                        id: String(Date.now()),
                        address: stopText.trim(),
                        lat: stopCoord.lat,
                        lng: stopCoord.lng,
                      },
                    ]);
                    setStopText('');
                    setStopCoord(null);
                  }}
                  className="inline-flex min-h-[42px] shrink-0 items-center gap-1 rounded-xl bg-amber-600 px-3 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Parada
                </button>
              </div>
              {stops.length > 0 && (
                <div className="space-y-1">
                  {stops.map((s, idx) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#F6F6F6] dark:bg-[#09090B] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="truncate text-zinc-800 dark:text-zinc-200">
                        <strong className="text-amber-600 dark:text-amber-300">
                          P{idx + 1}:
                        </strong>{' '}
                        {s.address}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setStops((prev) => prev.filter((item) => item.id !== s.id))
                        }
                        className="text-zinc-500 hover:text-red-600 shrink-0"
                        aria-label="Remover parada"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Abaixo: Mapa da Rota Estimada */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-zinc-950 dark:text-white">
            <Navigation className="h-4 w-4 shrink-0 text-zinc-950 dark:text-white" />
            Mapa da Rota Estimada
          </div>
          {pickingMode && (
            <span className="text-xs font-semibold text-[#DC2626] dark:text-red-400">
              Toque no mapa para marcar{' '}
              {pickingMode === 'origin'
                ? 'a origem'
                : pickingMode === 'stop'
                ? 'a parada extra'
                : 'o destino'}
            </span>
          )}
        </div>

        <ErrorBoundary fallbackTitle="Mapa indisponível" compact>
          <LeafletMap
            markers={markers}
            routeCoords={routeCoords}
            onMapClick={handleMapClick}
            onMarkerDragEnd={handleMarkerDragEnd}
            heightClass="h-[260px] sm:h-[320px] landscape:h-[58dvh] lg:h-[380px]"
          />
        </ErrorBoundary>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-200">
          <span>Verde (E): Embarque · Âmbar (P): Paradas · Vermelho (D): Destino</span>
          {(originCoord || destCoord || stops.length > 0) && (
            <button
              type="button"
              onClick={() => {
                setOriginText('');
                setDestText('');
                setOriginCoord(null);
                setDestCoord(null);
                setStops([]);
                setStopText('');
                setStopCoord(null);
                setRouteCoords([]);
                setDistanceKm(0);
                setDurationMin(0);
              }}
              className="font-semibold text-[#DC2626] dark:text-red-300 hover:underline"
            >
              Limpar trajeto
            </button>
          )}
        </div>
      </div>

      {/* 4. Abaixo do Mapa: Formas de Pagamento & Envio */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5 space-y-4">
        <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
          Formas de Pagamento
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full min-w-0">
          {(
            [
              { id: 'pix', label: 'Pix QR Code' },
              { id: 'credito', label: 'Crédito' },
              { id: 'debito', label: 'Débito' },
              { id: 'dinheiro', label: 'Dinheiro' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPaymentMethod(opt.id)}
              className={`min-h-[44px] min-w-0 rounded-xl px-2.5 sm:px-3 py-2 text-xs font-semibold transition-colors truncate ${
                paymentMethod === opt.id
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'bg-[#F6F6F6] dark:bg-[#18181B] text-zinc-800 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {paymentMethod === 'pix' && (
          <div className="rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                  Chave Pix do Motorista
                </label>
                <input
                  type="text"
                  value={driverPixKey}
                  onChange={(e) => onSaveDriverPix(e.target.value, driverPixCity)}
                  placeholder="CPF, telefone, e-mail ou aleatória"
                  className="w-full min-h-[42px] rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 text-xs text-zinc-950 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-200 mb-1">
                  Cidade do Recebedor
                </label>
                <input
                  type="text"
                  value={driverPixCity}
                  onChange={(e) => onSaveDriverPix(driverPixKey, e.target.value)}
                  placeholder="Ex: São Paulo"
                  className="w-full min-h-[42px] rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-3 text-xs text-zinc-950 dark:text-white"
                />
              </div>
            </div>

            {activePixKey ? (
              pixQrUrl ? (
                <div className="flex flex-col sm:flex-row items-center gap-4 pt-1">
                  <img
                    src={pixQrUrl}
                    alt="QR Code Pix da corrida"
                    className="h-32 w-32 rounded-xl border border-[#E5E7EB] bg-white p-1.5 shrink-0"
                  />
                  <div className="flex-1 w-full min-w-0 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                      <QrCode className="h-4 w-4 shrink-0 text-emerald-500" />
                      Pix EMV Instantâneo
                    </div>
                    <input
                      type="text"
                      readOnly
                      value={pixPayload}
                      className="w-full min-w-0 rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 py-2 font-mono text-[11px] text-zinc-900 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyPix()}
                      className="inline-flex min-h-[42px] max-w-full items-center gap-1.5 rounded-xl bg-zinc-950 dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-zinc-950 hover:opacity-90"
                    >
                      {copiedPix ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}
                      <span className="truncate">{copiedPix ? 'Código Pix copiado' : 'Copiar Pix Copia e Cola'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-zinc-600 dark:text-zinc-200">
                  Preencha origem e destino para calcular o valor e gerar o QR Code Pix.
                </p>
              )
            ) : (
              <p className="text-xs text-amber-600 dark:text-amber-300">
                Informe sua chave Pix acima para gerar o QR Code automático.
              </p>
            )}
          </div>
        )}

        {paymentMethod === 'debito' && (
          <div className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-zinc-900 dark:text-white">
                Taxa da Maquininha — Débito (%)
              </div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                {isAdminUser
                  ? 'Percentual editável aplicado sobre a corrida no débito'
                  : 'Percentual definido pela Central aplicado sobre a corrida no débito'}
              </div>
            </div>
            <input
              type="text"
              inputMode="decimal"
              value={debitFeeInput}
              readOnly={!isAdminUser}
              disabled={!isAdminUser}
              onChange={(e) => {
                if (isAdminUser) setDebitFeeInput(e.target.value);
              }}
              className="w-24 min-h-[38px] rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2.5 text-xs font-bold text-zinc-950 dark:text-white tabular-nums disabled:opacity-75"
            />
          </div>
        )}

        {paymentMethod === 'credito' && (
          <div className="w-full min-w-0 rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-100 min-w-0">
                <CreditCard className="h-4 w-4 text-[#D61F1F] dark:text-red-400 shrink-0" />
                <span className="truncate">Simulador de Parcelamento (1x a 12x)</span>
              </div>
              {isAdminUser && (
                <button
                  type="button"
                  onClick={() => setEditingRates((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-950 dark:text-white hover:underline shrink-0"
                >
                  <Edit3 className="h-3 w-3" />
                  {editingRates ? 'Fechar juros' : 'Editar juros %'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 min-[390px]:grid-cols-3 sm:grid-cols-4 gap-2 w-full min-w-0">
              {installmentRates.map((item) => {
                const val =
                  (baseFareEstimate * (1 + item.ratePercent / 100)) / item.installments;
                return (
                  <button
                    key={item.installments}
                    type="button"
                    onClick={() => setInstallments(item.installments)}
                    className={`min-w-0 rounded-xl border p-2 text-left transition-colors ${
                      installments === item.installments
                        ? 'border-zinc-950 dark:border-white bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                        : 'border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] text-zinc-900 dark:text-zinc-100'
                    }`}
                  >
                    <div className="text-xs font-bold tabular-nums truncate">
                      {item.installments}x {formatCurrency(val)}
                    </div>
                    <div
                      className={`text-[10px] tabular-nums truncate ${
                        installments === item.installments
                          ? 'opacity-90'
                          : 'text-zinc-600 dark:text-zinc-200'
                      }`}
                    >
                      {item.ratePercent === 0 ? 'Sem juros' : `+${item.ratePercent}%`}
                    </div>
                  </button>
                );
              })}
            </div>

            {isAdminUser && editingRates && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-2 border-t border-[#E5E7EB] dark:border-zinc-700 w-full min-w-0">
                {installmentRates.map((item) => (
                  <div key={item.installments} className="min-w-0">
                    <label className="block text-[10px] font-medium text-zinc-600 dark:text-zinc-200 mb-0.5 truncate">
                      {item.installments}x (%)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={item.ratePercent}
                      onChange={(e) =>
                        handleUpdateInstallmentRate(item.installments, e.target.value)
                      }
                      className="w-full min-w-0 rounded-lg border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] px-2 py-1 text-xs text-zinc-950 dark:text-white tabular-nums"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Envio WhatsApp & Cartão Visual */}
        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-700 space-y-3 w-full min-w-0">
          <input
            type="tel"
            value={clientPhone}
            onChange={(e) => setClientPhone(e.target.value)}
            placeholder="WhatsApp do cliente (opcional, ex: 11999998888)"
            className="w-full min-w-0 min-h-[46px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 text-sm text-zinc-950 dark:text-white focus:border-zinc-950 dark:focus:border-white focus:outline-none"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full min-w-0">
            <button
              type="button"
              onClick={handleSendWhatsApp}
              className="inline-flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white text-brand-crisp hover:bg-emerald-500 transition-colors"
            >
              <MessageCircle className="h-4 w-4 shrink-0" />
              <span className="truncate">Enviar no WhatsApp</span>
            </button>
            <button
              type="button"
              onClick={() => void handleGenerateVisualCard()}
              disabled={sharingCard}
              className="inline-flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-zinc-950 dark:bg-white px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white dark:text-zinc-950 hover:opacity-90 transition-opacity"
            >
              {sharingCard ? (
                <Calculator className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Share2 className="h-4 w-4 shrink-0" />
              )}
              <span className="truncate">Card Visual com Logo</span>
            </button>
          </div>

          {feedbackMsg && (
            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-300">
              {feedbackMsg}
            </p>
          )}
        </div>
      </div>

      {/* 5. Por último: Tarifa Estimada */}
      <div className="w-full min-w-0 rounded-2xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-200">
              Tarifa Estimada {routeSource ? `(${routeSource.toUpperCase()})` : ''}
            </span>
            <div className="mt-0.5 text-3xl sm:text-4xl font-extrabold text-zinc-950 dark:text-white tabular-nums break-words">
              {formatCurrency(totalWithInterest)}
            </div>
          </div>
          <div className="text-right text-xs font-medium text-zinc-700 dark:text-zinc-200 tabular-nums shrink-0">
            <div className="font-bold text-sm text-zinc-950 dark:text-white">
              {distanceKm.toFixed(1)} km
            </div>
            <div>{durationMin} min estimados</div>
          </div>
        </div>
      </div>
    </div>
  );
};
