/**
 * Local circumstances for the partial solar eclipse of 12 August 2026, as seen
 * from anywhere in Denmark.
 *
 * The heavy lifting (VSOP87 sun, ELP lunar theory, topocentric parallax) is done
 * by `astronomy-engine`. This module turns that into the handful of numbers the
 * UI actually draws, and — importantly — into the *geometry* of the two discs so
 * the sun can be rendered with the moon in its true orientation.
 *
 * Validated against published values for Copenhagen (2026-08-12):
 *   first contact 19:10:04 → ours 19:10:01
 *   maximum       20:03:33 → ours 20:03:29   (83.48 % obscured, sun 5.6° up)
 * The published 83.44 % is astronomy-engine's own `obscuration`; the 0.04 pp gap
 * is our disc radii, and every displayed number comes from our formula so the
 * live counter and the headline can never disagree.
 * TheSkyLive's "ends 20:48:06" is wrong: at that instant the discs still overlap
 * by a wide margin (separation 0.466° vs summed radii 0.534°). Last contact is
 * 20:54:37 — about two minutes *after* the sun has already set over Copenhagen.
 */
import {
    AngleBetween,
    AstroTime,
    Body,
    Equator,
    Horizon,
    Observer,
    SearchLocalSolarEclipse,
    SearchRiseSet,
    Spherical,
    VectorFromSphere
} from 'astronomy-engine';

/** Metres per astronomical unit. */
const AU_METRES = 1.4959787069098932e11;
const SUN_RADIUS_METRES = 6.96e8;
const MOON_RADIUS_METRES = 1.7374e6;
const DEG = 180 / Math.PI;

/** The eclipse we care about. Searches start the midnight before it. */
export const ECLIPSE_DATE = '2026-08-12';
export const ECLIPSE_SEARCH_START = new Date('2026-08-11T12:00:00Z');
export const TIMEZONE = 'Europe/Copenhagen';

export type Coords = { lat: number; lon: number };

/** A named moment during the eclipse. */
export type Contact = {
    time: Date;
    /** Refracted altitude of the sun's centre, degrees. Negative = below horizon. */
    altitude: number;
    /** Compass bearing of the sun, degrees clockwise from true north. */
    azimuth: number;
};

/**
 * A single rendered frame: everything needed to draw the sun, the moon on top of
 * it, and the horizon behind both.
 *
 * The offset is expressed in *solar radii*, in a screen frame for an observer
 * facing the sun: +x is to the observer's right, +y is up towards the zenith.
 * Multiply by the on-screen sun radius to get pixels.
 */
export type Frame = {
    time: Date;
    /** Fraction of the sun's *area* hidden, 0–1. This is the honest "how dark". */
    obscuration: number;
    /** Fraction of the sun's *diameter* hidden, 0–1. The number almanacs quote. */
    magnitude: number;
    altitude: number;
    azimuth: number;
    /** Moon centre offset from sun centre, in solar radii. */
    dx: number;
    dy: number;
    /** Moon's apparent radius as a multiple of the sun's. ~1.03 for this eclipse. */
    moonRadiusRatio: number;
    /**
     * Where the horizon sits relative to the sun's centre, in solar radii.
     * Positive = horizon is below the sun (sun is up). Once this drops below -1
     * the sun has fully set.
     */
    horizonOffset: number;
};

export type Circumstances = {
    coords: Coords;
    /** Peak obscuration (area) and magnitude (diameter). */
    maxObscuration: number;
    maxMagnitude: number;
    first: Contact;
    peak: Contact;
    last: Contact;
    /** Sunset that evening. */
    sunset: Date;
    /** True when the sun sets before last contact — the eclipse outlives the view. */
    sunsetDuringEclipse: boolean;
    /** Last moment the eclipse is actually above the horizon: min(last, sunset). */
    visibleUntil: Date;
    /** Whole eclipse, first→last contact, in milliseconds. */
    durationMs: number;
    /**
     * Obscuration sampled every 30 s from first to last contact. Drives the
     * "how fast does it happen" curve without recomputing on every render.
     */
    curve: Array<{ time: Date; obscuration: number; altitude: number }>;
    /** Fastest rate of change, in percentage points of obscuration per minute. */
    peakRatePerMinute: number;
};

function observerFor({ lat, lon }: Coords): Observer {
    return new Observer(lat, lon, 10);
}

/** Topocentric angular separation of the two disc centres, and their radii. */
function discGeometry(time: AstroTime, observer: Observer) {
    const sun = Equator(Body.Sun, time, observer, true, true);
    const moon = Equator(Body.Moon, time, observer, true, true);

    const separation = AngleBetween(
        VectorFromSphere(new Spherical(sun.dec, 15 * sun.ra, sun.dist), time),
        VectorFromSphere(new Spherical(moon.dec, 15 * moon.ra, moon.dist), time)
    );

    const sunRadius = Math.atan2(SUN_RADIUS_METRES, sun.dist * AU_METRES) * DEG;
    const moonRadius = Math.atan2(MOON_RADIUS_METRES, moon.dist * AU_METRES) * DEG;

    const sunHorizon = Horizon(time, observer, sun.ra, sun.dec, 'normal');
    const moonHorizon = Horizon(time, observer, moon.ra, moon.dec, 'normal');

    return { separation, sunRadius, moonRadius, sunHorizon, moonHorizon };
}

