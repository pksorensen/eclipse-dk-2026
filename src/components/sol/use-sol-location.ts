'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { type Circumstances, type Coords, circumstancesFor, isInDenmark } from '@/lib/eclipse';

export type LocationSource = 'default' | 'address' | 'geo' | 'map';

export type SolLocation = Coords & {
    /** What we show the user, e.g. "Amagertorv 6, 1160 København K". */
    label: string;
    source: LocationSource;
};

export const DEFAULT_LOCATION: SolLocation = {
    lat: 55.6761,
    lon: 12.5683,
    label: 'København',
    source: 'default'
};

const STORAGE_KEY = 'sol2026:location';

/**
 * Owns "where is the user standing" and the eclipse maths that follows from it.
 *
 * The calculation is a few milliseconds, so it runs synchronously in a memo on
 * every location change rather than through loading states.
 */
export function useSolLocation() {
    const [location, setLocationState] = useState<SolLocation>(DEFAULT_LOCATION);
    const [geoStatus, setGeoStatus] = useState<'idle' | 'locating' | 'denied' | 'unavailable'>('idle');

    // Restore the last place they looked up, so a return visit lands on their address.
    useEffect(() => {
        try {
            const raw = window.localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw) as SolLocation;
            if (typeof saved?.lat === 'number' && typeof saved?.lon === 'number') {
                setLocationState(saved);
            }
        } catch {
            // A corrupt entry is not worth a broken page.
        }
    }, []);

    const setLocation = useCallback((next: SolLocation) => {
        setLocationState(next);
        try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
            // Private mode — the page still works, it just will not remember.
        }
    }, []);

    const locate = useCallback(() => {
        if (!('geolocation' in navigator)) {
            setGeoStatus('unavailable');

            return;
        }
        setGeoStatus('locating');
        navigator.geolocation.getCurrentPosition(
            async (position) => {
                const coords = { lat: position.coords.latitude, lon: position.coords.longitude };
                setGeoStatus('idle');
                // Ask DAWA what that point is called; fall back to plain coordinates.
                let label = 'Min placering';
                if (isInDenmark(coords)) {
                    try {
                        const response = await fetch(
                            `https://api.dataforsyningen.dk/adgangsadresser/reverse?x=${coords.lon}&y=${coords.lat}&struktur=mini`
                        );
                        if (response.ok) {
                            const data = (await response.json()) as { betegnelse?: string };
                            if (data.betegnelse) label = data.betegnelse;
                        }
                    } catch {
                        // Offline or blocked — the coordinates are what matter.
                    }
                }
                setLocation({ ...coords, label, source: 'geo' });
            },
            () => setGeoStatus('denied'),
            { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 }
        );
    }, [setLocation]);

    const circumstances = useMemo<Circumstances | null>(
        () => circumstancesFor({ lat: location.lat, lon: location.lon }),
        [location.lat, location.lon]
    );

    return { location, setLocation, locate, geoStatus, circumstances };
}

/**
 * Reverse-geocode a map click. Returns a label, never throws — a click on the
 * Øresund is a perfectly reasonable place to want the eclipse times for.
 */
export async function labelForPoint(coords: Coords): Promise<string> {
    if (!isInDenmark(coords)) {
        return `${coords.lat.toFixed(3)}°N, ${coords.lon.toFixed(3)}°Ø`;
    }
    try {
        const response = await fetch(
            `https://api.dataforsyningen.dk/adgangsadresser/reverse?x=${coords.lon}&y=${coords.lat}&struktur=mini`
        );
        if (response.ok) {
            const data = (await response.json()) as { betegnelse?: string };
            if (data.betegnelse) return data.betegnelse;
        }
    } catch {
        // fall through
    }

    return `${coords.lat.toFixed(3)}°N, ${coords.lon.toFixed(3)}°Ø`;
}

/** Live clock ticking once a second, for countdowns. Pass `false` to freeze it. */
export function useNow(active = true): Date {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        if (!active) return;
        const id = window.setInterval(() => setNow(new Date()), 1000);

        return () => window.clearInterval(id);
    }, [active]);

    return now;
}
