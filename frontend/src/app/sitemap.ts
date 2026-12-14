import type { MetadataRoute } from 'next';

const SITE = 'https://exithreat.iyugam.com';

// The public pages only (see robots.ts).
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE}/auth/register`, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE}/terms`, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