/**
 * Fraction of the sun's area covered by the moon — the area of the circular
 * lens where the two discs intersect, over the sun's area.
 */
function areaObscuration(separation: number, sunRadius: number, moonRadius: number): number {
    if (separation >= sunRadius + moonRadius) return 0;
    if (separation <= Math.abs(moonRadius - sunRadius)) {
        // One disc sits entirely inside the other.
        return moonRadius >= sunRadius ? 1 : (moonRadius * moonRadius) / (sunRadius * sunRadius);
    }

    const d = separation;
    const r = sunRadius;
    const R = moonRadius;

    const alpha = Math.acos((d * d + r * r - R * R) / (2 * d * r));
    const beta = Math.acos((d * d + R * R - r * r) / (2 * d * R));
    const lens = r * r * (alpha - Math.sin(2 * alpha) / 2) + R * R * (beta - Math.sin(2 * beta) / 2);

    return lens / (Math.PI * r * r);
}

/** Everything needed to draw one instant of the eclipse from one place. */
export function frameAt(when: Date, coords: Coords): Frame {
    const observer = observerFor(coords);
    const time = new AstroTime(when);
    const { separation, sunRadius, moonRadius, sunHorizon, moonHorizon } = discGeometry(time, observer);

    // Offset in the observer's horizon frame. Azimuth grows clockwise, which is to
    // the right when you are facing the sun, so +dAz maps straight onto +x.
    let dAz = moonHorizon.azimuth - sunHorizon.azimuth;
    if (dAz > 180) dAz -= 360;
    if (dAz < -180) dAz += 360;
    const x = dAz * Math.cos(sunHorizon.altitude / DEG);
    const y = moonHorizon.altitude - sunHorizon.altitude;

    return {
        time: when,
        obscuration: areaObscuration(separation, sunRadius, moonRadius),
        magnitude: Math.max(0, Math.min(1, (sunRadius + moonRadius - separation) / (2 * sunRadius))),
        altitude: sunHorizon.altitude,
        azimuth: sunHorizon.azimuth,
        dx: x / sunRadius,
        dy: y / sunRadius,
        moonRadiusRatio: moonRadius / sunRadius,
        horizonOffset: sunHorizon.altitude / sunRadius
    };
}

function toContact(time: AstroTime, coords: Coords): Contact {
    const observer = observerFor(coords);
    const sun = Equator(Body.Sun, time, observer, true, true);
    const horizon = Horizon(time, observer, sun.ra, sun.dec, 'normal');

    return { time: time.date, altitude: horizon.altitude, azimuth: horizon.azimuth };
}

/**
 * Full local circumstances for one point on the map. Costs a few milliseconds,
 * so it is fine to call on every map click, but not inside a render loop.
 */
export function circumstancesFor(coords: Coords): Circumstances | null {
    const observer = observerFor(coords);

    const eclipse = SearchLocalSolarEclipse(new AstroTime(ECLIPSE_SEARCH_START), observer);
    if (!eclipse.partial_begin || !eclipse.partial_end) return null;

    const first = toContact(eclipse.partial_begin.time, coords);
    const peak = toContact(eclipse.peak.time, coords);
    const last = toContact(eclipse.partial_end.time, coords);

    const sunsetSearch = SearchRiseSet(Body.Sun, observer, -1, new AstroTime(new Date('2026-08-12T12:00:00Z')), 1);
    // Denmark in August always has a sunset; the fallback keeps the type honest.
    const sunset = sunsetSearch ? sunsetSearch.date : last.time;

    // Sample the whole eclipse every 30 s for the shape of the curve.
    const curve: Circumstances['curve'] = [];
    const stepMs = 30_000;
    for (let t = first.time.getTime(); t <= last.time.getTime(); t += stepMs) {
        const frame = frameAt(new Date(t), coords);
        curve.push({ time: frame.time, obscuration: frame.obscuration, altitude: frame.altitude });
    }

    let peakRate = 0;
    for (let i = 1; i < curve.length; i++) {
        const rate = (Math.abs(curve[i].obscuration - curve[i - 1].obscuration) * 100) / (stepMs / 60_000);
        if (rate > peakRate) peakRate = rate;
    }

    return {
        coords,
        // Deliberately our own lens formula and not `eclipse.obscuration`: the two
        // disagree by about a tenth of a percentage point, and the live counter
        // during the eclipse is drawn from `frameAt`. Mixing the two put "83,5 %
        // dækket" directly under a card reading "maksimum 83,4 %".
        maxObscuration: frameAt(peak.time, coords).obscuration,
        maxMagnitude: frameAt(peak.time, coords).magnitude,
        first,
        peak,
        last,
        sunset,
        sunsetDuringEclipse: sunset < last.time,
        visibleUntil: sunset < last.time ? sunset : last.time,
        durationMs: last.time.getTime() - first.time.getTime(),
        curve,
        peakRatePerMinute: peakRate
    };
}

