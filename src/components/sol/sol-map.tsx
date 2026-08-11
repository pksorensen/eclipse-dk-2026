'use client';

import { useEffect, useRef, useState } from 'react';

import { type Coords, destinationPoint, obscurationGrid } from '@/lib/eclipse';

import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const BRAND_ORANGE = '#f87f2e';

const DENMARK_BOUNDS = { south: 54.5, north: 57.85, west: 8.0, east: 15.25 };

/** Sightline half-width and length. Wide enough to read, short enough to be honest. */
const BEAM_HALF_ANGLE = 5;
const BEAM_LENGTH_METRES = 6_000;

function beamFeature(origin: Coords, azimuth: number): GeoJSON.Feature {
    const left = destinationPoint(origin, azimuth - BEAM_HALF_ANGLE, BEAM_LENGTH_METRES);
    const right = destinationPoint(origin, azimuth + BEAM_HALF_ANGLE, BEAM_LENGTH_METRES);

    return {
        type: 'Feature',
        properties: {},
        geometry: {
            type: 'Polygon',
            coordinates: [
                [
                    [origin.lon, origin.lat],
                    [left.lon, left.lat],
                    [right.lon, right.lat],
                    [origin.lon, origin.lat]
                ]
            ]
        }
    };
}

function lineFeature(origin: Coords, azimuth: number): GeoJSON.Feature {
    const end = destinationPoint(origin, azimuth, BEAM_LENGTH_METRES);

    return {
        type: 'Feature',
        properties: {},
        geometry: {
            type: 'LineString',
            coordinates: [
                [origin.lon, origin.lat],
                [end.lon, end.lat]
            ]
        }
    };
}

function obscurationFeatures(): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: obscurationGrid(DENMARK_BOUNDS, 13).map((point) => ({
            type: 'Feature',
            properties: { obscuration: point.obscuration * 100 },
            geometry: { type: 'Point', coordinates: [point.lon, point.lat] }
        }))
    };
}

/**
 * The shared map for all three drafts.
 *
 * Two things earn the map its place over a table of times: the sightline showing
 * which way to face (the sun is only ~6° up, so a hedge to the west ruins it),
 * and the west-to-east coverage gradient.
 */
