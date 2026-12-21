import { describe, expect, it } from 'vitest';
import { christmasTemplateEnabled, limitFeaturedCoupons } from './christmas-content';
import { christmasPageProblems } from './christmas-validation';

const offers = (count: number) => Array.from({ length: count }, (_, index) => ({ documentId: `offer-${index}` }));

describe('Christmas template content', () => {
  it('is active only with the literal enabled flag', () => {
    expect(christmasTemplateEnabled(null)).toBe(false);
    expect(christmasTemplateEnabled({ enabled: null })).toBe(false);
    expect(christmasTemplateEnabled({ enabled: true })).toBe(true);
  });
  it('returns the number of Coupons each tab is set to show', () => {
    const section: any = { offersPerTab: 4, categories: [{ coupons: offers(10) }, { coupons: offers(2) }] };
    limitFeaturedCoupons(section);
    expect(section.categories.map((row: any) => row.coupons.length)).toEqual([4, 2]);
    const unset: any = { offersPerTab: null, categories: [{ coupons: offers(10) }] };
    limitFeaturedCoupons(unset);
    expect(unset.categories[0].coupons).toHaveLength(8);
  });
});

describe('Christmas validation', () => {
  it('addresses each out-of-range number', () => {
    expect(christmasPageProblems({ featured: { offersPerTab: 40 }, productSection: { dealLimit: 2.5 }, exploreCategories: { offersPerLoad: 0 } }).map((p) => p.path.join('.')))
      .toEqual(['featured.offersPerTab', 'productSection.dealLimit', 'exploreCategories.offersPerLoad']);
  });
  it('allows optional empty sections', () => expect(christmasPageProblems({ enabled: true, featured: null })).toEqual([]));
});
