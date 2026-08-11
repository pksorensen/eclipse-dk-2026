'use client';

import { useEffect, useRef, useState } from 'react';

import type { SolLocation } from './use-sol-location';
import { LocateFixed, MapPin, Search } from 'lucide-react';

type Suggestion = {
    tekst: string;
    adgangsadresse: { x: number; y: number };
};

/**
 * Danish address lookup against DAWA (Danmarks Adressers Web API) — free, no key,
 * CORS-enabled. `adgangsadresser` rather than `adresser` so we get one hit per
 * street address instead of one per floor and door.
 */
export function AddressSearch({
    onPick,
    onLocate,
    geoStatus,
    placeholder = 'Skriv din adresse …',
    autoFocus = false,
    className = ''
}: {
    onPick: (location: SolLocation) => void;
    onLocate?: () => void;
    geoStatus?: 'idle' | 'locating' | 'denied' | 'unavailable';
    placeholder?: string;
    autoFocus?: boolean;
    className?: string;
}) {
    const [query, setQuery] = useState('');
    const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
    const [open, setOpen] = useState(false);
    const [highlighted, setHighlighted] = useState(0);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (query.trim().length < 2) {
            setSuggestions([]);

            return;
        }
        const controller = new AbortController();
        const timer = window.setTimeout(async () => {
            try {
                const response = await fetch(
                    `https://api.dataforsyningen.dk/adgangsadresser/autocomplete?q=${encodeURIComponent(
                        query
                    )}&per_side=6&fuzzy=`,
                    { signal: controller.signal }
                );
                if (!response.ok) return;
                const data = (await response.json()) as Suggestion[];
                setSuggestions(data);
                setHighlighted(0);
                setOpen(true);
            } catch {
                // Aborted or offline — leave the previous suggestions alone.
            }
        }, 180);

        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [query]);

    // Click outside closes the dropdown.
    useEffect(() => {
        function onDocumentClick(event: MouseEvent) {
            if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
        }
        document.addEventListener('mousedown', onDocumentClick);

        return () => document.removeEventListener('mousedown', onDocumentClick);
    }, []);

    function choose(suggestion: Suggestion) {
        onPick({
            lat: suggestion.adgangsadresse.y,
            lon: suggestion.adgangsadresse.x,
            label: suggestion.tekst,
            source: 'address'
        });
        setQuery(suggestion.tekst);
        setOpen(false);
    }

    return (
        <div ref={containerRef} className={`relative ${className}`}>
            <div className='flex items-center gap-2'>
                <div className='relative flex-1'>
                    <Search
                        className='pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-white/40'
                        aria-hidden
                    />
                    <input
                        type='text'
                        inputMode='text'
                        autoComplete='street-address'
                        autoFocus={autoFocus}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onFocus={() => suggestions.length > 0 && setOpen(true)}
                        onKeyDown={(event) => {
                            if (!open || suggestions.length === 0) return;
                            if (event.key === 'ArrowDown') {
                                event.preventDefault();
                                setHighlighted((index) => (index + 1) % suggestions.length);
                            } else if (event.key === 'ArrowUp') {
                                event.preventDefault();
                                setHighlighted((index) => (index - 1 + suggestions.length) % suggestions.length);
                            } else if (event.key === 'Enter') {
                                event.preventDefault();
                                choose(suggestions[highlighted]);
                            } else if (event.key === 'Escape') {
                                setOpen(false);
                            }
                        }}
                        placeholder={placeholder}
                        aria-label='Søg efter din adresse'
                        className='h-12 w-full rounded-xl border border-white/15 bg-black/50 pr-3 pl-10 text-base text-white backdrop-blur transition outline-none placeholder:text-white/35 focus:border-[var(--brand-orange)] focus:ring-2 focus:ring-[var(--brand-orange)]/30'
                    />
                </div>

                {onLocate && (
                    <button
                        type='button'
                        onClick={onLocate}
                        aria-label='Brug min placering'
                        title='Brug min placering'
                        className='flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-black/50 text-white/70 backdrop-blur transition hover:border-[var(--brand-orange)] hover:text-[var(--brand-orange)] focus:ring-2 focus:ring-[var(--brand-orange)]/30 focus:outline-none'>
                        <LocateFixed
                            className={`h-5 w-5 ${geoStatus === 'locating' ? 'animate-pulse' : ''}`}
                            aria-hidden
                        />
                    </button>
                )}
            </div>

            {geoStatus === 'denied' && (
                <p className='mt-2 text-xs text-white/50'>Placering blev afvist. Skriv din adresse i stedet.</p>
            )}

            {open && suggestions.length > 0 && (
                <ul
                    role='listbox'
                    className='absolute top-14 right-0 left-0 z-50 overflow-hidden rounded-xl border border-white/15 bg-[#0b0b0d]/95 shadow-2xl backdrop-blur'>
                    {suggestions.map((suggestion, index) => (
                        <li key={`${suggestion.tekst}-${index}`}>
                            <button
                                type='button'
                                role='option'
                                aria-selected={index === highlighted}
                                onMouseEnter={() => setHighlighted(index)}
                                onClick={() => choose(suggestion)}
                                className={`flex w-full items-center gap-2 px-3 py-3 text-left text-sm transition ${
                                    index === highlighted ? 'bg-[var(--brand-orange)]/15 text-white' : 'text-white/75'
                                }`}>
                                <MapPin className='h-4 w-4 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                                <span className='truncate'>{suggestion.tekst}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
