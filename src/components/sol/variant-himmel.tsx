'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
    type Coords,
    type Frame,
    compassName,
    compassPoint,
    formatDuration,
    formatTime,
    formatTimeWithSeconds,
    frameAt,
    isInDenmark
} from '@/lib/eclipse';

import { AddressSearch } from './address-search';
import { SafetyNote } from './safety-note';
import { SolMap } from './sol-map';
import { SunDisc } from './sun-disc';
import { type SolLocation, labelForPoint, useSolLocation } from './use-sol-location';
import { ArrowUp, Clock, Compass, Eye, Gauge, MapPin, Pause, Play, Sunset, Target } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Small numeric helpers                                               */
/* ------------------------------------------------------------------ */

const MemoSolMap = memo(SolMap);
const MemoAddressSearch = memo(AddressSearch);

/** The whole event replays in twenty seconds — slow enough to follow, fast enough to feel. */
const PLAY_DURATION_MS = 20_000;

/** Where the horizon line sits inside the sky box, and how close the sky reaches the top. */
const HORIZON_PCT = 74;
const TOP_PCT = 7;

/** The sun's true diameter is 0.53° — far too small to read. We draw it this many degrees wide. */
const SUN_DIAMETER_DEG = 0.53;
const DISC_DEGREES = 3;

/** SunDisc draws a disc of radius 100 inside a ±190 viewBox, so the disc is this share of `size`. */
const DISC_SHARE_OF_SVG = 200 / 380;

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/**
 * Node and the browser do not agree on the last bits of a trig result, so the
 * server and client renders of the same instant can differ around the 11th
 * decimal — enough for React to call it a hydration mismatch. Every number that
 * reaches a style or an attribute is rounded far below what a pixel can show.
 * Same rule as `SunDisc`.
 */
function round(value: number, decimals = 3): number {
    return Number(value.toFixed(decimals));
}

const nf0 = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('da-DK', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/* ------------------------------------------------------------------ */
/* Sky colours                                                         */
/* ------------------------------------------------------------------ */

type Rgb = [number, number, number];
type Palette = [Rgb, Rgb, Rgb, Rgb, Rgb];

/** Gradient stop positions, in percent of the sky box height. */
const STOPS = [0, 24, 46, 64, HORIZON_PCT];

/** Sun still well up: deep blue overhead, the first warmth gathering at the horizon. */
const SKY_HIGH: Palette = [
    [13, 28, 60],
    [23, 48, 94],
    [47, 81, 131],
    [138, 106, 114],
    [224, 138, 69]
];

/** Sun on the horizon: the full sunset — indigo, a violet belt, then molten orange. */
const SKY_SET: Palette = [
    [6, 13, 34],
    [16, 29, 67],
    [47, 42, 85],
    [147, 65, 47],
    [255, 139, 50]
];

/** Sun well below: night, with the last ember of afterglow. */
const SKY_NIGHT: Palette = [
    [2, 4, 12],
    [5, 10, 26],
    [10, 17, 40],
    [30, 23, 48],
    [74, 35, 24]
];

function mix(a: Rgb, b: Rgb, t: number): Rgb {
    return [
        Math.round(a[0] + (b[0] - a[0]) * t),
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t)
    ];
}

function mixPalette(a: Palette, b: Palette, t: number): Palette {
    return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t), mix(a[4], b[4], t)];
}

function rgb([r, g, b]: Rgb, dim = 1): string {
    return `rgb(${Math.round(r * dim)} ${Math.round(g * dim)} ${Math.round(b * dim)})`;
}

/**
 * The sky as a function of how high the sun is — and how much of it is left.
 * 83 % coverage really does take the edge off the light, so the whole scene
 * darkens a little towards maximum.
 */
function skyGradient(altitude: number, obscuration: number): string {
    const palette =
        altitude >= 10
            ? SKY_HIGH
            : altitude >= 0
              ? mixPalette(SKY_SET, SKY_HIGH, altitude / 10)
              : mixPalette(SKY_NIGHT, SKY_SET, clamp((altitude + 6) / 6, 0, 1));

    const dim = 1 - 0.34 * obscuration;
    const stops = palette.map((color, index) => `${rgb(color, dim)} ${STOPS[index]}%`).join(', ');

    return `linear-gradient(to bottom, ${stops})`;
}

/* Deterministic stars — Math.random() would differ between server and client. */
const STARS = (() => {
    let seed = 20260812;
    const random = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;

        return seed / 4294967296;
    };

    return Array.from({ length: 48 }, () => ({
        x: random() * 100,
        y: random() * (HORIZON_PCT - 4),
        size: 1 + random() * 1.6,
        opacity: 0.3 + random() * 0.6
    }));
})();

