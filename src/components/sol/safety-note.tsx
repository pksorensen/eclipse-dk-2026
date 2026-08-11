'use client';

import { ShieldAlert } from 'lucide-react';

/**
 * Non-negotiable on every variant. 83 % covered still leaves a sliver of
 * photosphere roughly as bright as an unobscured sun — a low sun that is
 * comfortable to look at is exactly the trap, because the damage is painless.
 */
export function SafetyNote({ compact = false }: { compact?: boolean }) {
    if (compact) {
        return (
            <p className='flex items-start gap-2 text-xs leading-relaxed text-amber-200/80'>
                <ShieldAlert className='mt-px h-4 w-4 shrink-0' aria-hidden />
                <span>
                    Kig <strong>aldrig</strong> direkte på solen uden godkendte solformørkelsesbriller (ISO 12312-2).
                    Solbriller, film og eksponerede negativer duer ikke.
                </span>
            </p>
        );
    }

    return (
        <div className='rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-4'>
            <div className='flex items-start gap-3'>
                <ShieldAlert className='mt-0.5 h-5 w-5 shrink-0 text-amber-300' aria-hidden />
                <div className='space-y-1.5'>
                    <p className='text-sm font-semibold text-amber-100'>Se sikkert på solen</p>
                    <p className='text-sm leading-relaxed text-amber-100/75'>
                        Brug godkendte solformørkelsesbriller (ISO 12312-2). Almindelige solbriller, røget glas,
                        CD&apos;er og kameralinser beskytter <em>ikke</em>. Selv når 83 % er dækket, er den sidste
                        sølvkant stærk nok til at give varige skader på nethinden — og det gør ikke ondt undervejs.
                    </p>
                    <p className='text-sm leading-relaxed text-amber-100/75'>
                        Uden briller: brug et <strong>hulkamera</strong>, eller kig på solpletterne gennem løvet — hvert
                        hul mellem bladene tegner en lille formørket sol på jorden.
                    </p>
                </div>
            </div>
        </div>
    );
}
