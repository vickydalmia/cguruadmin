import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../utils/offer-visibility', async (original) => ({ ...(await original<any>()), sanitizeOutput: async (_s: unknown, _c: unknown, _u: string, rows: unknown) => rows }));
import { resolveNewestDeals } from './christmas-deals';

const now = new Date('2026-12-10T00:00:00.000Z');
const deal = (index: number, extra = {}) => ({ documentId: `d${index}`, contentStatus: 'published', affiliateLink: 'https://merchant.example.test/p', dealImage: { url: '/p.webp' }, ...extra });
const setup = (rows: unknown[]) => {
  const findMany = vi.fn(async ({ start, limit }: any) => rows.slice(start, start + limit));
  return { findMany, strapi: { documents: () => ({ findMany }) } as any };
};

describe('resolveNewestDeals', () => {
  it('uses the whole site when no category is chosen and stops at the limit', async () => {
    const { findMany, strapi } = setup(Array.from({ length: 120 }, (_, index) => deal(index)));
    const section: any = { dealLimit: 6 };
    await resolveNewestDeals(strapi, {}, section, 'en', now);
    expect(section.listingDeals.map((row: any) => row.documentId)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4', 'd5']);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].filters).not.toHaveProperty('categories');
  });
  it('limits the search to chosen categories', async () => {
    const { findMany, strapi } = setup([deal(1)]);
    await resolveNewestDeals(strapi, {}, { categories: [{ category: { documentId: 'fashion' } }] }, 'en', now);
    expect(findMany.mock.calls[0][0].filters.categories).toEqual({ documentId: { $in: ['fashion'] } });
  });
  it('reads further to replace Deals that cannot be shown', async () => {
    const hidden = Array.from({ length: 50 }, (_, index) => deal(index, { dealImage: null }));
    const { findMany, strapi } = setup([...hidden, deal(60), deal(61)]);
    const section: any = {};
    await resolveNewestDeals(strapi, {}, section, 'en', now);
    expect(section.listingDeals).toHaveLength(2);
    expect(findMany).toHaveBeenCalledTimes(2);
  });
  it('does nothing for a disabled section', async () => {
    const { findMany, strapi } = setup([deal(1)]);
    await resolveNewestDeals(strapi, {}, { enabled: false }, 'en', now);
    expect(findMany).not.toHaveBeenCalled();
  });
});