/* ------------------------------------------------------------------ */
/* The sky                                                             */
/* ------------------------------------------------------------------ */

function Sky({
    frame,
    skyTopDeg,
    azCenter,
    azHalf,
    peakAltitude
}: {
    frame: Frame;
    skyTopDeg: number;
    azCenter: number;
    azHalf: number;
    peakAltitude: number;
}) {
    const boxRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState({ width: 380, height: 340 });

    useEffect(() => {
        const element = boxRef.current;
        if (!element || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (rect && rect.width > 0 && rect.height > 0) {
                setBox({ width: rect.width, height: rect.height });
            }
        });
        observer.observe(element);

        return () => observer.disconnect();
    }, []);

    const pxPerDegree = (box.height * (HORIZON_PCT - TOP_PCT)) / 100 / skyTopDeg;
    const discPx = clamp(pxPerDegree * DISC_DEGREES, 44, 120);
    const svgSize = Math.round(discPx / DISC_SHARE_OF_SVG);

    // Both projections feed percentages straight into inline styles on markup that
    // is server-rendered, so they round — see `round` above.
    const yForAlt = (altitude: number) => round(HORIZON_PCT - (altitude / skyTopDeg) * (HORIZON_PCT - TOP_PCT));
    const xForAz = (azimuth: number) => round(clamp(50 + ((azimuth - azCenter) / azHalf) * 40, 6, 94));

    // The disc is drawn several degrees wide so the bite is visible at all. If it
    // sank at the sun's true rate it would still be half above the horizon at last
    // contact — the copy promises it disappears, so below the horizon it sinks at
    // the same exaggerated scale it is drawn at. Everything else (gradient, stars,
    // glow, every readout) keeps the true altitude.
    const drawnDiscDegrees = pxPerDegree > 0 ? discPx / pxPerDegree : DISC_DEGREES;
    const sinkScale = Math.max(1, drawnDiscDegrees / SUN_DIAMETER_DEG);
    const visualAltitude = frame.altitude >= 0 ? frame.altitude : frame.altitude * sinkScale;

    const sunX = xForAz(frame.azimuth);
    const sunY = yForAlt(visualAltitude);

    const light = 1 - frame.obscuration;
    const aboveness = clamp((frame.altitude + 3) / 5, 0, 1);
    const glowAlpha = 0.55 * (0.2 + 0.8 * light) * aboveness;
    const glowPx = Math.round(discPx * 6);

    const starOpacity = round(clamp((2.5 - frame.altitude) / 7, 0, 1) * (0.35 + 0.65 * frame.obscuration));

    // Altitude gridlines every 5°, plus a marker where the sun peaks.
    const gridlines: number[] = [];
    for (let deg = 5; deg <= skyTopDeg - 1; deg += 5) gridlines.push(deg);

    // Compass ticks along the horizon. Minor marks every 5°, a bearing number every
    // 10°, and the compass point itself on the 22.5° multiples — those never land on
    // a 5° grid (VNV is 292,5°), so they are generated on their own.
    const ticks: Array<{ azimuth: number; x: number; decade: boolean }> = [];
    const firstTick = Math.ceil((azCenter - azHalf) / 5) * 5;
    for (let azimuth = firstTick; azimuth <= azCenter + azHalf; azimuth += 5) {
        const x = round(50 + ((azimuth - azCenter) / azHalf) * 40);
        if (x < 4 || x > 96) continue;
        ticks.push({ azimuth, x, decade: azimuth % 10 === 0 });
    }

    const majorTicks: Array<{ azimuth: number; x: number }> = [];
    for (let step = Math.ceil((azCenter - azHalf) / 22.5); step <= Math.floor((azCenter + azHalf) / 22.5); step += 1) {
        const azimuth = step * 22.5;
        const x = round(50 + ((azimuth - azCenter) / azHalf) * 40);
        if (x < 8 || x > 92) continue;
        majorTicks.push({ azimuth, x });
    }

    return (
        <div
            ref={boxRef}
            aria-hidden
            className='relative isolate h-[46vh] min-h-[280px] w-full overflow-hidden rounded-2xl border border-white/10 sm:h-[52vh] lg:h-[56vh] lg:min-h-[420px]'
            style={{ background: skyGradient(frame.altitude, frame.obscuration) }}>
            {/* Stars — they only turn up once the sun is on its way down. */}
            <div className='absolute inset-0 z-[5] transition-opacity duration-500' style={{ opacity: starOpacity }}>
                {STARS.map((star, index) => (
                    <span
                        key={index}
                        className='absolute rounded-full bg-white'
                        style={{
                            left: `${star.x}%`,
                            top: `${star.y}%`,
                            width: star.size,
                            height: star.size,
                            opacity: star.opacity
                        }}
                    />
                ))}
            </div>

            {/* Warm band lying along the horizon, brightest under the sun. */}
            <div
                className='absolute z-[8]'
                style={{
                    left: `${sunX}%`,
                    top: `${HORIZON_PCT}%`,
                    width: box.width * 1.5,
                    height: Math.max(120, box.height * 0.5),
                    transform: 'translate(-50%, -100%)',
                    background: `radial-gradient(ellipse at 50% 100%, rgba(255,150,60,${(
                        0.42 *
                        aboveness *
                        (0.25 + 0.75 * light)
                    ).toFixed(3)}) 0%, rgba(255,120,40,0) 70%)`
                }}
            />

            {/* The sun's own glow. */}
            <div
                className='absolute z-10'
                style={{
                    left: `${sunX}%`,
                    top: `${sunY}%`,
                    width: glowPx,
                    height: glowPx,
                    transform: 'translate(-50%, -50%)',
                    background: `radial-gradient(circle, rgba(255,190,110,${glowAlpha.toFixed(
                        3
                    )}) 0%, rgba(248,127,46,${(glowAlpha * 0.35).toFixed(3)}) 32%, rgba(248,127,46,0) 70%)`
                }}
            />

            {/* Altitude scale — this is what makes "5,6°" mean something. */}
            <div className='absolute inset-0 z-[12]'>
                {gridlines.map((deg) => (
                    <div
                        key={deg}
                        className='absolute inset-x-0 border-t border-dashed border-white/10'
                        style={{ top: `${yForAlt(deg)}%` }}>
                        <span className='absolute -top-[9px] left-2 text-[10px] text-white/30 tabular-nums'>
                            {deg}°
                        </span>
                    </div>
                ))}
                {peakAltitude > 0 && (
                    <div
                        className='absolute inset-x-0 border-t border-dotted'
                        style={{ top: `${yForAlt(peakAltitude)}%`, borderColor: 'rgba(248,127,46,0.45)' }}>
                        <span className='absolute -top-[9px] right-2 text-[10px] text-[var(--brand-orange)]/80 tabular-nums'>
                            maks {nf1.format(peakAltitude)}°
                        </span>
                    </div>
                )}
            </div>

            {/* The sun itself, at its true altitude and bearing. */}
            <div
                className='absolute z-20'
                style={{ left: `${sunX}%`, top: `${sunY}%`, transform: 'translate(-50%, -50%)' }}>
                <SunDisc frame={frame} size={svgSize} showGlow={false} className='block' />
            </div>

            {/* Ground. Drawn after the sun, so the sun genuinely sets behind it. */}
            <div
                className='absolute inset-x-0 bottom-0 z-30'
                style={{
                    top: `${HORIZON_PCT}%`,
                    background: 'linear-gradient(to bottom, #0a0d16 0%, #05070c 60%, #04050a 100%)',
                    boxShadow: '0 -1px 0 0 rgba(255,255,255,0.18)'
                }}
            />

            {/* A low skyline, because nobody in Denmark has a laboratory horizon. */}
            <svg
                className='absolute inset-x-0 z-30'
                style={{ bottom: `${100 - HORIZON_PCT}%`, height: '8%' }}
                viewBox='0 0 1200 60'
                preserveAspectRatio='none'
                aria-hidden>
                <path
                    d='M0 60 L0 52 L96 52 L96 40 L120 28 L144 40 L144 52 L268 52 L268 44 L300 44 L300 52
             L470 52 L470 34 L500 22 L530 34 L530 52 L742 52 L742 46 L764 46 L764 52
             L940 52 L940 38 L968 26 L996 38 L996 52 L1200 52 L1200 60 Z'
                    fill='#05070c'
                />
                <g fill='#05070c'>
                    <ellipse cx='200' cy='46' rx='34' ry='22' />
                    <ellipse cx='356' cy='48' rx='26' ry='17' />
                    <ellipse cx='640' cy='44' rx='38' ry='24' />
                    <ellipse cx='852' cy='48' rx='30' ry='19' />
                    <ellipse cx='1092' cy='46' rx='32' ry='21' />
                </g>
            </svg>

            {/* Compass ticks on the ground: which way you are actually looking. */}
            <div className='absolute inset-x-0 z-40' style={{ top: `${HORIZON_PCT}%` }}>
                {ticks.map((tick) => (
                    <div key={tick.azimuth} className='absolute' style={{ left: `${tick.x}%` }}>
                        <div className='w-px -translate-x-1/2 bg-white/25' style={{ height: tick.decade ? 10 : 5 }} />
                        {tick.decade && (
                            <span className='absolute top-2.5 left-0 -translate-x-1/2 text-[10px] whitespace-nowrap text-white/35 tabular-nums'>
                                {tick.azimuth}°
                            </span>
                        )}
                    </div>
                ))}
                {majorTicks.map((tick) => (
                    <div key={`major-${tick.azimuth}`} className='absolute' style={{ left: `${tick.x}%` }}>
                        <div className='h-4 w-px -translate-x-1/2 bg-[var(--brand-orange)]/60' />
                        <span className='absolute top-[26px] left-0 -translate-x-1/2 text-[11px] font-semibold tracking-wide whitespace-nowrap text-[var(--brand-orange)]/80'>
                            {compassPoint(tick.azimuth)}
                        </span>
                    </div>
                ))}
            </div>

            {/* Readouts floating in the sky. */}
            <div className='absolute inset-x-0 top-0 z-50 flex items-start justify-between gap-2 p-3'>
                <span className='rounded-lg bg-black/35 px-2.5 py-1 text-lg font-semibold text-white tabular-nums backdrop-blur-sm sm:text-xl'>
                    {formatTimeWithSeconds(frame.time)}
                </span>
                <span className='rounded-lg bg-black/35 px-2.5 py-1 text-sm font-medium text-[var(--brand-orange)] tabular-nums backdrop-blur-sm sm:text-base'>
                    {nf1.format(frame.obscuration * 100)} % dækket
                </span>
            </div>

            <p className='absolute right-3 bottom-2 z-50 text-[10px] text-white/35'>Solskiven er tegnet forstørret</p>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Scrubber ticks                                                      */
/* ------------------------------------------------------------------ */

type Tick = { key: string; label: string; fraction: number };

/**
 * Solnedgang and Slut are barely two minutes apart in København, so labels get
 * pushed to a second row whenever they would sit on top of each other.
 */
function withRows(ticks: Tick[]): Array<Tick & { row: number }> {
    let lastOnTop = -1;

    return ticks.map((tick) => {
        const row = lastOnTop >= 0 && tick.fraction - lastOnTop < 0.18 ? 1 : 0;
        if (row === 0) lastOnTop = tick.fraction;

        return { ...tick, row };
    });
}

function ScrubTicks({ ticks }: { ticks: Tick[] }) {
    const placed = withRows(ticks);

    return (
        <>
            {/* Marks just above the track. The inset matches the thumb's travel. */}
            <div className='pointer-events-none absolute inset-x-[14px] top-[4px] z-20 h-3'>
                {placed.map((tick) => (
                    <span
                        key={tick.key}
                        className='absolute top-0 h-3 w-px -translate-x-1/2 bg-white/40'
                        style={{ left: `${tick.fraction * 100}%` }}
                    />
                ))}
            </div>
            <div className='pointer-events-none absolute inset-x-[14px] top-[46px] h-8'>
                {placed.map((tick) => {
                    const pct = tick.fraction * 100;
                    const align = pct < 10 ? 'translateX(0)' : pct > 90 ? 'translateX(-100%)' : 'translateX(-50%)';

                    return (
                        <span
                            key={tick.key}
                            className='absolute text-[10px] font-medium tracking-wide whitespace-nowrap text-white/45'
                            style={{ left: `${pct}%`, transform: align, top: tick.row * 14 }}>
                            {tick.label}
                        </span>
                    );
                })}
            </div>
        </>
    );
}

/* ------------------------------------------------------------------ */
/* Readout tile                                                        */
/* ------------------------------------------------------------------ */

function Readout({
    icon,
    label,
    value,
    hint,
    accent = false
}: {
    icon: React.ReactNode;
    label: string;
    value: string;
    hint?: string;
    accent?: boolean;
}) {
    return (
        <div className='rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5'>
            <p className='flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-white/40 uppercase'>
                <span className='text-white/35'>{icon}</span>
                {label}
            </p>
            <p
                className={`mt-1 text-lg font-semibold tabular-nums ${
                    accent ? 'text-[var(--brand-orange)]' : 'text-white'
                }`}>
                {value}
            </p>
            {hint && <p className='mt-0.5 text-[11px] leading-snug text-white/40'>{hint}</p>}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* The variant                                                         */
/* ------------------------------------------------------------------ */

export function VariantHimmel() {
    const { location, setLocation, locate, geoStatus, circumstances } = useSolLocation();

    /** Position in the eclipse as a fraction 0–1, so it survives a change of address. */
    const [progress, setProgressState] = useState(0);
    const progressRef = useRef(0);
    const [playing, setPlaying] = useState(false);
    const [hint, setHint] = useState<string | null>(null);

    const setProgress = useCallback((value: number) => {
        const next = clamp(value, 0, 1);
        progressRef.current = next;
        setProgressState(next);
    }, []);

    const startMs = circumstances?.first.time.getTime() ?? 0;
    const spanMs = circumstances?.durationMs ?? 0;

    const frame = useMemo<Frame | null>(() => {
        if (!circumstances) return null;

        return frameAt(new Date(startMs + progress * spanMs), circumstances.coords);
    }, [circumstances, startMs, spanMs, progress]);

    // Replay the whole event in twenty seconds.
    useEffect(() => {
        if (!playing || spanMs <= 0) return;
        let value = progressRef.current;
        let previous = performance.now();
        let raf = 0;

        const step = (now: number) => {
            value = Math.min(1, value + (now - previous) / PLAY_DURATION_MS);
            previous = now;
            setProgress(value);
            if (value >= 1) {
                setPlaying(false);

                return;
            }
            raf = requestAnimationFrame(step);
        };

        raf = requestAnimationFrame(step);

        return () => cancelAnimationFrame(raf);
    }, [playing, spanMs, setProgress]);

    const handlePick = useCallback(
        (next: SolLocation) => {
            setLocation(next);
            setHint(null);
        },
        [setLocation]
    );

    const pickGeneration = useRef(0);
    const handleMapPick = useCallback(
        (coords: Coords) => {
            const fallback = `${nf1.format(coords.lat)}°N ${nf1.format(coords.lon)}°Ø`;
            // Flyt himlen med det samme, og lad ikke et langsomt opslag fra et
            // tidligere klik skrive sin adresse ovenpå et nyere punkt.
            const generation = ++pickGeneration.current;
            setLocation({ ...coords, label: fallback, source: 'map' });
            void (async () => {
                let label = fallback;
                try {
                    label = await labelForPoint(coords);
                } catch {
                    // Reverse geocoding is a nicety; the coordinates still work.
                }
                if (generation !== pickGeneration.current) return;
                setLocation({ ...coords, label, source: 'map' });
            })();
        },
        [setLocation]
    );

    const togglePlay = useCallback(() => {
        setHint(null);
        if (playing) {
            setPlaying(false);

            return;
        }
        if (progressRef.current >= 0.999) setProgress(0);
        setPlaying(true);
    }, [playing, setProgress]);

    const jumpToPeak = useCallback(() => {
        if (!circumstances) return;
        setPlaying(false);
        setHint(null);
        setProgress((circumstances.peak.time.getTime() - startMs) / (spanMs || 1));
    }, [circumstances, startMs, spanMs, setProgress]);

    const jumpToNow = useCallback(() => {
        if (!circumstances) return;
        setPlaying(false);
        const now = Date.now();
        if (now < startMs) {
            setHint(
                `Formørkelsen er ikke begyndt endnu — den starter ${formatTime(
                    circumstances.first.time
                )} den 12. august 2026. Vi er hoppet til første kontakt.`
            );
            setProgress(0);

            return;
        }
        if (now > startMs + spanMs) {
            setHint('Formørkelsen er forbi. Vi er hoppet til sidste kontakt.');
            setProgress(1);

            return;
        }
        setHint(null);
        setProgress((now - startMs) / (spanMs || 1));
    }, [circumstances, startMs, spanMs, setProgress]);

    // On the one evening this page matters, opening it mid-eclipse to a sky
    // showing "19.10.01 · 0,0 % dækket" is simply wrong. Start on the live sky if
    // the eclipse is in progress — once, so a scrub is never yanked back.
    const startedLive = useRef(false);
    useEffect(() => {
        if (startedLive.current || spanMs <= 0) return;
        startedLive.current = true;
        const now = Date.now();
        if (now > startMs && now < startMs + spanMs) setProgress((now - startMs) / spanMs);
    }, [startMs, spanMs, setProgress]);

    const skyTopDeg = useMemo(
        () => (circumstances ? Math.max(10, Math.ceil(circumstances.first.altitude + 2)) : 14),
        [circumstances]
    );

    const azWindow = useMemo(() => {
        if (!circumstances) return { center: 288, half: 12 };
        const spread = Math.abs(circumstances.last.azimuth - circumstances.first.azimuth) / 2 + 3;

        return { center: circumstances.peak.azimuth, half: Math.max(8, spread) };
    }, [circumstances]);

    const ticks = useMemo<Tick[]>(() => {
        if (!circumstances || spanMs <= 0) return [];
        const list: Tick[] = [
            { key: 'start', label: 'Start', fraction: 0 },
            {
                key: 'max',
                label: 'Maks',
                fraction: clamp((circumstances.peak.time.getTime() - startMs) / spanMs, 0, 1)
            }
        ];
        const sunsetFraction = (circumstances.sunset.getTime() - startMs) / spanMs;
        if (sunsetFraction > 0 && sunsetFraction < 1) {
            list.push({ key: 'sunset', label: 'Solnedgang', fraction: sunsetFraction });
        }
        list.push({ key: 'end', label: 'Slut', fraction: 1 });

        return list;
    }, [circumstances, startMs, spanMs]);

    const sunAzimuth = frame ? Math.round(frame.azimuth) : undefined;
    const outsideDenmark = !isInDenmark(location);

    if (!circumstances || !frame) {
        return (
            <main className='min-h-screen bg-[#04050a] px-4 pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] text-white'>
                <div className='mx-auto max-w-xl space-y-5'>
                    <h1 className='text-2xl font-semibold'>Solformørkelsen 12. august 2026</h1>
                    <p className='text-sm leading-relaxed text-white/60'>
                        Der er ingen solformørkelse at se fra det valgte punkt. Vælg en adresse i Danmark, så tegner vi
                        himlen som den ser ud netop dér.
                    </p>
                    <MemoAddressSearch onPick={handlePick} onLocate={locate} geoStatus={geoStatus} />
                    <SafetyNote />
                </div>
            </main>
        );
    }

    const trackPct = progress * 100;
    const trackBackground = `linear-gradient(to right, var(--brand-orange) ${trackPct}%, rgba(255,255,255,0.14) ${trackPct}%)`;
    const belowHorizon = frame.altitude < 0;

    return (
        <main className='min-h-screen bg-[#04050a] text-white'>
            <div className='mx-auto max-w-6xl px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 lg:pt-10'>
                <header className='mb-5'>
                    <p className='text-[11px] font-medium tracking-[0.18em] text-[var(--brand-orange)] uppercase'>
                        Onsdag 12. august 2026
                    </p>
                    <h1 className='mt-1.5 text-[26px] leading-tight font-semibold sm:text-3xl lg:text-4xl'>
                        Himlen mod vest, minut for minut
                    </h1>
                    <p className='mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-white/55'>
                        <MapPin className='h-4 w-4 text-[var(--brand-orange)]' aria-hidden />
                        <span className='font-medium text-white/80'>{location.label}</span>
                        <span aria-hidden>·</span>
                        <span>træk i tiden og se hvor hurtigt det går</span>
                    </p>
                </header>

                <div className='grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-8'>
                    {/* ---------------- Left: the sky and the time machine ---------------- */}
                    <section aria-labelledby='himmel-overskrift' className='space-y-4'>
                        <h2 id='himmel-overskrift' className='sr-only'>
                            Simuleret himmel
                        </h2>

                        <Sky
                            frame={frame}
                            skyTopDeg={skyTopDeg}
                            azCenter={azWindow.center}
                            azHalf={azWindow.half}
                            peakAltitude={circumstances.peak.altitude}
                        />

                        {/* Scrubber */}
                        <div className='rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4'>
                            <div className='relative pb-7'>
                                <ScrubTicks ticks={ticks} />
                                <input
                                    type='range'
                                    min={0}
                                    max={spanMs}
                                    step={5000}
                                    value={Math.round(progress * spanMs)}
                                    onChange={(event) => {
                                        setPlaying(false);
                                        setHint(null);
                                        setProgress(Number(event.target.value) / (spanMs || 1));
                                    }}
                                    aria-label='Tidspunkt under formørkelsen'
                                    aria-valuetext={`${formatTime(frame.time)}, ${nf0.format(
                                        frame.obscuration * 100
                                    )} procent dækket`}
                                    className='sol-himmel-range relative z-10'
                                    style={{ ['--sol-track' as string]: trackBackground } as React.CSSProperties}
                                />
                            </div>

                            <div className='mt-1 flex flex-wrap items-center gap-2'>
                                <button
                                    type='button'
                                    onClick={togglePlay}
                                    aria-label={playing ? 'Sæt afspilning på pause' : 'Afspil hele formørkelsen'}
                                    className='inline-flex h-11 min-w-[124px] items-center justify-center gap-2 rounded-xl bg-[var(--brand-orange)] px-4 text-sm font-semibold text-black transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#04050a]'>
                                    {playing ? (
                                        <Pause className='h-4 w-4' aria-hidden />
                                    ) : (
                                        <Play className='h-4 w-4' aria-hidden />
                                    )}
                                    {playing ? 'Pause' : 'Afspil'}
                                </button>

                                <button
                                    type='button'
                                    onClick={jumpToPeak}
                                    className='inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 text-sm font-medium text-white/80 transition hover:border-[var(--brand-orange)] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]'>
                                    <Target className='h-4 w-4' aria-hidden />
                                    Spring til maksimum
                                </button>

                                <button
                                    type='button'
                                    onClick={jumpToNow}
                                    className='inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 text-sm font-medium text-white/80 transition hover:border-[var(--brand-orange)] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]'>
                                    <Clock className='h-4 w-4' aria-hidden />
                                    Nu
                                </button>

                                <span className='ml-auto hidden text-[11px] text-white/35 sm:block'>
                                    Hele forløbet på 20 sekunder
                                </span>
                            </div>

                            {hint && <p className='mt-3 text-xs leading-relaxed text-white/50'>{hint}</p>}
                        </div>

                        {/* Live readouts, driven by the scrub */}
                        <div className='grid grid-cols-2 gap-2.5 sm:grid-cols-4'>
                            <Readout
                                icon={<Clock className='h-3.5 w-3.5' aria-hidden />}
                                label='Klokken'
                                value={formatTimeWithSeconds(frame.time)}
                            />
                            <Readout
                                icon={<Eye className='h-3.5 w-3.5' aria-hidden />}
                                label='Dækket'
                                value={`${nf1.format(frame.obscuration * 100)} %`}
                                accent
                            />
                            <Readout
                                icon={<ArrowUp className='h-3.5 w-3.5' aria-hidden />}
                                label='Solhøjde'
                                value={belowHorizon ? 'Under horisont' : `${nf1.format(frame.altitude)}°`}
                                hint={belowHorizon ? 'solen er gået ned' : undefined}
                            />
                            <Readout
                                icon={<Compass className='h-3.5 w-3.5' aria-hidden />}
                                label='Retning'
                                value={`${nf0.format(frame.azimuth)}° ${compassPoint(frame.azimuth)}`}
                            />
                        </div>

                        {circumstances.sunsetDuringEclipse && (
                            <p className='flex items-start gap-2 rounded-xl border border-[var(--brand-orange)]/25 bg-[var(--brand-orange)]/[0.07] px-3 py-2.5 text-xs leading-relaxed text-white/70'>
                                <Sunset className='mt-px h-4 w-4 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                                <span>
                                    Solen går ned {formatTimeWithSeconds(circumstances.sunset)} — altså{' '}
                                    <strong className='font-semibold text-white'>før</strong> formørkelsen slutter{' '}
                                    {formatTimeWithSeconds(circumstances.last.time)}. Når du scrubber forbi solnedgang,
                                    forsvinder solen bag horisonten med biddet stadig i. Fra {location.label} kan du se
                                    den til og med {formatTimeWithSeconds(circumstances.visibleUntil)}.
                                </span>
                            </p>
                        )}

                        <SafetyNote compact />
                    </section>

                    {/* ---------------- Right: where you are, and what to expect ---------------- */}
                    <aside className='space-y-4'>
                        <section aria-labelledby='sted-overskrift' className='space-y-3'>
                            <h2 id='sted-overskrift' className='text-sm font-semibold text-white/80'>
                                Din adresse
                            </h2>
                            <MemoAddressSearch
                                onPick={handlePick}
                                onLocate={locate}
                                geoStatus={geoStatus}
                                placeholder='Skriv din adresse …'
                            />
                            <p className='text-xs text-white/40'>
                                Tiderne er beregnet for netop dette punkt — de flytter sig flere minutter tværs over
                                landet. Du kan også klikke direkte på kortet.
                            </p>

                            <div className='overflow-hidden rounded-2xl border border-white/10'>
                                <MemoSolMap
                                    location={location}
                                    onPick={handleMapPick}
                                    sunAzimuth={sunAzimuth}
                                    showSightline
                                    zoom={13}
                                    className='h-[30vh] min-h-[200px] w-full'
                                />
                            </div>
                            <p className='flex items-center gap-1.5 text-xs text-white/45'>
                                <Compass className='h-3.5 w-3.5 text-[var(--brand-orange)]' aria-hidden />
                                Den orange stråle peger mod solen — {compassName(circumstances.peak.azimuth)} (
                                {nf0.format(circumstances.peak.azimuth)}
                                °). Har du frit udsyn den vej?
                            </p>
                            {outsideDenmark && (
                                <p className='rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/50'>
                                    Punktet ligger uden for Danmark. Beregningen gælder stadig, men adressesøgning
                                    virker kun på danske adresser.
                                </p>
                            )}
                        </section>

                        <section
                            aria-labelledby='tider-overskrift'
                            className='rounded-2xl border border-white/10 bg-white/[0.03] p-4'>
                            <h2 id='tider-overskrift' className='text-sm font-semibold text-white/80'>
                                Tiderne for {location.label}
                            </h2>
                            <dl className='mt-3 divide-y divide-white/5'>
                                {[
                                    {
                                        term: 'Formørkelsen begynder',
                                        value: formatTimeWithSeconds(circumstances.first.time),
                                        detail: `solen ${nf1.format(circumstances.first.altitude)}° oppe`
                                    },
                                    {
                                        term: 'Maksimum',
                                        value: formatTimeWithSeconds(circumstances.peak.time),
                                        detail: `${nf1.format(circumstances.maxObscuration * 100)} % dækket · ${nf1.format(
                                            circumstances.peak.altitude
                                        )}° oppe i ${compassPoint(circumstances.peak.azimuth)}`
                                    },
                                    {
                                        term: 'Solnedgang',
                                        value: formatTimeWithSeconds(circumstances.sunset),
                                        detail: circumstances.sunsetDuringEclipse
                                            ? 'her stopper forestillingen for dig'
                                            : 'efter formørkelsen er slut'
                                    },
                                    {
                                        term: 'Formørkelsen slutter',
                                        value: formatTimeWithSeconds(circumstances.last.time),
                                        detail: circumstances.sunsetDuringEclipse
                                            ? 'under horisonten — kan ikke ses herfra'
                                            : 'sidste kontakt'
                                    }
                                ].map((row) => (
                                    <div key={row.term} className='flex items-baseline justify-between gap-3 py-2.5'>
                                        <dt className='text-sm text-white/60'>
                                            {row.term}
                                            <span className='block text-[11px] text-white/35'>{row.detail}</span>
                                        </dt>
                                        <dd className='shrink-0 text-base font-semibold text-white tabular-nums'>
                                            {row.value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </section>

                        <section
                            aria-labelledby='forvent-overskrift'
                            className='rounded-2xl border border-white/10 bg-white/[0.03] p-4'>
                            <h2 id='forvent-overskrift' className='text-sm font-semibold text-white/80'>
                                Hvad kan du forvente?
                            </h2>
                            <ul className='mt-3 space-y-3 text-sm leading-relaxed text-white/65'>
                                <li className='flex items-start gap-2.5'>
                                    <ArrowUp
                                        className='mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-orange)]'
                                        aria-hidden
                                    />
                                    <span>
                                        Ved maksimum står solen kun{' '}
                                        <strong className='font-semibold text-white'>
                                            {nf1.format(circumstances.peak.altitude)}°
                                        </strong>{' '}
                                        over horisonten. En bygning i tre etager 60 m mod vest er nok til at skjule det
                                        hele.
                                    </span>
                                </li>
                                <li className='flex items-start gap-2.5'>
                                    <Gauge className='mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                                    <span>
                                        Det hele varer{' '}
                                        <strong className='font-semibold text-white'>
                                            {formatDuration(circumstances.durationMs)}
                                        </strong>
                                        . Hurtigst går det omkring første og sidste kontakt, hvor dækningen ændrer sig
                                        op til {nf1.format(circumstances.peakRatePerMinute)} procentpoint i minuttet.
                                    </span>
                                </li>
                                <li className='flex items-start gap-2.5'>
                                    <Eye className='mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                                    <span>
                                        Op til{' '}
                                        <strong className='font-semibold text-white'>
                                            {nf1.format(circumstances.maxObscuration * 100)} %
                                        </strong>{' '}
                                        af solskiven bliver dækket. Lyset bliver mærkbart mat og køligt — men det bliver
                                        ikke mørkt som om natten.
                                    </span>
                                </li>
                            </ul>
                        </section>

                        <SafetyNote />
                    </aside>
                </div>
            </div>

            <style>{`
        .sol-himmel-range {
          -webkit-appearance: none;
          appearance: none;
          display: block;
          width: 100%;
          height: 44px;
          background: transparent;
          cursor: pointer;
        }
        .sol-himmel-range::-webkit-slider-runnable-track {
          height: 10px;
          border-radius: 9999px;
          background: var(--sol-track);
        }
        .sol-himmel-range::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 28px;
          height: 28px;
          margin-top: -9px;
          border-radius: 9999px;
          background: #fff;
          border: 3px solid var(--brand-orange);
          box-shadow: 0 2px 10px rgba(0,0,0,0.6);
        }
        .sol-himmel-range::-moz-range-track {
          height: 10px;
          border-radius: 9999px;
          background: var(--sol-track);
        }
        .sol-himmel-range::-moz-range-thumb {
          width: 22px;
          height: 22px;
          border-radius: 9999px;
          background: #fff;
          border: 3px solid var(--brand-orange);
          box-shadow: 0 2px 10px rgba(0,0,0,0.6);
        }
        .sol-himmel-range:focus-visible::-webkit-slider-thumb {
          box-shadow: 0 0 0 4px rgba(248,127,46,0.45);
        }
        .sol-himmel-range:focus-visible::-moz-range-thumb {
          box-shadow: 0 0 0 4px rgba(248,127,46,0.45);
        }
        @media (prefers-reduced-motion: reduce) {
          .sol-map-marker { animation: none; }
        }
      `}</style>
        </main>
    );
}
