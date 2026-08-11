'use client';

/**
 * "KORTET" — udkast 1 af 3.
 *
 * Kortet er hele siden. Alt andet ligger ovenpå: adressesøgningen svæver
 * øverst, og data bor i et træk-op-ark i bunden (en fast venstrekolonne på
 * desktop). Det bærende løfte er "stå her, kig den vej, klokken det og det" —
 * derfor er sigtelinjen mod solen og den frie horisont mod VNV det første, man
 * ser, og ikke en tabel.
 *
 * Alle tal kommer fra `@/lib/eclipse`, beregnet for det punkt brugeren står på.
 * Intet klokkeslæt og ingen procent er skrevet ind i hånden.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { AddressSearch } from '@/components/sol/address-search';
import { SafetyNote } from '@/components/sol/safety-note';
import { SolMap } from '@/components/sol/sol-map';
import { SunDisc } from '@/components/sol/sun-disc';
import { type SolLocation, labelForPoint, useNow, useSolLocation } from '@/components/sol/use-sol-location';
import {
    type Circumstances,
    type Coords,
    type Frame,
    altitudeAdvice,
    compassName,
    compassPoint,
    formatDuration,
    formatTime,
    formatTimeWithSeconds,
    frameAt,
    isInDenmark
} from '@/lib/eclipse';

import {
    ChevronUp,
    Clock,
    Compass,
    Gauge,
    Globe,
    LoaderCircle,
    MapPin,
    Navigation2,
    Sunset,
    TriangleAlert
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Små hjælpere — dansk talformat, nedtælling, håndsbredder            */
/* ------------------------------------------------------------------ */

