import type { Core } from '@strapi/strapi';
import { CHRISTMAS_PAGE_UID } from '../../../constants/christmas-page';
import { DEFAULT_CONTENT_LOCALE } from '../../../constants/content-locales';
import { attachFestiveOffers } from '../../../utils/festive-offer-response';
import { arrayizeOfferText } from '../../../utils/offer-text';
import { hasSafeAffiliateLink, isLiveOffer, sanitizeOutput } from '../../../utils/offer-visibility';
import { applyCategoryCouponOrders, curatedCategoryRows, loadCategoryCouponOrders } from '../../black-friday-page/services/black-friday-content';
import { attachStablePublicOfferIdsForRequest, requestedOfferTargetLocale } from '../../coupon/services/public-offer-ids';
import { resolveFestivalCategories } from '../../festival-page/services/festival-categories';
import { CHRISTMAS_POPULATE, limitFeaturedCoupons } from '../services/christmas-content';
import { resolveNewestDeals } from '../services/christmas-deals';

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async christmasFull(ctx) {
    const locale = requestedOfferTargetLocale(ctx) ?? DEFAULT_CONTENT_LOCALE;
    const page = await strapi.documents(CHRISTMAS_PAGE_UID as any).findFirst({ locale, populate: CHRISTMAS_POPULATE as any });
    if (!page) return ctx.notFound('Christmas page not found');
    const data = await sanitizeOutput(strapi, ctx, CHRISTMAS_PAGE_UID, page);
    const now = new Date();
    const products = data.productSection;
    // An explicit selection containing only expired Deals must not become automatic.
    const hasPickedDeals = (products?.items ?? []).length > 0;
    if (Array.isArray(products?.items)) products.items = products.items.filter((item: any) => isLiveOffer(item.deal, now) && hasSafeAffiliateLink(item.deal?.affiliateLink));
    if (data.enabled === true) {
      for (const section of [data.featured, data.exploreCategories]) {
        const curated = curatedCategoryRows(section);
        await resolveFestivalCategories(strapi, ctx, section, locale, now);
        applyCategoryCouponOrders(section, curated, await loadCategoryCouponOrders(strapi, section, curated, locale));
      }
      limitFeaturedCoupons(data.featured);
      if (products && !hasPickedDeals) await resolveNewestDeals(strapi, ctx, products, locale, now);
    }
    arrayizeOfferText(data);
    await attachFestiveOffers(strapi, data);
    await attachStablePublicOfferIdsForRequest(strapi, ctx, data);
    return ctx.send({ data });
  },
});
