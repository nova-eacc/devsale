import type { MetadataRoute } from 'next';
import { api } from '@/lib/api/client';
import { PAGE_SIZE } from '@/lib/api/types';
import { SITE_URL, listingPath } from '@/lib/routes';

/** Rebuilt at most once an hour. */
export const revalidate = 3600;

/** The API serves listings 12 at a time; this caps the sitemap at a few thousand open listings. */
const MAX_PAGES = 400;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, lastModified: now, changeFrequency: 'hourly', priority: 1 },
    { url: `${SITE_URL}/sold`, lastModified: now, changeFrequency: 'hourly', priority: 0.6 },
    { url: `${SITE_URL}/sell`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/devsale`, changeFrequency: 'daily', priority: 0.5 },
  ];
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await api.listings({ sort: 'new:asc', page });
      for (const l of r.items.filter((x) => !x.demo)) pages.push({ url: `${SITE_URL}${listingPath(l.kind, l.asset)}`, lastModified: new Date(l.createdAt * 1000), changeFrequency: 'hourly', priority: 0.8 });
      if (page * PAGE_SIZE >= r.total || !r.items.length) break;
    }
  } catch {
    // The API is down: serve the fixed pages now and the listings next hour.
  }
  return pages;
}
