import type { Core } from '@strapi/strapi';
import { dealRef, hasSafeAffiliateLink, isLiveOffer, NEWEST_FIRST, PUBLISHED_OFFER_FILTER, sanitizeOutput } from '../../../utils/offer-visibility';
import { CHRISTMAS_DEAL_LIMIT } from './christmas-content';

const BATCH_SIZE = 50;

/** Newest live Deals up to `dealLimit`: from the chosen categories, or from the whole site when none are chosen. */
export async function resolveNewestDeals(strapi: Core.Strapi, ctx: any, section: any, locale: string, now = new Date()): Promise<void> {
  if (!section || section.enabled === false) return;
  const limit = Number.isInteger(section.dealLimit) && section.dealLimit > 0 ? section.dealLimit : CHRISTMAS_DEAL_LIMIT;
  const categoryIds = [...new Set<string>((section.categories ?? []).map((row: any) => row.category?.documentId).filter(Boolean))];
  const deals = new Map<string, any>();
  for (let start = 0; deals.size < limit; start += BATCH_SIZE) {
    const batch = await strapi.documents('api::deal.deal').findMany({
      locale, ...dealRef,
      filters: {
        ...PUBLISHED_OFFER_FILTER,
        ...(categoryIds.length ? { categories: { documentId: { $in: categoryIds } } } : {}),
        $or: [{ expiresAt: { $null: true } }, { expiresAt: { $gt: now.toISOString() } }],
      },
      sort: [...NEWEST_FIRST, 'documentId:asc'], start, limit: BATCH_SIZE,
    } as any);
    for (const deal of await sanitizeOutput(strapi, ctx, 'api::deal.deal', batch)) {
      if (deals.size >= limit) break;
      if (deal.documentId && deal.dealImage?.url && isLiveOffer(deal, now) && hasSafeAffiliateLink(deal.affiliateLink)) deals.set(deal.documentId, deal);
    }
    if (batch.length < BATCH_SIZE) break;
  }
  section.listingDeals = [...deals.values()];
}
