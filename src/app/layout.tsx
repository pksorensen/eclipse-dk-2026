import type { ReactNode } from 'react';

import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';

import './globals.css';

const geistSans = localFont({
    src: './fonts/GeistVF.woff',
    variable: '--font-geist-sans',
    weight: '100 900'
});

const geistMono = localFont({
    src: './fonts/GeistMonoVF.woff',
    variable: '--font-geist-mono',
    weight: '100 900'
});

export const metadata: Metadata = {
    metadataBase: new URL('https://eclipse.arvo.works'),
    title: 'Solformørkelsen 12. august 2026 — se den fra din adresse',
    description:
        'Indtast din adresse og få de præcise klokkeslæt for solformørkelsen onsdag den 12. august 2026: hvornår den starter, hvornår 83 % af solen er dækket — og hvilken vej du skal kigge.',
    openGraph: {
        title: 'Solformørkelsen 12. august 2026 — se den fra din adresse',
        // Ingen superlativ her. Sweep over seks danske punkter med
        // astronomy-engine: 2026 topper på 85,1 % (Tønder), men 11. juni 2048
        // rammer 85,4 % over Skagen og 23. juli 2093 rammer 88,3 % over Tønder,
        // begge højt på himlen. "Dybeste i dette århundrede" var altså forkert.
        description:
            'Præcise klokkeslæt for din adresse: hvornår den starter, hvornår 83 % af solen er dækket — og hvilken vej du skal kigge, mens solen går ned.',
        type: 'website',
        locale: 'da_DK',
        siteName: 'Solformørkelsen 2026'
    }
};

// themeColor and viewportFit only take effect from the viewport export; Next
// ignores them in `metadata`. viewport-fit=cover is what makes the fixed
// bottom bars respect the notch on a phone.
export const viewport: Viewport = {
    themeColor: '#000000',
    colorScheme: 'dark',
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover'
};

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang='da' className={`${geistSans.variable} ${geistMono.variable}`}>
            <body>{children}</body>
        </html>
    );
}
