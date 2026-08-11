'use client';

import { useEffect, useState } from 'react';

import { VariantHimmel } from '@/components/sol/variant-himmel';
import { VariantKort } from '@/components/sol/variant-kort';
import { VariantTidslinje } from '@/components/sol/variant-tidslinje';

const VARIANTS = [
    { key: 'kort', label: 'Kortet', Component: VariantKort },
    { key: 'himmel', label: 'Himlen', Component: VariantHimmel },
    { key: 'tidslinje', label: 'Tidslinjen', Component: VariantTidslinje }
] as const;

type VariantKey = (typeof VARIANTS)[number]['key'];

function isVariantKey(value: string | null): value is VariantKey {
    return VARIANTS.some((variant) => variant.key === value);
}

/**
 * Three presentations of the same computed circumstances behind one route.
 * `?v=kort|himmel|tidslinje` picks one, so a specific view can be linked
 * directly; the switcher lets a visitor compare them on a phone.
 */
export function SolClient() {
    const [variant, setVariant] = useState<VariantKey>('kort');

    useEffect(() => {
        const fromUrl = new URLSearchParams(window.location.search).get('v');
        if (isVariantKey(fromUrl)) setVariant(fromUrl);
    }, []);

    function choose(next: VariantKey) {
        setVariant(next);
        const url = new URL(window.location.href);
        url.searchParams.set('v', next);
        window.history.replaceState(null, '', url);
    }

    const Active = VARIANTS.find((entry) => entry.key === variant)!.Component;

    return (
        <>
            <Active />

            <div className='pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]'>
                <div className='pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-black/75 p-1 shadow-2xl backdrop-blur-md'>
                    <span className='px-2 text-[10px] font-medium tracking-wider text-white/35 uppercase'>Visning</span>
                    {VARIANTS.map((entry) => (
                        <button
                            key={entry.key}
                            type='button'
                            onClick={() => choose(entry.key)}
                            aria-pressed={entry.key === variant}
                            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                                entry.key === variant
                                    ? 'bg-[var(--brand-orange)] text-black'
                                    : 'text-white/60 hover:text-white'
                            }`}>
                            {entry.label}
                        </button>
                    ))}
                </div>

                <p className='pointer-events-auto text-[10px] text-white/25'>
                    Bygget af{' '}
                    <a href='https://agentics.dk' className='underline underline-offset-2 hover:text-white/50'>
                        Agentics
                    </a>{' '}
                    ·{' '}
                    <a
                        href='https://github.com/pksorensen/eclipse-dk-2026'
                        className='underline underline-offset-2 hover:text-white/50'>
                        kildekode
                    </a>
                </p>
            </div>
        </>
    );
}
