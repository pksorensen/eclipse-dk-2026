'use client';

import { useId } from 'react';

import type { Frame } from '@/lib/eclipse';

/**
 * The sun with the moon across it, drawn in the true orientation for the
 * observer's location — not a stock crescent.
 *
 * `frame.dx` / `frame.dy` are the moon's offset from the sun's centre in solar
 * radii, in a frame where +x is to the viewer's right and +y is towards the
 * zenith. SVG's y axis points down, hence the negation.
 */
export function SunDisc({
    frame,
    size = 220,
    showHorizon = false,
    showGlow = true,
    className = ''
}: {
    frame: Frame;
    size?: number;
    /** Draw the horizon line when the sun is close to setting. */
    showHorizon?: boolean;
    showGlow?: boolean;
    className?: string;
}) {
    const uid = useId().replace(/:/g, '');
    const sunRadius = 100;
    // Enough room for the glow and, when asked, a little sky beneath the sun.
    const extent = 190;

    // Node and the browser do not agree on the last bits of a trig result, so the
    // server and client renders of the same instant differ around the 11th decimal
    // — enough for React to call it a hydration mismatch. Every number that reaches
    // an attribute gets rounded to a precision far below what a pixel can show.
    const round = (value: number, decimals = 3) => Number(value.toFixed(decimals));

    const moonX = round(frame.dx * sunRadius);
    const moonY = round(-frame.dy * sunRadius);
    const moonRadius = round(frame.moonRadiusRatio * sunRadius);

    // The glow collapses as the sun is eaten — this is what people actually notice
    // outdoors long before they notice the shape.
    const light = 1 - frame.obscuration;
    const glowOpacity = round(0.15 + 0.55 * light);
    const glowRadius = round(sunRadius * (1.25 + 0.9 * light));

    const horizonY = round(-frame.horizonOffset * sunRadius);
    const horizonVisible = showHorizon && horizonY > -extent && horizonY < extent * 1.6;

    return (
        <svg
            viewBox={`${-extent} ${-extent} ${extent * 2} ${extent * 2}`}
            width={size}
            height={size}
            className={className}
            role='img'
            aria-label={`Solen ${(frame.obscuration * 100).toFixed(0)} procent dækket`}>
            <defs>
                <radialGradient id={`sun-${uid}`} cx='50%' cy='50%' r='50%'>
                    <stop offset='0%' stopColor='#fff6e5' />
                    <stop offset='55%' stopColor='#ffc861' />
                    <stop offset='100%' stopColor='#f87f2e' />
                </radialGradient>

                <radialGradient id={`glow-${uid}`} cx='50%' cy='50%' r='50%'>
                    <stop offset='0%' stopColor='#ffb066' stopOpacity={glowOpacity} />
                    <stop offset='45%' stopColor='#f87f2e' stopOpacity={glowOpacity * 0.45} />
                    <stop offset='100%' stopColor='#f87f2e' stopOpacity='0' />
                </radialGradient>

                {/* Sun minus moon: the lit part is whatever the moon is not covering. */}
                <mask id={`bite-${uid}`}>
                    <rect x={-extent} y={-extent} width={extent * 2} height={extent * 2} fill='black' />
                    <circle cx={0} cy={0} r={sunRadius} fill='white' />
                    <circle cx={moonX} cy={moonY} r={moonRadius} fill='black' />
                </mask>
            </defs>

            {showGlow && <circle cx={0} cy={0} r={glowRadius} fill={`url(#glow-${uid})`} />}

            <g mask={`url(#bite-${uid})`}>
                <circle cx={0} cy={0} r={sunRadius} fill={`url(#sun-${uid})`} />
            </g>

            {/* Drawn last so the ground actually hides the sun as it sets. */}
            {horizonVisible && (
                <g>
                    <rect
                        x={-extent}
                        y={horizonY}
                        width={extent * 2}
                        height={extent * 2 - horizonY}
                        fill='rgba(4,6,12,0.92)'
                    />
                    <line
                        x1={-extent}
                        y1={horizonY}
                        x2={extent}
                        y2={horizonY}
                        stroke='rgba(255,255,255,0.3)'
                        strokeWidth={2}
                    />
                </g>
            )}
        </svg>
    );
}