/**
 * Peak obscuration only — no contact search, no 210-point curve. Cheap enough to
 * run over a grid so the map can show how coverage climbs towards the west.
 */
export function peakObscurationAt(coords: Coords): number | null {
    try {
        const eclipse = SearchLocalSolarEclipse(new AstroTime(ECLIPSE_SEARCH_START), observerFor(coords));

        return eclipse.obscuration ?? null;
    } catch {
        return null;
    }
}

/** Peak obscuration sampled over a lat/lon grid, for map shading. */
export function obscurationGrid(
    bounds: { south: number; north: number; west: number; east: number },
    steps = 9
): Array<{ lat: number; lon: number; obscuration: number }> {
    const points: Array<{ lat: number; lon: number; obscuration: number }> = [];
    for (let i = 0; i <= steps; i++) {
        for (let j = 0; j <= steps; j++) {
            const lat = bounds.south + ((bounds.north - bounds.south) * i) / steps;
            const lon = bounds.west + ((bounds.east - bounds.west) * j) / steps;
            const obscuration = peakObscurationAt({ lat, lon });
            if (obscuration !== null) points.push({ lat, lon, obscuration });
        }
    }

    return points;
}

/* ------------------------------------------------------------------ */
/* Formatting helpers — every displayed time is Danish local time, not */
/* whatever the visitor's device happens to be set to.                 */
/* ------------------------------------------------------------------ */

const timeFormat = new Intl.DateTimeFormat('da-DK', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
});

const timeWithSecondsFormat = new Intl.DateTimeFormat('da-DK', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
});

/** "20.03" — Danish clock time in Copenhagen, regardless of device timezone. */
export function formatTime(date: Date): string {
    return timeFormat.format(date);
}

/** "20.03.29" — for the one number people will compare against their watch. */
export function formatTimeWithSeconds(date: Date): string {
    return timeWithSecondsFormat.format(date);
}

/** "1 t 44 min" */
export function formatDuration(ms: number): string {
    const totalMinutes = Math.round(ms / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes} min`;

    return `${hours} t ${minutes} min`;
}

const COMPASS_POINTS = [
    'N',
    'NNØ',
    'NØ',
    'ØNØ',
    'Ø',
    'ØSØ',
    'SØ',
    'SSØ',
    'S',
    'SSV',
    'SV',
    'VSV',
    'V',
    'VNV',
    'NV',
    'NNV'
];

/** Danish 16-point compass name for a bearing, e.g. 288° → "VNV". */
export function compassPoint(azimuth: number): string {
    const index = Math.round((((azimuth % 360) + 360) % 360) / 22.5) % 16;

    return COMPASS_POINTS[index];
}

const COMPASS_NAMES: Record<string, string> = {
    N: 'nord',
    NNØ: 'nord-nordøst',
    NØ: 'nordøst',
    ØNØ: 'øst-nordøst',
    Ø: 'øst',
    ØSØ: 'øst-sydøst',
    SØ: 'sydøst',
    SSØ: 'syd-sydøst',
    S: 'syd',
    SSV: 'syd-sydvest',
    SV: 'sydvest',
    VSV: 'vest-sydvest',
    V: 'vest',
    VNV: 'vest-nordvest',
    NV: 'nordvest',
    NNV: 'nord-nordvest'
};

/** "vest-nordvest" — spelled out, for body copy. */
export function compassName(azimuth: number): string {
    return COMPASS_NAMES[compassPoint(azimuth)] ?? compassPoint(azimuth);
}

/**
 * How high the sun is, in units people can act on. At 5.6° a three-storey
 * building 60 m away is enough to hide the whole thing.
 */
export function altitudeAdvice(altitude: number): string {
    if (altitude < 0) return 'under horisonten — solen er gået ned';
    if (altitude < 3) return 'meget lavt — du skal stå helt frit mod vest';
    if (altitude < 8) return 'lavt — huse og træer mod vest kan spærre for udsigten';
    if (altitude < 15) return 'lavt, men fri udsigt mod vest rækker';

    return 'højt nok til at det meste kan ses';
}

/**
 * Destination point a given distance and bearing from an origin, on a sphere.
 * Used to draw the sightline from the user's address towards the sun.
 */
export function destinationPoint({ lat, lon }: Coords, bearingDeg: number, distanceMetres: number): Coords {
    const R = 6_371_000;
    const angular = distanceMetres / R;
    const bearing = bearingDeg / DEG;
    const lat1 = lat / DEG;
    const lon1 = lon / DEG;

    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing));
    const lon2 =
        lon1 +
        Math.atan2(
            Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
            Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2)
        );

    return { lat: lat2 * DEG, lon: lon2 * DEG };
}

/** Roughly inside Denmark — used to keep the map and messaging honest. */
export function isInDenmark({ lat, lon }: Coords): boolean {
    return lat > 54.4 && lat < 57.9 && lon > 7.8 && lon < 15.3;
}
