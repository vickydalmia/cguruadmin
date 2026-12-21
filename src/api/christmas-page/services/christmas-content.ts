import { FESTIVAL_CATEGORIES_POPULATE } from '../../festival-page/services/festival-categories';
import { brandRef, categoryRef, dealRef, PUBLISHED_OFFER_FILTER, storeRef } from '../../../utils/offer-visibility';

const LINKS = { fields: ['name', 'slug'] } as const;

export const CHRISTMAS_POPULATE = {
  hero: { populate: { ornaments: { populate: { store: storeRef, brand: brandRef } } } },
  topBrands: { populate: { items: { populate: { store: storeRef, brand: brandRef } } } },
  featured: FESTIVAL_CATEGORIES_POPULATE,
  productSection: { populate: { items: { populate: { deal: { ...dealRef, filters: PUBLISHED_OFFER_FILTER } } }, categories: { populate: { category: categoryRef } } } },
  exploreCategories: FESTIVAL_CATEGORIES_POPULATE,
  faq: { populate: { items: true } },
  popularSearches: { populate: { stores: LINKS, brands: LINKS, categories: LINKS, banks: LINKS } },
} as const;

export const CHRISTMAS_OFFERS_PER_TAB = 8;
export const CHRISTMAS_DEAL_LIMIT = 12;

/** Activation is explicit and independent of optional section content. */
export function christmasTemplateEnabled(row: { enabled?: boolean | null } | null): boolean {
  return row?.enabled === true;
}

const positive = (value: unknown, fallback: number) => (Number.isInteger(value) && (value as number) > 0 ? value as number : fallback);

/** The featured tabs ship in the page HTML, so only the Coupons a tab can show are returned. */
export function limitFeaturedCoupons(section: any): void {
  const limit = positive(section?.offersPerTab, CHRISTMAS_OFFERS_PER_TAB);
  for (const row of section?.categories ?? []) {
    if (Array.isArray(row.coupons)) row.coupons = row.coupons.slice(0, limit);
  }
}
