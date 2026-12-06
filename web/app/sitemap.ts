import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';
const SITE = 'https://auralis.thetradinghouracademy.live';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['', '/pricing', '/how-to-trade', '/enterprise', '/signup', '/terms', '/privacy', '/risk-disclaimer'].map(p => ({
    url: SITE + p,
    changeFrequency: 'monthly',
    priority: p === '' ? 1 : 0.6
  }));
}
