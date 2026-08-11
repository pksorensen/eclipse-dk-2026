import { ImageResponse } from 'next/og';

export const alt = 'Solformørkelsen 12. august 2026 — se den fra din adresse';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/**
 * The bite is drawn as a black disc laid over an orange one rather than as an
 * SVG mask: Satori (which renders this) supports border-radius and absolute
 * positioning, not masks. The offset is the real one: solving the circle-lens
 * area formula for 83,5 % overlap gives a centre separation of 0,26·r, i.e.
 * 39 px at r = 150 — 27,6 px along each axis. Eyeballing it makes the crescent
 * far too fat (the first attempt read as ~66 %).
 */
export default function OpengraphImage() {
    return new ImageResponse(
        (
            <div
                style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    background: '#000',
                    color: '#fff',
                    fontFamily: 'sans-serif',
                    padding: '0 80px'
                }}>
                <div style={{ display: 'flex', position: 'relative', width: 340, height: 340 }}>
                    <div
                        style={{
                            position: 'absolute',
                            width: 300,
                            height: 300,
                            top: 20,
                            left: 20,
                            borderRadius: 150,
                            background: '#f87f2e',
                            boxShadow: '0 0 90px 30px rgba(248,127,46,0.45)'
                        }}
                    />
                    <div
                        style={{
                            position: 'absolute',
                            width: 306,
                            height: 306,
                            top: -11,
                            left: -11,
                            borderRadius: 153,
                            background: '#000'
                        }}
                    />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', marginLeft: 72, maxWidth: 640 }}>
                    <div style={{ fontSize: 26, letterSpacing: 4, color: '#f87f2e' }}>ONSDAG 12. AUGUST 2026</div>
                    <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.05, marginTop: 18 }}>
                        Solformørkelsen — set fra din adresse
                    </div>
                    <div style={{ fontSize: 30, color: 'rgba(255,255,255,0.65)', marginTop: 26, lineHeight: 1.35 }}>
                        Præcise klokkeslæt, hvor meget der dækkes, og hvilken vej du skal kigge.
                    </div>
                    <div style={{ fontSize: 26, color: 'rgba(255,255,255,0.35)', marginTop: 34 }}>
                        eclipse.arvo.works
                    </div>
                </div>
            </div>
        ),
        size
    );
}