export function SolMap({
    location,
    onPick,
    sunAzimuth,
    showSightline = true,
    showObscurationField = false,
    interactive = true,
    zoom = 12,
    fitDenmark = false,
    className = ''
}: {
    location: Coords;
    onPick?: (coords: Coords) => void;
    sunAzimuth?: number;
    showSightline?: boolean;
    showObscurationField?: boolean;
    interactive?: boolean;
    zoom?: number;
    fitDenmark?: boolean;
    className?: string;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const markerRef = useRef<Marker | null>(null);
    // maplibre-gl is imported dynamically, so the map does not exist during the
    // first render pass. The draw effects below depend on this flag; without it
    // they run once against a null map, bail out, and — since their other deps
    // never change — never run again, leaving the sightline undrawn.
    const [ready, setReady] = useState(false);
    // Keep the latest onPick without tearing the map down when it changes identity.
    const onPickRef = useRef(onPick);
    onPickRef.current = onPick;

    useEffect(() => {
        let disposed = false;

        (async () => {
            const maplibregl = (await import('maplibre-gl')).default;
            if (disposed || !containerRef.current) return;

            const map = new maplibregl.Map({
                container: containerRef.current,
                style: MAP_STYLE,
                center: [location.lon, location.lat],
                zoom: fitDenmark ? 6 : zoom,
                interactive,
                attributionControl: { compact: true }
            });
            mapRef.current = map;

            if (interactive) {
                // No NavigationControl: it lands under the floating chrome in every
                // draft, and pinch/scroll zoom covers the same ground on both platforms.
                map.on('click', (event) => {
                    onPickRef.current?.({ lat: event.lngLat.lat, lon: event.lngLat.lng });
                });
                map.getCanvas().style.cursor = 'crosshair';
            }

            const element = document.createElement('div');
            element.className = 'sol-map-marker';
            markerRef.current = new maplibregl.Marker({ element, anchor: 'center' })
                .setLngLat([location.lon, location.lat])
                .addTo(map);

            map.on('load', () => {
                if (disposed) return;

                if (showObscurationField) {
                    // ~200 grid points is a few hundred milliseconds of solid maths. Start
                    // with an empty source and fill it after first paint so the map never
                    // freezes on load.
                    map.addSource('obscuration', {
                        type: 'geojson',
                        data: { type: 'FeatureCollection', features: [] }
                    });
                    window.setTimeout(() => {
                        if (disposed) return;
                        const source = map.getSource('obscuration') as GeoJSONSource | undefined;
                        source?.setData(obscurationFeatures());
                    }, 0);
                    map.addLayer({
                        id: 'obscuration-field',
                        type: 'circle',
                        source: 'obscuration',
                        paint: {
                            'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 26, 8, 90],
                            'circle-blur': 1,
                            'circle-opacity': 0.35,
                            'circle-color': [
                                'interpolate',
                                ['linear'],
                                ['get', 'obscuration'],
                                81.5,
                                '#3b1d5e',
                                83,
                                '#8a3a1f',
                                84,
                                '#d4611c',
                                85.7,
                                '#ffb347'
                            ]
                        }
                    });
                }

                map.addSource('beam', {
                    type: 'geojson',
                    data: { type: 'FeatureCollection', features: [] }
                });
                map.addSource('sightline', {
                    type: 'geojson',
                    data: { type: 'FeatureCollection', features: [] }
                });

                map.addLayer({
                    id: 'beam-fill',
                    type: 'fill',
                    source: 'beam',
                    paint: { 'fill-color': BRAND_ORANGE, 'fill-opacity': 0.28 }
                });
                map.addLayer({
                    id: 'sightline-line',
                    type: 'line',
                    source: 'sightline',
                    paint: {
                        'line-color': BRAND_ORANGE,
                        'line-width': 2,
                        'line-dasharray': [2, 1.5],
                        'line-opacity': 0.9
                    }
                });

                map.resize();
                setReady(true);
            });
        })();

        return () => {
            disposed = true;
            setReady(false);
            markerRef.current?.remove();
            markerRef.current = null;
            mapRef.current?.remove();
            mapRef.current = null;
        };
        // Deliberately empty: the map is created once, and location, azimuth and
        // the sightline are pushed into it by the effects below.
    }, []);

    // Move the marker and recentre when the location changes.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !ready) return;
        markerRef.current?.setLngLat([location.lon, location.lat]);
        map.easeTo({ center: [location.lon, location.lat], duration: 700 });
    }, [location.lat, location.lon, ready]);

    // Redraw the sightline when the sun moves or the observer does.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !ready) return;

        const origin = { lat: location.lat, lon: location.lon };
        const beam = map.getSource('beam') as GeoJSONSource | undefined;
        const line = map.getSource('sightline') as GeoJSONSource | undefined;
        if (!beam || !line) return;

        const features =
            showSightline && typeof sunAzimuth === 'number'
                ? { beam: [beamFeature(origin, sunAzimuth)], line: [lineFeature(origin, sunAzimuth)] }
                : { beam: [], line: [] };

        beam.setData({ type: 'FeatureCollection', features: features.beam });
        line.setData({ type: 'FeatureCollection', features: features.line });
    }, [location.lat, location.lon, sunAzimuth, showSightline, ready]);

    return (
        <div className={`relative ${className}`}>
            <div ref={containerRef} className='h-full w-full' />
            <style>{`
        .sol-map-marker {
          width: 16px;
          height: 16px;
          border-radius: 9999px;
          background: ${BRAND_ORANGE};
          border: 2px solid rgba(255,255,255,0.9);
          box-shadow: 0 0 0 0 rgba(248,127,46,0.65);
          animation: sol-map-marker-pulse 2.4s ease-out infinite;
        }
        @keyframes sol-map-marker-pulse {
          0%   { box-shadow: 0 0 0 0 rgba(248,127,46,0.65); }
          100% { box-shadow: 0 0 0 22px rgba(248,127,46,0); }
        }
        .maplibregl-ctrl-attrib { font-size: 10px; }
      `}</style>
        </div>
    );
}