function da(value: number, digits = 0): string {
    return value.toLocaleString('da-DK', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
    });
}

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/** "1 d 4 t 08 min" / "1:04:09" / "4:09" — altid uden hardcodede tidspunkter. */
function countdownText(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const days = Math.floor(total / 86_400);
    const hours = Math.floor((total % 86_400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (days > 0) return `${days} d ${hours} t ${pad(minutes)} min`;
    if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;

    return `${minutes}:${pad(seconds)}`;
}

const SMALL_NUMBERS = ['nul', 'en', 'to', 'tre', 'fire', 'fem', 'seks', 'syv', 'otte'];

/**
 * Solhøjde oversat til noget man kan gøre med sin egen arm. En fingerbredde med
 * strakt arm er knap 2°, en håndsbredde ca. 10°.
 */
function handSpanHint(altitude: number): string | null {
    if (altitude <= 0) return null;
    const fingers = Math.max(1, Math.round(altitude / 1.8));
    if (fingers < SMALL_NUMBERS.length) {
        return `${SMALL_NUMBERS[fingers]} finger${fingers === 1 ? 'bredde' : 'bredder'} over horisonten med strakt arm`;
    }

    return `${da(altitude / 10, 1)} håndsbredder over horisonten med strakt arm`;
}

type Phase = 'before' | 'running' | 'below-horizon' | 'over';

function phaseOf(c: Circumstances, now: Date): Phase {
    const t = now.getTime();
    if (t < c.first.time.getTime()) return 'before';
    if (t <= c.visibleUntil.getTime()) return 'running';
    if (t <= c.last.time.getTime()) return 'below-horizon';

    return 'over';
}

/* ------------------------------------------------------------------ */
/* Dækningskurven                                                      */
/* ------------------------------------------------------------------ */

function CoverageCurve({
    circumstances,
    now
}: {
    circumstances: Circumstances;
    /** `null` indtil klienten er hydreret — så serveren og browseren tegner ens. */
    now: Date | null;
}) {
    // Kurven tegnes to steder i DOM'en (ark + panel), så gradienten skal have sit
    // eget id hvert sted.
    const gradientId = `sol-kort-curve-${useId().replace(/:/g, '')}`;
    const W = 320;
    const H = 88;
    const t0 = circumstances.first.time.getTime();
    const t1 = circumstances.last.time.getTime();
    const span = Math.max(1, t1 - t0);
    const top = Math.max(0.01, circumstances.maxObscuration);

    const toX = (time: number) => ((time - t0) / span) * W;
    const toY = (obscuration: number) => H - 4 - (obscuration / top) * (H - 12);

    const points = circumstances.curve.map(
        (sample) => `${toX(sample.time.getTime()).toFixed(1)},${toY(sample.obscuration).toFixed(1)}`
    );
    const visible = circumstances.curve
        .filter((sample) => sample.time.getTime() <= circumstances.visibleUntil.getTime())
        .map((sample) => `${toX(sample.time.getTime()).toFixed(1)},${toY(sample.obscuration).toFixed(1)}`);

    if (points.length < 2) return null;

    const line = `M ${points.join(' L ')}`;
    const area = `M 0,${H} L ${visible.length > 1 ? visible.join(' L ') : points.join(' L ')} L ${
        visible.length > 1 ? toX(circumstances.visibleUntil.getTime()).toFixed(1) : W
    },${H} Z`;

    const peakX = toX(circumstances.peak.time.getTime());
    const peakY = toY(circumstances.maxObscuration);
    const sunsetX = toX(circumstances.sunset.getTime());
    const nowMs = now ? now.getTime() : 0;
    const nowVisible = Boolean(now) && nowMs >= t0 && nowMs <= t1;

    return (
        <div>
            <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio='none'
                className='h-[88px] w-full'
                role='img'
                aria-label={`Dækningen stiger fra klokken ${formatTime(circumstances.first.time)} til ${da(
                    circumstances.maxObscuration * 100,
                    1
                )} procent klokken ${formatTime(circumstances.peak.time)} og falder igen.`}>
                <defs>
                    <linearGradient id={gradientId} x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='0%' stopColor='var(--brand-orange)' stopOpacity='0.42' />
                        <stop offset='100%' stopColor='var(--brand-orange)' stopOpacity='0' />
                    </linearGradient>
                </defs>

                <path d={area} fill={`url(#${gradientId})`} />
                <path
                    d={line}
                    fill='none'
                    stroke='rgba(255,255,255,0.22)'
                    strokeWidth={2}
                    vectorEffect='non-scaling-stroke'
                />
                {visible.length > 1 && (
                    <path
                        d={`M ${visible.join(' L ')}`}
                        fill='none'
                        stroke='var(--brand-orange)'
                        strokeWidth={2.5}
                        strokeLinecap='round'
                        vectorEffect='non-scaling-stroke'
                    />
                )}

                {circumstances.sunsetDuringEclipse && (
                    <line
                        x1={sunsetX}
                        y1={0}
                        x2={sunsetX}
                        y2={H}
                        stroke='rgba(255,255,255,0.4)'
                        strokeWidth={1}
                        strokeDasharray='3 3'
                        vectorEffect='non-scaling-stroke'
                    />
                )}

                <circle cx={peakX} cy={peakY} r={3.5} fill='var(--brand-orange)' />

                {nowVisible && (
                    <line
                        x1={toX(nowMs)}
                        y1={0}
                        x2={toX(nowMs)}
                        y2={H}
                        stroke='#ffffff'
                        strokeWidth={1.5}
                        vectorEffect='non-scaling-stroke'
                    />
                )}
            </svg>

            <div className='mt-1.5 flex items-center justify-between text-[11px] text-white/40 tabular-nums'>
                <span>{formatTime(circumstances.first.time)}</span>
                <span className='text-[var(--brand-orange)]'>
                    {formatTime(circumstances.peak.time)} · {da(circumstances.maxObscuration * 100, 1)} %
                </span>
                <span>{formatTime(circumstances.last.time)}</span>
            </div>
            {circumstances.sunsetDuringEclipse && (
                <p className='mt-1 text-[11px] text-white/40'>
                    Den stiplede streg er solnedgangen. Alt til højre for den sker under horisonten.
                </p>
            )}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Byggeklodser der bruges både i arket og i desktop-panelet           */
/* ------------------------------------------------------------------ */

function SectionTitle({ children }: { children: React.ReactNode }) {
    return <h2 className='mb-2 text-[11px] font-semibold tracking-[0.14em] text-white/35 uppercase'>{children}</h2>;
}

function TimeRow({
    label,
    time,
    note,
    dim = false,
    accent = false
}: {
    label: string;
    time: string;
    note?: string;
    dim?: boolean;
    accent?: boolean;
}) {
    return (
        <div
            className={`flex items-baseline justify-between gap-3 border-b border-white/[0.06] py-2 last:border-b-0 ${
                dim ? 'opacity-55' : ''
            }`}>
            <div className='min-w-0'>
                <p className='text-sm text-white/80'>{label}</p>
                {note && <p className='text-xs leading-snug text-white/40'>{note}</p>}
            </div>
            <p
                className={`shrink-0 tabular-nums ${
                    accent ? 'text-lg font-semibold text-[var(--brand-orange)]' : 'text-base font-medium text-white'
                }`}>
                {time}
            </p>
        </div>
    );
}

/** Nedtælling / live-status. Det eneste tal der bevæger sig. */
function StatusBlock({
    circumstances,
    now,
    frame
}: {
    circumstances: Circumstances;
    now: Date | null;
    frame: Frame | null;
}) {
    // Før hydrering findes der ikke et "nu" der er ens på server og klient, så
    // nedtællingen holdes tom i stedet for at få React til at skændes med sig selv.
    if (!now) {
        return (
            <div>
                <p className='text-[11px] font-semibold tracking-[0.14em] text-white/40 uppercase'>Maksimum om</p>
                <p className='mt-1.5 h-7 w-40 animate-pulse rounded bg-white/10' aria-hidden />
                <p className='mt-2 text-sm text-white/55'>
                    Begynder kl. {formatTime(circumstances.first.time)} her hvor du står.
                </p>
            </div>
        );
    }

    const phase = phaseOf(circumstances, now);

    if (phase === 'running') {
        const towardsPeak = circumstances.peak.time.getTime() - now.getTime();

        return (
            <div>
                <p className='flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.14em] text-[var(--brand-orange)] uppercase'>
                    <span className='inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--brand-orange)]' />
                    Den er i gang nu
                </p>
                <p className='mt-0.5 text-[2.1rem] leading-none font-semibold text-white tabular-nums'>
                    {da((frame?.obscuration ?? 0) * 100, 1)} %
                </p>
                <p className='mt-1 text-sm text-white/55'>
                    {towardsPeak > 0
                        ? `dækket · maksimum om ${countdownText(towardsPeak)}`
                        : 'dækket · maksimum er passeret'}
                </p>
            </div>
        );
    }

    if (phase === 'below-horizon') {
        return (
            <div>
                <p className='text-[11px] font-semibold tracking-[0.14em] text-white/40 uppercase'>Solen er gået ned</p>
                <p className='mt-0.5 text-[1.75rem] leading-tight font-semibold text-white'>Slut for i dag</p>
                <p className='mt-1 text-sm text-white/55'>
                    Formørkelsen fortsætter til kl. {formatTime(circumstances.last.time)}, men under horisonten.
                </p>
            </div>
        );
    }

    if (phase === 'over') {
        return (
            <div>
                <p className='text-[11px] font-semibold tracking-[0.14em] text-white/40 uppercase'>Forbi</p>
                <p className='mt-0.5 text-[1.75rem] leading-tight font-semibold text-white'>Solformørkelsen er slut</p>
                <p className='mt-1 text-sm text-white/55'>Den sluttede kl. {formatTime(circumstances.last.time)}.</p>
            </div>
        );
    }

    return (
        <div>
            <p className='text-[11px] font-semibold tracking-[0.14em] text-white/40 uppercase'>Maksimum om</p>
            <p className='mt-0.5 text-[2.1rem] leading-none font-semibold text-white tabular-nums'>
                {countdownText(circumstances.peak.time.getTime() - now.getTime())}
            </p>
            <p className='mt-1 text-sm text-white/55'>
                Begynder kl. {formatTime(circumstances.first.time)} her hvor du står.
            </p>
        </div>
    );
}

/** De tre tal der skal kunne læses uden at folde arket ud. */
function QuickStats({ circumstances }: { circumstances: Circumstances }) {
    return (
        <dl className='grid grid-cols-3 gap-2'>
            <div className='rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2'>
                <dt className='text-[10px] tracking-wider text-white/40 uppercase'>Maksimum</dt>
                <dd className='mt-0.5 text-lg font-semibold text-white tabular-nums'>
                    {formatTime(circumstances.peak.time)}
                </dd>
            </div>
            <div className='rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2'>
                <dt className='text-[10px] tracking-wider text-white/40 uppercase'>Dækket</dt>
                <dd className='mt-0.5 text-lg font-semibold text-[var(--brand-orange)] tabular-nums'>
                    {da(circumstances.maxObscuration * 100, 1)} %
                </dd>
            </div>
            <div className='rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2'>
                <dt className='text-[10px] tracking-wider text-white/40 uppercase'>Kig mod</dt>
                <dd className='mt-0.5 text-lg font-semibold text-white'>{compassPoint(circumstances.peak.azimuth)}</dd>
            </div>
        </dl>
    );
}

/** Alt det uddybende: retning, højde, tider, tempo, kurve og sikkerhed. */
function Details({
    circumstances,
    location,
    frame,
    now
}: {
    circumstances: Circumstances;
    location: SolLocation;
    frame: Frame | null;
    now: Date | null;
}) {
    const hint = handSpanHint(circumstances.peak.altitude);
    const outside = !isInDenmark({ lat: location.lat, lon: location.lon });
    const live = now !== null && phaseOf(circumstances, now) === 'running';

    return (
        <div className='space-y-6'>
            {outside && (
                <p className='flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-3 text-sm leading-relaxed text-amber-100/85'>
                    <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0 text-amber-300' aria-hidden />
                    <span>
                        Punktet ligger uden for Danmark. Tiderne herunder er stadig regnet ud for netop det sted — men
                        kortets dækningsfarver er tegnet for Danmark.
                    </span>
                </p>
            )}

            {/* 1. Hvor skal jeg kigge? Det er derfor der er et kort. */}
            <section>
                <SectionTitle>Hvor skal du kigge?</SectionTitle>
                <div className='flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4'>
                    <div
                        className='flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-[var(--brand-orange)]/40 bg-[var(--brand-orange)]/10'
                        aria-hidden>
                        <Navigation2
                            className='h-6 w-6 text-[var(--brand-orange)]'
                            // Rounded, not raw: the last bits of a trig result can differ
                            // between the Node render and the browser, which trips hydration.
                            style={{ transform: `rotate(${circumstances.peak.azimuth.toFixed(1)}deg)` }}
                        />
                    </div>
                    <div className='min-w-0'>
                        <p className='text-xl font-semibold text-white'>{compassName(circumstances.peak.azimuth)}</p>
                        <p className='text-sm text-white/55 tabular-nums'>
                            {da(circumstances.peak.azimuth)}° · {compassPoint(circumstances.peak.azimuth)} ·{' '}
                            {da(circumstances.peak.altitude, 1)}° over horisonten
                        </p>
                    </div>
                </div>
                <p className='mt-2 text-sm leading-relaxed text-white/60'>
                    Ved maksimum står solen {altitudeAdvice(circumstances.peak.altitude)}
                    {hint ? ` — ${hint}` : ''}. Den orange kegle på kortet viser retningen fra dit punkt: er der huse,
                    træer eller en bakke inde i keglen, ser du ingenting.
                </p>
            </section>

            {/* 2. Hvornår? */}
            <section>
                <SectionTitle>Tiderne her hvor du står</SectionTitle>
                <div className='rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-1'>
                    <TimeRow
                        label='Første bid af solen'
                        time={formatTime(circumstances.first.time)}
                        note={`solen ${da(circumstances.first.altitude, 1)}° oppe mod ${compassPoint(
                            circumstances.first.azimuth
                        )}`}
                    />
                    <TimeRow
                        label='Maksimum'
                        time={formatTimeWithSeconds(circumstances.peak.time)}
                        note={`${da(circumstances.maxObscuration * 100, 1)} % af solskiven er dækket`}
                        accent
                    />
                    <TimeRow
                        label='Solnedgang'
                        time={formatTime(circumstances.sunset)}
                        note={
                            circumstances.sunsetDuringEclipse
                                ? 'solen forsvinder mens formørkelsen stadig kører'
                                : 'efter at formørkelsen er slut'
                        }
                    />
                    <TimeRow
                        label={
                            circumstances.sunsetDuringEclipse ? 'Sidste kontakt (under horisonten)' : 'Sidste kontakt'
                        }
                        time={formatTime(circumstances.last.time)}
                        note={
                            circumstances.sunsetDuringEclipse
                                ? 'kan ikke ses herfra — solen er allerede gået ned'
                                : 'månen slipper solskiven igen'
                        }
                        dim={circumstances.sunsetDuringEclipse}
                    />
                </div>

                {circumstances.sunsetDuringEclipse ? (
                    <p className='mt-2 flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm leading-relaxed text-white/70'>
                        <Sunset className='mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                        <span>
                            Solen går ned <strong className='text-white'>før</strong> formørkelsen er ovre. Du kan følge
                            den til kl. {formatTime(circumstances.visibleUntil)} — derefter er solen under horisonten,
                            og resten frem til kl. {formatTime(circumstances.last.time)} sker uden for syne.
                        </span>
                    </p>
                ) : (
                    <p className='mt-2 text-sm leading-relaxed text-white/60'>
                        Hele forløbet kan ses herfra: solen er stadig oppe, når månen slipper igen kl.{' '}
                        {formatTime(circumstances.last.time)}.
                    </p>
                )}
            </section>

            {/* 3. Hvad kan jeg forvente? */}
            <section>
                <SectionTitle>Hvad sker der</SectionTitle>
                <div className='flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4'>
                    {frame && (
                        <SunDisc
                            frame={frame}
                            size={92}
                            showHorizon
                            className='shrink-0 drop-shadow-[0_0_18px_rgba(248,127,46,0.35)]'
                        />
                    )}
                    <div className='min-w-0 space-y-1'>
                        <p className='text-sm leading-relaxed text-white/70'>
                            {live
                                ? 'Sådan står månen foran solen lige nu, set fra dit punkt.'
                                : 'Sådan ser solen ud ved maksimum, i den rigtige vinkel for dit punkt.'}
                        </p>
                        <p className='text-sm leading-relaxed text-white/50'>
                            {da(circumstances.maxMagnitude * 100)} % af solens diameter er dækket. Lyset bliver mærkbart
                            mat og skyggerne skarpe — men det bliver ikke mørkt.
                        </p>
                    </div>
                </div>

                <div className='mt-3 grid grid-cols-2 gap-2'>
                    <div className='rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5'>
                        <p className='flex items-center gap-1.5 text-[10px] tracking-wider text-white/40 uppercase'>
                            <Clock className='h-3 w-3' aria-hidden /> Varighed
                        </p>
                        <p className='mt-0.5 text-base font-semibold text-white'>
                            {formatDuration(circumstances.durationMs)}
                        </p>
                    </div>
                    <div className='rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5'>
                        <p className='flex items-center gap-1.5 text-[10px] tracking-wider text-white/40 uppercase'>
                            <Gauge className='h-3 w-3' aria-hidden /> Hurtigst
                        </p>
                        <p className='mt-0.5 text-base font-semibold text-white tabular-nums'>
                            {da(circumstances.peakRatePerMinute, 1)} pp/min
                        </p>
                    </div>
                </div>

                <div className='mt-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4'>
                    <CoverageCurve circumstances={circumstances} now={now} />
                </div>
            </section>

            {/* 4. Sikkerhed — altid med, aldrig gemt bag en fold. */}
            <section>
                <SectionTitle>Sikkerhed</SectionTitle>
                <SafetyNote />
            </section>

            <p className='text-xs leading-relaxed text-white/30'>
                Beregnet for {location.label} ({da(location.lat, 4)}°N, {da(location.lon, 4)}°Ø) med VSOP87/ELP via
                astronomy-engine. Alle klokkeslæt er dansk tid.
            </p>
        </div>
    );
}

/** Der er ingen tider at vise — men kortet skal stadig kunne bruges. */
function NoCircumstances() {
    return (
        <div className='space-y-4'>
            <p className='flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-3 text-sm leading-relaxed text-amber-100/85'>
                <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0 text-amber-300' aria-hidden />
                <span>
                    Solformørkelsen den 12. august 2026 kan ikke ses fra det punkt. Søg på en dansk adresse, eller tryk
                    et sted på kortet inde over Danmark.
                </span>
            </p>
            <SafetyNote compact />
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Kortskifteren: min adresse ↔ hele Danmark                           */
/* ------------------------------------------------------------------ */

type MapMode = 'lokal' | 'land';

function MapModeSwitch({
    mode,
    onChange,
    className = ''
}: {
    mode: MapMode;
    onChange: (mode: MapMode) => void;
    className?: string;
}) {
    const options: Array<{ key: MapMode; label: string; Icon: typeof MapPin }> = [
        { key: 'lokal', label: 'Min adresse', Icon: MapPin },
        { key: 'land', label: 'Hele Danmark', Icon: Globe }
    ];

    return (
        <div
            className={`flex items-center gap-1 rounded-full border border-white/15 bg-black/70 p-1 backdrop-blur-md ${className}`}>
            {options.map(({ key, label, Icon }) => (
                <button
                    key={key}
                    type='button'
                    onClick={() => onChange(key)}
                    aria-pressed={mode === key}
                    className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]/50 ${
                        mode === key ? 'bg-[var(--brand-orange)] text-black' : 'text-white/60 hover:text-white'
                    }`}>
                    <Icon className='h-3.5 w-3.5' aria-hidden />
                    {label}
                </button>
            ))}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Selve udkastet                                                      */
/* ------------------------------------------------------------------ */

/** Plads i bunden til den flydende udkast-skifter. */
const BOTTOM_CLEARANCE = 'calc(4.75rem + env(safe-area-inset-bottom))';
const SHEET_COLLAPSED = 'calc(19.5rem + env(safe-area-inset-bottom))';
// The floating search stack (safe area + overskrift + 48 px felt + 44 px skifter)
// er ~180 px høj. Arket må aldrig nå op under den, ellers ligger skifteren oven
// på trækhåndtaget og et fejlrettet tryk skifter kortet bag arket.
const SHEET_EXPANDED = 'min(calc(100dvh - 180px), 780px)';

export function VariantKort() {
    const { location, setLocation, locate, geoStatus, circumstances } = useSolLocation();
    const tick = useNow();

    // Serveren og browseren skal være enige i første render; uret får først lov at
    // gå, når vi står i browseren.
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    const now = mounted ? tick : null;

    const [mapMode, setMapMode] = useState<MapMode>('lokal');
    const [fieldPending, setFieldPending] = useState(false);
    const [pickingLabel, setPickingLabel] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [dragHeight, setDragHeight] = useState<number | null>(null);

    const sheetRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
    const draggedRef = useRef(false);

    /* Solskiven: live under selve formørkelsen, ellers frosset på maksimum, så
     `frameAt` ikke kører 60 gange i minuttet uden grund. */
    const isLive = Boolean(
        now &&
            circumstances &&
            now.getTime() >= circumstances.first.time.getTime() &&
            now.getTime() <= circumstances.last.time.getTime()
    );
    const liveSecond = isLive && now ? Math.floor(now.getTime() / 1000) : 0;
    const frame = useMemo<Frame | null>(() => {
        if (!circumstances) return null;
        const when = isLive ? new Date(liveSecond * 1000) : circumstances.peak.time;

        return frameAt(when, circumstances.coords);
    }, [circumstances, isLive, liveSecond]);

    /* Dækningsgitteret regnes synkront, når landskortet er indlæst. Hintet skal
     væk igen af sig selv — der er ingen "færdig"-besked at lytte efter. */
    useEffect(() => {
        if (!fieldPending) return;
        const timer = window.setTimeout(() => setFieldPending(false), 4000);

        return () => window.clearTimeout(timer);
    }, [fieldPending]);

    /* Et tryk på kortet flytter nålen med det samme; adressenavnet kommer bagefter. */
    const pickGeneration = useRef(0);
    const handlePick = useCallback(
        (coords: Coords) => {
            setLocation({
                ...coords,
                label: `${da(coords.lat, 3)}°N, ${da(coords.lon, 3)}°Ø`,
                source: 'map'
            });
            setPickingLabel(true);
            // Et hurtigt andet tryk må ikke få det første opslag til at skrive sin
            // gamle adresse ovenpå det nye punkt, når det endelig svarer.
            const generation = ++pickGeneration.current;
            void (async () => {
                try {
                    const label = await labelForPoint(coords);
                    if (generation !== pickGeneration.current) return;
                    setLocation({ ...coords, label, source: 'map' });
                } finally {
                    if (generation === pickGeneration.current) setPickingLabel(false);
                }
            })();
        },
        [setLocation]
    );

    const handleAddress = useCallback(
        (picked: SolLocation) => {
            setLocation(picked);
            setMapMode('lokal');
        },
        [setLocation]
    );

    function changeMapMode(next: MapMode) {
        if (next === mapMode) return;
        // Dækningsfeltet regnes over et gitter og blokerer tråden et øjeblik. Vises
        // hintet inden, når det at blive malet, fordi kortstilen først hentes.
        setFieldPending(next === 'land');
        setMapMode(next);
    }

    /* --- Træk i arket ------------------------------------------------ */

    function onDragStart(event: React.PointerEvent<HTMLButtonElement>) {
        const element = sheetRef.current;
        if (!element) return;
        dragRef.current = {
            startY: event.clientY,
            startHeight: element.getBoundingClientRect().height
        };
        draggedRef.current = false;
        // Uden pointer capture stopper move/up i det øjeblik markøren forlader
        // grebet, og så bliver dragRef hængende: arket fryser i træk-højden med
        // transition slået fra. Touch fanger implicit, mus gør ikke.
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    function onDragMove(event: React.PointerEvent<HTMLButtonElement>) {
        const drag = dragRef.current;
        if (!drag) return;
        const next = drag.startHeight + (drag.startY - event.clientY);
        const min = 150;
        // Samme loft som SHEET_EXPANDED: arket må ikke trækkes op under søgefeltet.
        const max = Math.max(min, window.innerHeight - 180);
        if (Math.abs(next - drag.startHeight) > 8) draggedRef.current = true;
        setDragHeight(Math.min(max, Math.max(min, next)));
    }

    function onDragEnd() {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        const height = dragHeight;
        setDragHeight(null);
        if (height === null || !draggedRef.current) return;
        setExpanded(height > window.innerHeight * 0.42);
    }

    function toggleSheet() {
        if (draggedRef.current) {
            draggedRef.current = false;

            return;
        }
        setExpanded((value) => !value);
    }

    const sunAzimuth = circumstances?.peak.azimuth;
    const heading = 'Solformørkelsen onsdag 12. august 2026';

    const panelBody = circumstances ? (
        <Details circumstances={circumstances} location={location} frame={frame} now={now} />
    ) : (
        <NoCircumstances />
    );

    return (
        <main className='relative h-dvh w-full overflow-hidden bg-[#05060a] text-white'>
            {/* Kortet er siden. Alt andet ligger ovenpå. */}
            <div className='absolute inset-0'>
                <SolMap
                    key={mapMode}
                    location={{ lat: location.lat, lon: location.lon }}
                    onPick={handlePick}
                    sunAzimuth={sunAzimuth}
                    showSightline={mapMode === 'lokal'}
                    showObscurationField={mapMode === 'land'}
                    interactive
                    zoom={13}
                    fitDenmark={mapMode === 'land'}
                    className='h-full w-full'
                />
            </div>

            {/* Læsbarhed for det der svæver øverst. */}
            <div
                className='pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-black/85 via-black/35 to-transparent lg:h-24'
                aria-hidden
            />

            {/* ---------- Mobil: flydende søgning ---------- */}
            <div
                className='pointer-events-none absolute inset-x-0 top-0 z-50 px-3 pb-2 lg:hidden'
                style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
                <h1 className='mb-2 px-1 text-[11px] font-semibold tracking-[0.16em] text-white/45 uppercase'>
                    {heading}
                </h1>
                <AddressSearch
                    onPick={handleAddress}
                    onLocate={locate}
                    geoStatus={geoStatus}
                    placeholder='Din adresse …'
                    className='pointer-events-auto'
                />
                <div className='mt-2 flex items-center gap-2'>
                    <MapModeSwitch mode={mapMode} onChange={changeMapMode} className='pointer-events-auto' />
                    {(pickingLabel || (fieldPending && mapMode === 'land')) && (
                        <span className='flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-[11px] text-white/60 backdrop-blur'>
                            <LoaderCircle className='h-3 w-3 animate-spin' aria-hidden />
                            {pickingLabel ? 'Finder adresse …' : 'Beregner dækning …'}
                        </span>
                    )}
                </div>
            </div>

            {/* ---------- Mobil: træk-op-ark ---------- */}
            <div
                ref={sheetRef}
                className='fixed inset-x-0 bottom-0 z-40 flex flex-col rounded-t-3xl border-t border-white/12 bg-[#08090d]/95 shadow-[0_-20px_60px_rgba(0,0,0,0.6)] backdrop-blur-xl lg:hidden'
                style={{
                    height: dragHeight !== null ? `${dragHeight}px` : expanded ? SHEET_EXPANDED : SHEET_COLLAPSED,
                    transition: dragHeight !== null ? 'none' : 'height 300ms cubic-bezier(0.22,1,0.36,1)'
                }}>
                <div className='shrink-0 select-none'>
                    {/* Grebet er både knap og trækhåndtag. Pointer-hændelserne sidder på
              knappen selv: touch får implicit capture, og et almindeligt klik
              slipper stadig igennem til onClick. */}
                    <button
                        type='button'
                        onClick={toggleSheet}
                        onPointerDown={onDragStart}
                        onPointerMove={onDragMove}
                        onPointerUp={onDragEnd}
                        onPointerCancel={onDragEnd}
                        style={{ touchAction: 'none' }}
                        aria-expanded={expanded}
                        aria-controls='sol-kort-ark'
                        className='w-full rounded-t-3xl px-4 pt-2.5 pb-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]/50 focus-visible:ring-inset'>
                        <span className='mx-auto mb-2.5 block h-1 w-10 rounded-full bg-white/25' aria-hidden />
                        <span className='flex items-center justify-between gap-3'>
                            <span className='flex min-w-0 items-center gap-1.5 text-sm text-white/65'>
                                <MapPin className='h-3.5 w-3.5 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                                <span className='truncate'>{location.label}</span>
                            </span>
                            <span className='flex shrink-0 items-center gap-1 text-xs text-white/45'>
                                {expanded ? 'Skjul' : 'Detaljer'}
                                <ChevronUp
                                    className={`h-4 w-4 transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`}
                                    aria-hidden
                                />
                            </span>
                        </span>
                    </button>

                    {circumstances && (
                        <div className='space-y-3 px-4 pt-1.5'>
                            <StatusBlock circumstances={circumstances} now={now} frame={frame} />
                            <QuickStats circumstances={circumstances} />
                        </div>
                    )}

                    {/* Advarslen skal kunne læses uden at folde noget ud. */}
                    <p className='mt-3 flex items-center gap-2 border-y border-amber-400/20 bg-amber-400/[0.07] px-4 py-2 text-xs leading-snug text-amber-100/85'>
                        <TriangleAlert className='h-3.5 w-3.5 shrink-0 text-amber-300' aria-hidden />
                        <span>
                            Kig <strong>aldrig</strong> på solen uden ISO&nbsp;12312-2-briller.
                        </span>
                    </p>
                </div>

                <div
                    id='sol-kort-ark'
                    className={`relative min-h-0 flex-1 px-4 ${
                        expanded ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden'
                    }`}
                    style={{ paddingBottom: BOTTOM_CLEARANCE }}
                    // Sammenfoldet må indholdet hverken læses op eller kunne tabbes til.
                    inert={!expanded}>
                    <div className='pt-1'>{panelBody}</div>
                </div>

                {!expanded && (
                    <div
                        className='pointer-events-none absolute inset-x-0 bottom-0 h-28 rounded-b-none bg-gradient-to-t from-[#08090d] via-[#08090d]/85 to-transparent'
                        aria-hidden
                    />
                )}
            </div>

            {/* ---------- Desktop: fast kolonne til venstre ---------- */}
            <aside className='fixed top-0 left-0 z-40 hidden h-dvh w-[400px] flex-col border-r border-white/10 bg-[#08090d]/88 backdrop-blur-xl lg:flex'>
                <div className='shrink-0 border-b border-white/10 px-5 pt-5 pb-4'>
                    <h1 className='mb-3 text-sm leading-snug font-semibold text-white'>
                        {heading}
                        <span className='mt-0.5 block text-xs font-normal text-white/45'>
                            Stå her, kig den vej, klokken det og det.
                        </span>
                    </h1>
                    <AddressSearch
                        onPick={handleAddress}
                        onLocate={locate}
                        geoStatus={geoStatus}
                        placeholder='Din adresse …'
                    />
                    <p className='mt-2 flex items-center gap-1.5 text-xs text-white/40'>
                        <MapPin className='h-3 w-3 shrink-0 text-[var(--brand-orange)]' aria-hidden />
                        <span className='truncate'>{location.label}</span>
                        {pickingLabel && <LoaderCircle className='h-3 w-3 animate-spin' aria-hidden />}
                    </p>
                </div>

                <div
                    className='min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-4'
                    style={{ paddingBottom: BOTTOM_CLEARANCE }}>
                    {circumstances && (
                        <>
                            <StatusBlock circumstances={circumstances} now={now} frame={frame} />
                            <QuickStats circumstances={circumstances} />
                        </>
                    )}
                    {panelBody}
                </div>
            </aside>

            {/* Desktop: kortskifteren hører til kortet, ikke til panelet. */}
            <div className='pointer-events-none absolute top-4 right-4 z-30 hidden items-center gap-2 lg:flex'>
                {fieldPending && mapMode === 'land' && (
                    <span className='pointer-events-auto flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1.5 text-xs text-white/60 backdrop-blur'>
                        <LoaderCircle className='h-3 w-3 animate-spin' aria-hidden />
                        Beregner dækning …
                    </span>
                )}
                <MapModeSwitch mode={mapMode} onChange={changeMapMode} className='pointer-events-auto' />
            </div>

            {/* Desktop: en rolig forklaring nede i kortets højre hjørne. */}
            <p className='pointer-events-none absolute right-4 bottom-6 z-30 hidden max-w-[280px] rounded-xl bg-black/55 px-3 py-2 text-right text-xs leading-relaxed text-white/45 backdrop-blur lg:block'>
                {mapMode === 'lokal' ? (
                    <>
                        <Compass className='mr-1 inline h-3 w-3' aria-hidden />
                        Den orange kegle er retningen til solen. Klik hvor som helst for at flytte udsigtspunktet.
                    </>
                ) : (
                    <>
                        <Globe className='mr-1 inline h-3 w-3' aria-hidden />
                        Jo længere mod vest, jo mere af solen bliver dækket — og jo højere står den.
                    </>
                )}
            </p>
        </main>
    );
}
