'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { AddressSearch } from '@/components/sol/address-search';
import { SafetyNote } from '@/components/sol/safety-note';
import { SolMap } from '@/components/sol/sol-map';
import { SunDisc } from '@/components/sol/sun-disc';
import { type SolLocation, labelForPoint, useNow, useSolLocation } from '@/components/sol/use-sol-location';
import {
    type Circumstances,
    type Coords,
    type Frame,
    TIMEZONE,
    altitudeAdvice,
    compassName,
    compassPoint,
    formatDuration,
    formatTime,
    formatTimeWithSeconds,
    frameAt,
    isInDenmark
} from '@/lib/eclipse';

import { Check, Clock3, Compass, MapPin, Share2, Sunset } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Danish formatting. Commas, not points — and a non-breaking space     */
/* before the percent sign, the way Danish typography wants it.         */
/* ------------------------------------------------------------------ */

const oneDecimal = new Intl.NumberFormat('da-DK', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
});

const dayFormat = new Intl.DateTimeFormat('da-DK', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

const weekdayFormat = new Intl.DateTimeFormat('da-DK', {
    timeZone: TIMEZONE,
    weekday: 'long'
});

/** "83 %" — rounded, with a hard space so it never wraps. */
function percent(fraction: number): string {
    return `${Math.round(fraction * 100)}\u00A0%`;
}

/** "5,6°" */
function degrees(value: number): string {
    return `${oneDecimal.format(value)}°`;
}

/** "Amagertorv 6, 1160 København K" → "København K" */
function shortPlace(label: string): string {
    const parts = label
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
    if (parts.length === 0) return label;
    const tail = parts[parts.length - 1].replace(/^\d{4}\s*/, '').trim();

    return tail || label;
}

/** Which edge of the sun the moon touches first, from the true disc offset. */
const BITE_EDGES = [
    'højre kant',
    'øverste højre kant',
    'øverste kant',
    'øverste venstre kant',
    'venstre kant',
    'nederste venstre kant',
    'nederste kant',
    'nederste højre kant'
];

function biteEdge(frame: Frame): string {
    const angle = (Math.atan2(frame.dy, frame.dx) * 180) / Math.PI;
    const index = Math.round((((angle % 360) + 360) % 360) / 45) % 8;

    return BITE_EDGES[index];
}

/**
 * First time the obscuration climbs past a threshold, interpolated between the
 * 30 s samples so the printed minute is honest. Rising limb only.
 */
function crossingTime(curve: Circumstances['curve'], threshold: number, before: Date): Date | null {
    for (let i = 1; i < curve.length; i++) {
        const a = curve[i - 1];
        const b = curve[i];
        if (a.time.getTime() > before.getTime()) break;
        if (a.obscuration < threshold && b.obscuration >= threshold) {
            const span = b.obscuration - a.obscuration;
            const f = span === 0 ? 0 : (threshold - a.obscuration) / span;

            return new Date(a.time.getTime() + f * (b.time.getTime() - a.time.getTime()));
        }
    }

    return null;
}

/* ------------------------------------------------------------------ */
/* Countdown                                                           */
/* ------------------------------------------------------------------ */

function countdownParts(ms: number) {
    const total = Math.max(0, Math.floor(ms / 1000));

    return {
        days: Math.floor(total / 86_400),
        hours: Math.floor((total % 86_400) / 3600),
        minutes: Math.floor((total % 3600) / 60),
        seconds: total % 60
    };
}

function Countdown({ ms, label }: { ms: number; label: string }) {
    const { days, hours, minutes, seconds } = countdownParts(ms);
    const cells: Array<{ value: number; unit: string }> = [
        ...(days > 0 ? [{ value: days, unit: days === 1 ? 'dag' : 'dage' }] : []),
        { value: hours, unit: 'timer' },
        { value: minutes, unit: 'min' },
        { value: seconds, unit: 'sek' }
    ];

    return (
        <div>
            <div className='flex items-end gap-2 sm:gap-3'>
                {cells.map((cell) => (
                    <div key={cell.unit} className='flex flex-col items-center'>
                        <span
                            className='text-4xl leading-none font-semibold tracking-tight text-white tabular-nums sm:text-5xl'
                            style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {cell.value.toString().padStart(2, '0')}
                        </span>
                        <span className='mt-1.5 text-[10px] tracking-[0.14em] text-white/40 uppercase'>
                            {cell.unit}
                        </span>
                    </div>
                ))}
            </div>
            <p className='mt-2 text-xs text-white/45'>{label}</p>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* The signature graphic: how low 5,6° really is                       */
/* ------------------------------------------------------------------ */

const VB_W = 720;
const VB_H = 200;
const EYE_X = 26;
const GROUND_Y = 168;
const EYE_Y = 160;
const SUN_X = 646;
/** Pixels per metre. The whole panel is the first stretch of ground in front of you. */
const PANEL_METRES = 160;
const PX_PER_M = (SUN_X - EYE_X) / PANEL_METRES;

/**
 * Node and the browser do not agree on the last bits of a trig result, so the
 * server and client renders of the same instant can differ around the 11th
 * decimal — enough for React to call it a hydration mismatch. Every trig-derived
 * number that reaches an attribute or a style is rounded far below what a pixel
 * can show. Same rule as `SunDisc`.
 */
function round(value: number, decimals = 3): number {
    return Number(value.toFixed(decimals));
}

function m2x(metres: number): number {
    return EYE_X + metres * PX_PER_M;
}

function m2h(metres: number): number {
    return metres * PX_PER_M;
}

type Obstacle = {
    kind: 'house' | 'tree' | 'hedge';
    distance: number;
    height: number;
    width: number;
    /** The one the caption talks about. Whether it actually blocks is computed. */
    reference?: boolean;
};

/** Three storeys, 60 m away — scenery, so the reader has something to measure against. */
const REFERENCE_HOUSE: Obstacle = {
    kind: 'house',
    distance: 60,
    height: 12,
    width: 14,
    reference: true
};

const OBSTACLES: Obstacle[] = [
    { kind: 'hedge', distance: 18, height: 2, width: 9 },
    REFERENCE_HOUSE,
    { kind: 'tree', distance: 104, height: 10, width: 7 },
    { kind: 'house', distance: 128, height: 8, width: 11 },
    { kind: 'tree', distance: 150, height: 12, width: 8 }
];

function HorizonPanel({
    altitude,
    azimuth,
    obscuration,
    frame
}: {
    altitude: number;
    azimuth: number;
    obscuration: number;
    frame: Frame;
}) {
    const geometry = useMemo(() => {
        const alt = Math.max(0.2, Math.min(30, altitude));
        const radians = (alt * Math.PI) / 180;
        const run = SUN_X - EYE_X;
        const rise = Math.min(run * Math.tan(radians), EYE_Y - 26);
        const sunY = round(EYE_Y - rise);

        const arcR = 92;
        const arcEndX = EYE_X + arcR * Math.cos(radians);
        const arcEndY = EYE_Y - arcR * Math.sin(radians);
        const arc = `M ${EYE_X + arcR} ${EYE_Y} A ${arcR} ${arcR} 0 0 0 ${arcEndX.toFixed(1)} ${arcEndY.toFixed(1)}`;

        const badgeR = arcR + 30;
        const badgeX = round(EYE_X + badgeR * Math.cos(radians / 2));
        const badgeY = round(EYE_Y - badgeR * Math.sin(radians / 2) - 16);

        // Does the reference house actually cover the sun? Ask the drawing, so the
        // caption can never claim something the picture contradicts.
        const houseX = m2x(REFERENCE_HOUSE.distance);
        const houseTopY = GROUND_Y - m2h(REFERENCE_HOUSE.height);
        const rayAtHouseY = EYE_Y - (houseX - EYE_X) * Math.tan(radians);
        const blocks = rayAtHouseY > houseTopY;

        return { alt, rise, sunY, arc, badgeX, badgeY, blocks };
    }, [altitude]);

    const moonX = round(SUN_X + frame.dx * 15);
    const moonY = round(geometry.sunY - frame.dy * 15);
    const moonR = round(15 * frame.moonRadiusRatio);

    return (
        <figure className='overflow-hidden rounded-2xl border border-white/10 bg-[#07080d]'>
            <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pt-4 sm:px-5'>
                <h2 className='text-base font-semibold text-white'>
                    Solen står kun {degrees(altitude)} over horisonten
                </h2>
                <p className='text-xs text-white/45'>Tegningen er i rigtig vinkel og rigtig skala</p>
            </div>

            <div className='relative mt-3'>
                <svg
                    viewBox={`0 0 ${VB_W} ${VB_H}`}
                    className='block h-auto w-full'
                    role='img'
                    aria-label={`Set fra siden: solen står ${degrees(altitude)} over horisonten, ${
                        geometry.blocks
                            ? `og et hus i tre etager ${REFERENCE_HOUSE.distance} meter væk dækker den helt.`
                            : `lige over taget på et hus i tre etager ${REFERENCE_HOUSE.distance} meter væk.`
                    }`}>
                    <defs>
                        <linearGradient id='tl-sky' x1='0' y1='0' x2='0' y2='1'>
                            <stop offset='0%' stopColor='#05060c' />
                            <stop offset='62%' stopColor='#181026' />
                            <stop offset='100%' stopColor='#42200c' />
                        </linearGradient>
                        <radialGradient id='tl-sunglow' cx='50%' cy='50%' r='50%'>
                            <stop offset='0%' stopColor='#f87f2e' stopOpacity='0.55' />
                            <stop offset='100%' stopColor='#f87f2e' stopOpacity='0' />
                        </radialGradient>
                        <radialGradient id='tl-sunface' cx='45%' cy='40%' r='60%'>
                            <stop offset='0%' stopColor='#fff3df' />
                            <stop offset='60%' stopColor='#ffc861' />
                            <stop offset='100%' stopColor='#f87f2e' />
                        </radialGradient>
                        <mask id='tl-sunbite'>
                            <rect x='0' y='0' width={VB_W} height={VB_H} fill='black' />
                            <circle cx={SUN_X} cy={geometry.sunY} r={15} fill='white' />
                            <circle cx={moonX} cy={moonY} r={moonR} fill='black' />
                        </mask>
                    </defs>

                    <rect x='0' y='0' width={VB_W} height={GROUND_Y} fill='url(#tl-sky)' />

                    {/* Eye level — the 0° reference the angle is measured from. */}
                    <line
                        x1={EYE_X}
                        y1={EYE_Y}
                        x2={VB_W - 8}
                        y2={EYE_Y}
                        stroke='rgba(255,255,255,0.28)'
                        strokeWidth='1'
                        strokeDasharray='5 5'
                    />

                    {/* The sightline, at the sun's true altitude. */}
                    <line
                        x1={EYE_X}
                        y1={EYE_Y}
                        x2={SUN_X}
                        y2={geometry.sunY}
                        stroke='#f87f2e'
                        strokeWidth='1.5'
                        strokeDasharray='7 4'
                        opacity='0.85'
                    />
                    <path d={geometry.arc} fill='none' stroke='#f87f2e' strokeWidth='1.5' opacity='0.9' />

                    {/* Ground and everything standing on it. */}
                    <rect x='0' y={GROUND_Y} width={VB_W} height={VB_H - GROUND_Y} fill='#04050a' />
                    <line
                        x1='0'
                        y1={GROUND_Y}
                        x2={VB_W}
                        y2={GROUND_Y}
                        stroke='rgba(255,255,255,0.16)'
                        strokeWidth='1'
                    />

                    {OBSTACLES.map((obstacle) => {
                        const x = m2x(obstacle.distance);
                        const h = m2h(obstacle.height);
                        const w = m2h(obstacle.width);
                        const highlight = obstacle.reference === true && geometry.blocks;
                        const fill = highlight ? '#241206' : '#0f131d';
                        const stroke = highlight ? 'rgba(248,127,46,0.7)' : 'rgba(255,255,255,0.14)';

                        if (obstacle.kind === 'tree') {
                            const crown = h * 0.68;

                            return (
                                <g key={`${obstacle.kind}-${obstacle.distance}`}>
                                    <rect
                                        x={x - w * 0.08}
                                        y={GROUND_Y - h * 0.45}
                                        width={Math.max(1.5, w * 0.16)}
                                        height={h * 0.45}
                                        fill={fill}
                                    />
                                    <ellipse
                                        cx={x}
                                        cy={GROUND_Y - h + crown / 2}
                                        rx={w / 2}
                                        ry={crown / 2}
                                        fill={fill}
                                        stroke={stroke}
                                        strokeWidth='1'
                                    />
                                </g>
                            );
                        }

                        return (
                            <g key={`${obstacle.kind}-${obstacle.distance}`}>
                                <rect
                                    x={x - w / 2}
                                    y={GROUND_Y - h}
                                    width={w}
                                    height={h}
                                    fill={fill}
                                    stroke={stroke}
                                    strokeWidth='1'
                                />
                                {obstacle.kind === 'house' && (
                                    <path
                                        d={`M ${x - w / 2 - 2} ${GROUND_Y - h} L ${x} ${GROUND_Y - h - h * 0.28} L ${
                                            x + w / 2 + 2
                                        } ${GROUND_Y - h} Z`}
                                        fill={fill}
                                        stroke={stroke}
                                        strokeWidth='1'
                                    />
                                )}
                            </g>
                        );
                    })}

                    {/* You, at 0 m. Drawn a touch larger than scale so you can see it. */}
                    <g>
                        <line x1={EYE_X} y1={GROUND_Y} x2={EYE_X} y2={EYE_Y} stroke='#f87f2e' strokeWidth='2' />
                        <circle cx={EYE_X} cy={EYE_Y - 3} r='3.5' fill='#f87f2e' />
                    </g>

                    {/* The sun itself, bitten in its true orientation. */}
                    <circle cx={SUN_X} cy={geometry.sunY} r='42' fill='url(#tl-sunglow)' />
                    <g mask='url(#tl-sunbite)'>
                        <circle cx={SUN_X} cy={geometry.sunY} r='15' fill='url(#tl-sunface)' />
                    </g>
                </svg>

                {/* Labels live in HTML so they stay readable at every panel width. */}
                <span
                    className='pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--brand-orange)] px-2 py-0.5 text-[11px] font-semibold text-black shadow-lg sm:text-xs'
                    style={{
                        left: `${(geometry.badgeX / VB_W) * 100}%`,
                        top: `${(geometry.badgeY / VB_H) * 100}%`
                    }}>
                    {degrees(altitude)}
                </span>
                <span
                    className='pointer-events-none absolute hidden -translate-x-1/2 text-[10px] font-medium text-white/55 sm:block'
                    style={{ left: `${(m2x(REFERENCE_HOUSE.distance) / VB_W) * 100}%`, top: '6%' }}>
                    3 etager · 60 m
                </span>
                <span
                    className='pointer-events-none absolute hidden -translate-y-1/2 text-[10px] font-medium text-[var(--brand-orange)] sm:block'
                    style={{ left: `${((EYE_X + 6) / VB_W) * 100}%`, top: '92%' }}>
                    dig
                </span>
            </div>

            <figcaption className='space-y-1 px-4 pt-3 pb-4 text-sm leading-relaxed text-white/60 sm:px-5'>
                {geometry.blocks ? (
                    <p>
                        Hele tegningen er de første {Math.round(PANEL_METRES)} meter foran dig. Et hus i tre etager{' '}
                        {REFERENCE_HOUSE.distance} meter mod {compassName(azimuth)} rager{' '}
                        <strong className='text-white/85'>højere op</strong> end solen gør — så er der ingen formørkelse
                        at se, uanset hvor godt vejret er.
                    </p>
                ) : (
                    <p>
                        Hele tegningen er de første {Math.round(PANEL_METRES)} meter foran dig. Herfra klarer solen lige
                        et hus i tre etager {REFERENCE_HOUSE.distance} meter mod {compassName(azimuth)} — men{' '}
                        <strong className='text-white/85'>alt tættere på tæller dobbelt</strong>, så en hæk eller et træ
                        i haven kan stadig tage hele synet.
                    </p>
                )}
                <p>
                    {/* altitudeAdvice er et sætningsled, ikke en sætning — det skal have
              "solen står" foran sig for at give mening. */}
                    Solen står {altitudeAdvice(altitude)}. Ved maksimum er {percent(obscuration)} af solen dækket.
                </p>
            </figcaption>
        </figure>
    );
}

/* ------------------------------------------------------------------ */
/* Coverage curve                                                      */
/* ------------------------------------------------------------------ */

const CHART_W = 640;
const CHART_H = 168;
const CHART_TOP = 12;
const CHART_BOTTOM = 148;

function CoverageChart({ circumstances }: { circumstances: Circumstances }) {
    const { curve, first, last, peak, maxObscuration, sunset, sunsetDuringEclipse } = circumstances;

    const chart = useMemo(() => {
        const t0 = first.time.getTime();
        const t1 = last.time.getTime();
        const span = Math.max(1, t1 - t0);
        const top = Math.max(0.01, maxObscuration);

        const x = (time: Date) => ((time.getTime() - t0) / span) * CHART_W;
        const y = (obscuration: number) => CHART_BOTTOM - (obscuration / top) * (CHART_BOTTOM - CHART_TOP);

        const points = curve.map((sample) => `${x(sample.time).toFixed(1)},${y(sample.obscuration).toFixed(1)}`);
        const line = `M ${points.join(' L ')}`;
        const area = `${line} L ${CHART_W},${CHART_BOTTOM} L 0,${CHART_BOTTOM} Z`;

        return {
            line,
            area,
            peakX: x(peak.time),
            peakY: y(maxObscuration),
            sunsetX: sunsetDuringEclipse ? x(sunset) : null,
            halfY: y(0.5),
            halfVisible: top >= 0.5
        };
    }, [curve, first.time, last.time, peak.time, maxObscuration, sunset, sunsetDuringEclipse]);

    return (
        <div className='rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5'>
            <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
                <h2 className='text-base font-semibold text-white'>Hvor hurtigt går det?</h2>
                <p className='text-xs text-white/45'>Dækning af solskiven, minut for minut</p>
            </div>

            <div className='relative mt-4'>
                <svg
                    viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                    className='block h-auto w-full'
                    role='img'
                    aria-label={`Kurve over hvor meget af solen der er dækket. Maksimum ${percent(
                        maxObscuration
                    )} klokken ${formatTime(peak.time)}.`}>
                    <defs>
                        <linearGradient id='tl-curve' x1='0' y1='0' x2='0' y2='1'>
                            <stop offset='0%' stopColor='#f87f2e' stopOpacity='0.55' />
                            <stop offset='100%' stopColor='#f87f2e' stopOpacity='0.03' />
                        </linearGradient>
                    </defs>

                    {chart.halfVisible && (
                        <line
                            x1='0'
                            y1={chart.halfY}
                            x2={CHART_W}
                            y2={chart.halfY}
                            stroke='rgba(255,255,255,0.12)'
                            strokeWidth='1'
                            strokeDasharray='4 6'
                        />
                    )}

                    <path d={chart.area} fill='url(#tl-curve)' />
                    <path d={chart.line} fill='none' stroke='#f87f2e' strokeWidth='2.5' />

                    {/* Drawn over the curve: after solnedgang it is all still happening,
              you just cannot see it. */}
                    {chart.sunsetX !== null && (
                        <>
                            <rect
                                x={chart.sunsetX}
                                y={CHART_TOP - 8}
                                width={Math.max(0, CHART_W - chart.sunsetX)}
                                height={CHART_BOTTOM - CHART_TOP + 8}
                                fill='rgba(6,8,16,0.72)'
                            />
                            <line
                                x1={chart.sunsetX}
                                y1={CHART_TOP - 8}
                                x2={chart.sunsetX}
                                y2={CHART_BOTTOM}
                                stroke='rgba(255,255,255,0.45)'
                                strokeWidth='1.5'
                                strokeDasharray='4 4'
                            />
                        </>
                    )}

                    <line
                        x1='0'
                        y1={CHART_BOTTOM}
                        x2={CHART_W}
                        y2={CHART_BOTTOM}
                        stroke='rgba(255,255,255,0.2)'
                        strokeWidth='1'
                    />

                    <line
                        x1={chart.peakX}
                        y1={chart.peakY}
                        x2={chart.peakX}
                        y2={CHART_BOTTOM}
                        stroke='rgba(248,127,46,0.5)'
                        strokeWidth='1'
                        strokeDasharray='3 3'
                    />
                    <circle cx={chart.peakX} cy={chart.peakY} r='6' fill='#f87f2e' />
                    <circle
                        cx={chart.peakX}
                        cy={chart.peakY}
                        r='11'
                        fill='none'
                        stroke='#f87f2e'
                        strokeWidth='1.5'
                        opacity='0.4'
                    />
                </svg>

                <span
                    className='pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-full bg-[var(--brand-orange)] px-2 py-0.5 text-[11px] font-semibold text-black'
                    style={{ left: `${(chart.peakX / CHART_W) * 100}%`, top: '0%' }}>
                    {percent(maxObscuration)}
                </span>
                {chart.sunsetX !== null && (
                    <span
                        className='pointer-events-none absolute -translate-x-1/2 text-[10px] font-medium text-white/60'
                        style={{ left: `${(chart.sunsetX / CHART_W) * 100}%`, top: '2%' }}>
                        solnedgang
                    </span>
                )}
            </div>

            <div className='mt-2 flex items-baseline justify-between text-xs text-white/45 tabular-nums'>
                <span>{formatTime(first.time)}</span>
                <span className='font-semibold text-[var(--brand-orange)]'>{formatTime(peak.time)}</span>
                <span>{formatTime(last.time)}</span>
            </div>

            <p className='mt-3 text-sm leading-relaxed text-white/65'>
                Hurtigst går det omkring start og slut:{' '}
                <strong className='text-white/90'>
                    op til {oneDecimal.format(circumstances.peakRatePerMinute)} procentpoint i minuttet
                </strong>
                . Omkring maksimum står det derimod næsten stille i et par minutter — så du behøver ikke ramme sekundet.
            </p>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

type Moment = {
    key: string;
    time: Date;
    title: string;
    body: string;
    frame: Frame;
    emphasis?: boolean;
    showHorizon?: boolean;
    seconds?: boolean;
};

function buildMoments(circumstances: Circumstances, coords: Coords): Moment[] {
    const { first, peak, last, curve, sunset, sunsetDuringEclipse, maxObscuration, durationMs } = circumstances;

    const moments: Moment[] = [];

    const firstFrame = frameAt(new Date(first.time.getTime() + 90_000), coords);
    moments.push({
        key: 'first',
        time: first.time,
        title: 'Det begynder',
        body: `Månen rører solens ${biteEdge(
            firstFrame
        )}. Der er endnu intet at se med det blotte øje — men gennem formørkelsesbriller er hakket der allerede.`,
        frame: frameAt(first.time, coords),
        seconds: true
    });

    const quarter = crossingTime(curve, 0.25, peak.time);
    if (quarter && maxObscuration >= 0.25) {
        moments.push({
            key: 'quarter',
            time: quarter,
            title: 'En fjerdedel er væk',
            body: '25 % af solskiven er dækket. Øjet snyder stadig: lyset ser helt normalt ud, for solen er så voldsomt stærk at resten sagtens kan bære det.',
            frame: frameAt(quarter, coords)
        });
    }

    const half = crossingTime(curve, 0.5, peak.time);
    if (half && maxObscuration >= 0.5) {
        moments.push({
            key: 'half',
            time: half,
            title: 'Halvdelen',
            body: 'Nu er halvdelen af solen skjult. Farverne bliver en anelse mere metalliske, og skygger under træer bliver til hundredvis af små halvmåner.',
            frame: frameAt(half, coords)
        });
    }

    moments.push({
        key: 'peak',
        time: peak.time,
        title: 'Maksimum',
        body: `${percent(maxObscuration)} af solen er dækket — så meget bliver det. Solen står ${degrees(
            peak.altitude
        )} oppe i retning ${compassName(peak.azimuth)} (${compassPoint(peak.azimuth)}).`,
        frame: frameAt(peak.time, coords),
        emphasis: true,
        seconds: true,
        showHorizon: peak.altitude < 2
    });

    if (sunsetDuringEclipse) {
        const sunsetFrame = frameAt(sunset, coords);
        moments.push({
            key: 'sunset',
            time: sunset,
            title: 'Solen går ned — midt i det hele',
            body: `Her er det slut for dig: solen forsvinder bag horisonten mens ${percent(
                sunsetFrame.obscuration
            )} stadig er dækket. Formørkelsen fortsætter, men under horisonten.`,
            frame: sunsetFrame,
            showHorizon: true
        });
    }

    const lastFrame = frameAt(last.time, coords);
    const minutesAfterSunset = Math.round((last.time.getTime() - sunset.getTime()) / 60_000);
    moments.push({
        key: 'last',
        time: last.time,
        title: sunsetDuringEclipse ? 'Det slutter — men under horisonten' : 'Det slutter',
        body: sunsetDuringEclipse
            ? `På papiret slipper månen solens kant nu. Solen gik ned ${minutesAfterSunset} ${
                  minutesAfterSunset === 1 ? 'minut' : 'minutter'
              } før, så det sidste kan ikke ses herfra. Hele forløbet varede ${formatDuration(durationMs)}.`
            : `Månen slipper solens kant, og solen er hel igen. Hele forløbet varede ${formatDuration(durationMs)}.`,
        frame: lastFrame,
        showHorizon: true,
        seconds: true
    });

    return moments.sort((a, b) => a.time.getTime() - b.time.getTime());
}

function TimelineItem({ moment, isLast }: { moment: Moment; isLast: boolean }) {
    return (
        <li className='flex gap-4'>
            <div className='flex w-[72px] shrink-0 flex-col items-center'>
                <div
                    className={`rounded-full ${
                        moment.emphasis ? 'ring-2 ring-[var(--brand-orange)]/60' : 'ring-1 ring-white/10'
                    }`}>
                    <SunDisc frame={moment.frame} size={72} showHorizon={moment.showHorizon} />
                </div>
                {!isLast && <span aria-hidden className='mt-2 w-px flex-1 bg-gradient-to-b from-white/20 to-white/5' />}
            </div>

            <div className={`min-w-0 flex-1 ${isLast ? 'pb-1' : 'pb-9'}`}>
                <div className='flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5'>
                    <span
                        className={`text-3xl leading-none font-semibold tracking-tight tabular-nums sm:text-4xl ${
                            moment.emphasis ? 'text-[var(--brand-orange)]' : 'text-white'
                        }`}>
                        {formatTime(moment.time)}
                    </span>
                    {moment.seconds && (
                        <span className='text-xs text-white/35 tabular-nums'>{formatTimeWithSeconds(moment.time)}</span>
                    )}
                </div>
                <h3 className='mt-2 text-base font-semibold text-white'>{moment.title}</h3>
                <p className='mt-1 text-sm leading-relaxed text-white/60'>{moment.body}</p>
                <p className='mt-1.5 text-xs text-white/35'>
                    {/* Efter solnedgang er højden negativ. At klemme den op på 0,0° og
              stadig skrive "over horisonten" er forkert — så sig det som det er. */}
                    {moment.frame.altitude < 0
                        ? 'Solen er under horisonten'
                        : `Solen ${degrees(moment.frame.altitude)} over horisonten`}{' '}
                    · {compassPoint(moment.frame.azimuth)}
                </p>
            </div>
        </li>
    );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function VariantTidslinje() {
    const { location, setLocation, locate, geoStatus, circumstances } = useSolLocation();
    const [mounted, setMounted] = useState(false);
    const [shared, setShared] = useState(false);
    const shareTimer = useRef<number | null>(null);
    const pickGeneration = useRef(0);

    useEffect(() => {
        setMounted(true);

        return () => {
            if (shareTimer.current !== null) window.clearTimeout(shareTimer.current);
        };
    }, []);

    const now = useNow(mounted);
    const coords = useMemo<Coords>(() => ({ lat: location.lat, lon: location.lon }), [location.lat, location.lon]);
    const inDenmark = isInDenmark(coords);

    const moments = useMemo(() => (circumstances ? buildMoments(circumstances, coords) : []), [circumstances, coords]);

    // The whole page re-renders once a second; these two must not follow along.
    const peakFrame = useMemo(
        () => (circumstances ? frameAt(circumstances.peak.time, coords) : null),
        [circumstances, coords]
    );

    // Nålen og tallene flytter sig med det samme; adressenavnet kommer bagefter.
    // Generationstælleren sikrer, at et langsomt opslag på det første klik ikke
    // lander ovenpå et hurtigere andet klik.
    async function onPickMap(picked: Coords) {
        const generation = ++pickGeneration.current;
        setLocation({
            ...picked,
            label: `${picked.lat.toFixed(3)}°N, ${picked.lon.toFixed(3)}°Ø`,
            source: 'map'
        });
        const label = await labelForPoint(picked);
        if (generation !== pickGeneration.current) return;
        setLocation({ ...picked, label, source: 'map' });
    }

    function onPickAddress(picked: SolLocation) {
        setLocation(picked);
    }

    async function onShare() {
        const url = window.location.href;
        const text = circumstances
            ? `Solformørkelsen ${formatTime(circumstances.peak.time)} over ${shortPlace(
                  location.label
              )} — ${percent(circumstances.maxObscuration)} af solen dækket.`
            : 'Solformørkelsen 12. august 2026';
        try {
            if (typeof navigator !== 'undefined' && navigator.share) {
                await navigator.share({ title: 'Solformørkelsen 12. august 2026', text, url });

                return;
            }
            await navigator.clipboard.writeText(url);
            setShared(true);
            // A second copy before the badge expires would otherwise orphan the
            // first timer, and it would clear the badge mid-way through round two.
            if (shareTimer.current !== null) window.clearTimeout(shareTimer.current);
            shareTimer.current = window.setTimeout(() => setShared(false), 2400);
        } catch {
            // Cancelled share or blocked clipboard — nothing to recover from.
        }
    }

    const place = shortPlace(location.label);

    /* ---- phase, countdown and the one bold sentence ---- */

    const phase = useMemo(() => {
        if (!circumstances) return 'none' as const;
        if (!mounted) return 'before' as const;
        if (now < circumstances.first.time) return 'before' as const;
        if (now < circumstances.visibleUntil) return 'during' as const;
        if (now < circumstances.last.time) return 'set' as const;

        return 'after' as const;
    }, [circumstances, mounted, now]);

    const liveFrame = useMemo(() => {
        if (!circumstances || !mounted) return null;
        if (phase !== 'during' && phase !== 'set') return null;

        return frameAt(now, coords);
    }, [circumstances, mounted, phase, now, coords]);

    // Only after hydration: on the server "i dag" is anybody's guess, and the
    // first client render must match the HTML it replaces.
    const isEclipseDay =
        mounted && circumstances !== null && dayFormat.format(now) === dayFormat.format(circumstances.peak.time);
    const weekday = circumstances ? weekdayFormat.format(circumstances.peak.time) : 'onsdag';

    const headline = useMemo(() => {
        if (!circumstances) return '';
        const share = percent(circumstances.maxObscuration);
        if (phase === 'during' && liveFrame) {
            return `Det sker nu — ${percent(liveFrame.obscuration)} af solen er dækket over ${place}.`;
        }
        if (phase === 'set') {
            return `Solen er gået ned over ${place} — resten af formørkelsen sker under horisonten.`;
        }
        if (phase === 'after') {
            // "Næste gang" må ikke lyde som "næste solformørkelse" — der kommer en
            // 2. august 2027, men kun 25 % dyb. Kørt over astronomy-engine for
            // København: ingen formørkelse frem til 2060 når over 82 %, og den
            // næste der er i nærheden er 11. juni 2048 med 81,6 %.
            return `${share} af solen forsvandt over ${place}. Næste gang, den bliver næsten så dyb, er 11. juni 2048.`;
        }

        return `${share} af solen forsvinder over ${place} ${isEclipseDay ? 'i aften' : `${weekday} aften`}.`;
    }, [circumstances, phase, liveFrame, place, isEclipseDay, weekday]);

    const countdown = useMemo(() => {
        if (!circumstances || !mounted) return null;
        if (phase === 'before') {
            return {
                ms: circumstances.first.time.getTime() - now.getTime(),
                label: `til formørkelsen begynder over ${place}`
            };
        }
        if (phase === 'during') {
            if (now < circumstances.peak.time) {
                return {
                    ms: circumstances.peak.time.getTime() - now.getTime(),
                    label: `til maksimum klokken ${formatTime(circumstances.peak.time)}`
                };
            }

            return {
                ms: circumstances.visibleUntil.getTime() - now.getTime(),
                label: circumstances.sunsetDuringEclipse
                    ? `til solen går ned klokken ${formatTime(circumstances.sunset)}`
                    : `til det er slut klokken ${formatTime(circumstances.last.time)}`
            };
        }

        return null;
    }, [circumstances, mounted, phase, now, place]);

    return (
        <main className='min-h-screen bg-[#050609] text-white'>
            <div className='mx-auto w-full max-w-5xl px-4 pt-8 pb-[calc(72px+env(safe-area-inset-bottom))] sm:pt-12'>
                {/* ---------------- Hero ---------------- */}
                <header className='mx-auto max-w-2xl'>
                    <p className='text-[11px] font-medium tracking-[0.2em] text-[var(--brand-orange)] uppercase'>
                        Onsdag den 12. august 2026
                    </p>

                    <h1 className='mt-3 text-[2rem] leading-[1.08] font-semibold tracking-tight sm:text-5xl'>
                        Solformørkelsen
                        <span className='block text-white/45'>over {place}</span>
                    </h1>

                    {circumstances ? (
                        <>
                            <p className='mt-5 text-xl leading-snug font-medium text-white/90 sm:text-2xl'>
                                {headline}
                            </p>

                            <div className='mt-7 flex flex-wrap items-end justify-between gap-4'>
                                {countdown ? (
                                    <Countdown ms={countdown.ms} label={countdown.label} />
                                ) : mounted ? (
                                    <div className='text-sm text-white/50'>
                                        Maksimum var klokken {formatTime(circumstances.peak.time)}.
                                    </div>
                                ) : (
                                    // Placeholder until the clock is the browser's, not the server's.
                                    <div className='h-[68px] w-40 rounded-lg bg-white/[0.04]' aria-hidden />
                                )}

                                <button
                                    type='button'
                                    onClick={onShare}
                                    aria-label='Del siden'
                                    className='flex h-11 min-h-11 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 text-sm font-medium text-white/80 transition hover:border-[var(--brand-orange)] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]/50'>
                                    {shared ? (
                                        <Check className='h-4 w-4 text-[var(--brand-orange)]' aria-hidden />
                                    ) : (
                                        <Share2 className='h-4 w-4' aria-hidden />
                                    )}
                                    {shared ? 'Link kopieret' : 'Del'}
                                </button>
                            </div>

                            <dl className='mt-7 grid grid-cols-3 gap-3 border-y border-white/10 py-4'>
                                <div>
                                    <dt className='text-[10px] tracking-[0.12em] text-white/40 uppercase'>Start</dt>
                                    <dd className='mt-1 text-lg font-semibold tabular-nums'>
                                        {formatTime(circumstances.first.time)}
                                    </dd>
                                </div>
                                <div>
                                    <dt className='text-[10px] tracking-[0.12em] text-white/40 uppercase'>Maksimum</dt>
                                    <dd className='mt-1 text-lg font-semibold text-[var(--brand-orange)] tabular-nums'>
                                        {formatTime(circumstances.peak.time)}
                                    </dd>
                                </div>
                                <div>
                                    <dt className='text-[10px] tracking-[0.12em] text-white/40 uppercase'>
                                        {circumstances.sunsetDuringEclipse ? 'Solnedgang' : 'Slut'}
                                    </dt>
                                    <dd className='mt-1 text-lg font-semibold tabular-nums'>
                                        {formatTime(circumstances.visibleUntil)}
                                    </dd>
                                </div>
                            </dl>
                        </>
                    ) : (
                        <p className='mt-5 text-lg leading-snug text-white/70'>
                            Vi kunne ikke regne formørkelsen ud for det sted. Prøv en adresse i Danmark.
                        </p>
                    )}

                    {/* ---------------- Address ---------------- */}
                    <div className='mt-6'>
                        <AddressSearch
                            onPick={onPickAddress}
                            onLocate={locate}
                            geoStatus={geoStatus}
                            placeholder='Skriv din adresse …'
                        />
                        <p className='mt-2 flex items-center gap-1.5 text-xs text-white/40'>
                            <MapPin className='h-3.5 w-3.5 shrink-0' aria-hidden />
                            <span className='truncate'>{location.label}</span>
                        </p>
                    </div>

                    {!inDenmark && (
                        <p className='mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-sm leading-relaxed text-white/60'>
                            Stedet ligger uden for Danmark. Tallene herunder gælder stadig for det punkt, men siden er
                            skrevet til danske forhold — søg på en dansk adresse for det fulde billede.
                        </p>
                    )}
                </header>

                {circumstances && (
                    <>
                        {/* ---------------- Sunset warning ---------------- */}
                        {circumstances.sunsetDuringEclipse && (
                            <div className='mx-auto mt-8 max-w-2xl rounded-2xl border border-[var(--brand-orange)]/30 bg-[var(--brand-orange)]/[0.07] p-4'>
                                <p className='flex items-start gap-3 text-sm leading-relaxed text-white/80'>
                                    <Sunset
                                        className='mt-0.5 h-5 w-5 shrink-0 text-[var(--brand-orange)]'
                                        aria-hidden
                                    />
                                    <span>
                                        <strong className='text-white'>Solen når ikke at blive hel igen.</strong> Fra{' '}
                                        {place} går solen ned klokken {formatTime(circumstances.sunset)} — omkring{' '}
                                        {Math.round(
                                            (circumstances.last.time.getTime() - circumstances.sunset.getTime()) /
                                                60_000
                                        )}{' '}
                                        minutter før formørkelsen officielt slutter{' '}
                                        {formatTime(circumstances.last.time)}. Det sidste stykke sker under horisonten
                                        og kan ikke ses.
                                    </span>
                                </p>
                            </div>
                        )}

                        {/* ---------------- Signature graphic (wide) ---------------- */}
                        {peakFrame && (
                            <div className='mx-auto mt-8 max-w-4xl'>
                                <HorizonPanel
                                    altitude={circumstances.peak.altitude}
                                    azimuth={circumstances.peak.azimuth}
                                    obscuration={circumstances.maxObscuration}
                                    frame={peakFrame}
                                />
                            </div>
                        )}

                        {/* ---------------- Timeline ---------------- */}
                        <section className='mx-auto mt-12 max-w-2xl'>
                            <h2 className='text-xs font-medium tracking-[0.2em] text-white/40 uppercase'>
                                Aftenens forløb
                            </h2>
                            <p className='mt-2 text-sm leading-relaxed text-white/55'>
                                {moments.length} øjeblikke, beregnet for netop {location.label}. Hver sol er tegnet
                                præcis som den står på himlen i det sekund.
                            </p>

                            <ol className='mt-8'>
                                {moments.map((moment, index) => (
                                    <TimelineItem
                                        key={moment.key}
                                        moment={moment}
                                        isLast={index === moments.length - 1}
                                    />
                                ))}
                            </ol>
                        </section>

                        {/* ---------------- Curve ---------------- */}
                        <section className='mx-auto mt-10 max-w-2xl'>
                            <CoverageChart circumstances={circumstances} />
                        </section>

                        {/* ---------------- Map (wide) ---------------- */}
                        <section className='mx-auto mt-10 max-w-4xl'>
                            <h2 className='text-xs font-medium tracking-[0.2em] text-white/40 uppercase'>
                                Hvilken vej skal du kigge?
                            </h2>
                            <p className='mt-2 max-w-2xl text-sm leading-relaxed text-white/55'>
                                Solen står i retning {compassName(circumstances.peak.azimuth)} (
                                {compassPoint(circumstances.peak.azimuth)}, {Math.round(circumstances.peak.azimuth)}°)
                                ved maksimum. Den orange stråle viser sigtelinjen fra dit punkt — tryk et andet sted på
                                kortet for at flytte dig.
                            </p>
                            <div className='mt-4 overflow-hidden rounded-2xl border border-white/10'>
                                <SolMap
                                    location={coords}
                                    onPick={onPickMap}
                                    sunAzimuth={circumstances.peak.azimuth}
                                    showSightline
                                    zoom={13}
                                    className='h-[240px] w-full'
                                />
                            </div>
                        </section>
                    </>
                )}

                {/* ---------------- Safety — always, also without circumstances ------ */}
                <section className='mx-auto mt-10 max-w-2xl'>
                    <SafetyNote />
                </section>

                {circumstances && (
                    <>
                        {/* ---------------- How to watch ---------------- */}
                        <section className='mx-auto mt-10 max-w-2xl'>
                            <h2 className='text-base font-semibold text-white'>Sådan ser du den</h2>
                            <ol className='mt-4 space-y-4'>
                                {[
                                    {
                                        icon: Compass,
                                        text: `Find et sted med helt fri udsigt mod ${compassName(
                                            circumstances.peak.azimuth
                                        )} — vandet, en mark, en høj altan eller en bakke. Med solen ${degrees(
                                            circumstances.peak.altitude
                                        )} oppe er en husrække nok til at ødelægge det hele.`
                                    },
                                    {
                                        icon: Clock3,
                                        text: `Vær på plads senest ${formatTime(
                                            circumstances.first.time
                                        )}. Det bedste er de sidste tyve minutter op til ${formatTime(
                                            circumstances.peak.time
                                        )}, hvor solen både er dybest dækket og lavest på himlen.`
                                    },
                                    {
                                        icon: Sunset,
                                        text: circumstances.sunsetDuringEclipse
                                            ? `Bliv til solnedgangen ${formatTime(
                                                  circumstances.sunset
                                              )} — en formørket sol der går ned er synet, folk husker. Det er også det sidste, der er at se.`
                                            : `Bliv til ${formatTime(
                                                  circumstances.last.time
                                              )}, hvor solen er hel igen. Slutningen går lige så hurtigt som starten.`
                                    }
                                ].map((step, index) => (
                                    <li key={index} className='flex gap-3'>
                                        <span className='mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/5'>
                                            <step.icon className='h-4 w-4 text-[var(--brand-orange)]' aria-hidden />
                                        </span>
                                        <p className='text-sm leading-relaxed text-white/65'>{step.text}</p>
                                    </li>
                                ))}
                            </ol>

                            <p className='mt-6 text-xs leading-relaxed text-white/35'>
                                Alle klokkeslæt er dansk tid, beregnet for {location.label} ({location.lat.toFixed(3)}
                                °N, {location.lon.toFixed(3)}°Ø). Tallene ændrer sig med få minutter hen over landet —
                                søg din egen adresse øverst.
                            </p>
                        </section>
                    </>
                )}
            </div>
        </main>
    );
}
