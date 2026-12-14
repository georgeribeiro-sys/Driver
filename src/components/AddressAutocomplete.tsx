import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Loader2, MapPin } from 'lucide-react';
import { reverseGeocode, searchAddresses } from '../lib/geo';
import type { GeoSuggestion } from '../types';

interface AddressAutocompleteProps {
  label: string;
  value: string;
  onChangeText: (val: string) => void;
  onSelectLocation: (loc: GeoSuggestion) => void;
  onRequestMapPick?: () => void;
  isPickingOnMap?: boolean;
  allowGps?: boolean;
  placeholder?: string;
}

export const AddressAutocomplete: React.FC<AddressAutocompleteProps> = ({
  label,
  value,
  onChangeText,
  onSelectLocation,
  onRequestMapPick,
  isPickingOnMap = false,
  allowGps = false,
  placeholder = 'Digite rua, número ou bairro...',
}) => {
  const [suggestions, setSuggestions] = useState<GeoSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, []);

  useEffect(() => {
    if (!showDropdown || value.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearching(true);
      void searchAddresses(value)
        .then((res) => setSuggestions(res))
        .finally(() => setSearching(false));
    }, 450);

    return () => window.clearTimeout(timer);
  }, [value, showDropdown]);

  const handleUseGps = () => {
    if (!('geolocation' in navigator)) return;
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        void reverseGeocode(latitude, longitude).then((address) => {
          onChangeText(address);
          onSelectLocation({ displayName: address, lat: latitude, lng: longitude });
          setShowDropdown(false);
          setGpsLoading(false);
        });
      },
      () => {
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 60000 }
    );
  };

  return (
    <div ref={rootRef} className="relative w-full min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5 min-w-0">
        <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-100 min-w-0">
          {label}
        </label>
        <div className="flex items-center gap-2 shrink-0">
          {allowGps && (
            <button
              type="button"
              onClick={handleUseGps}
              disabled={gpsLoading}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#16A34A] dark:text-emerald-300 hover:underline whitespace-nowrap"
            >
              {gpsLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Crosshair className="h-3 w-3" />
              )}
              Usar GPS
            </button>
          )}
          {onRequestMapPick && (
            <button
              type="button"
              onClick={onRequestMapPick}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                isPickingOnMap
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#18181B]'
              }`}
            >
              <MapPin className="h-3 w-3" />
              {isPickingOnMap ? 'Toque no mapa...' : 'Marcar pino'}
            </button>
          )}
        </div>
      </div>

      <div className="relative w-full min-w-0">
        <input
          type="text"
          value={value}
          onChange={(e) => {
            onChangeText(e.target.value);
            setShowDropdown(true);
          }}
          onFocus={() => setShowDropdown(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowDropdown(false);
          }}
          placeholder={placeholder}
          className="w-full min-w-0 min-h-[46px] rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-[#F6F6F6] dark:bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:border-zinc-950 dark:focus:border-white focus:bg-white dark:focus:bg-[#121214] focus:outline-none transition-colors"
        />
        {searching && (
          <Loader2 className="absolute right-3 top-3.5 h-4 w-4 animate-spin text-zinc-500 dark:text-zinc-300" />
        )}
      </div>

      {showDropdown && suggestions.length > 0 && (
        <div className="absolute z-40 mt-1.5 max-h-56 w-full overflow-y-auto overscroll-contain rounded-xl border border-[#E5E7EB] dark:border-zinc-700 bg-white dark:bg-[#121214] shadow-xl">
          {suggestions.map((item, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                onChangeText(item.displayName);
                onSelectLocation(item);
                setShowDropdown(false);
              }}
              className="flex w-full items-start gap-2.5 border-b border-zinc-100 dark:border-zinc-700 px-3.5 py-2.5 text-left text-xs text-zinc-900 dark:text-zinc-100 hover:bg-[#F6F6F6] dark:hover:bg-[#18181B] last:border-b-0"
            >
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A] dark:text-emerald-300" />
              <span className="line-clamp-2">{item.displayName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
