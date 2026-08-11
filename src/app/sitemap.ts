import type { MetadataRoute } from 'next';

// robots.txt points at /sitemap.xml, so it has to exist. The three ?v= views are
// one page, not three URLs — a crawler that indexes all three would show the
// same content under three entries.
export default function sitemap(): MetadataRoute.Sitemap {
    return [
        {
            url: 'https://eclipse.arvo.works',
            lastModified: new Date('2026-08-11'),
            changeFrequency: 'daily',
            priority: 1
        }
    ];
}
