import { blackFridayTemplateEnabled } from '../../black-friday-page/services/black-friday-content';
import { christmasTemplateEnabled } from '../../christmas-page/services/christmas-content';
import { FESTIVAL_POPULATE, festivalTemplateEnabled } from '../../festival-page/services/festival-content';
import { subscriptionRouteMetadata } from '../../subscription-page/services/subscription-route';
import { telegramRouteMetadata } from '../../telegram-page/services/telegram-route';
import type { Core } from '@strapi/strapi';
import { publicGlobalIntegrations, publicChannelFooter } from '../../global/services/public-integrations';
import { arrayizeOfferText } from '../../../utils/offer-text';
import { attachFestiveOffers } from '../../../utils/festive-offer-response';
import {
  backfillDeals,
  brandRef,
  cap,
  categoryRef,
  DEAL_FIELDS,
  dealRef,
  isLiveOffer,
  PUBLISHED_OFFER_FILTER,
  sanitizeOutput,
  storeRef,
} from '../../../utils/offer-visibility';

// Aggregate endpoints for the static frontend build: one request returns the
// fully-populated homepage (5 levels deep — far beyond what REST populate
// query strings can sanely express) and one returns menu + footer + global.


import {
  COUPON_FIELDS,
  MAX_TOP_BRANDS,
  MAX_TOP_STORES,
  FOOTER_POPULATE,
  GLOBAL_POPULATE,
  HEADER_NOTIFICATION_POPULATE,
  HOMEPAGE_POPULATE,
  MANAGED_SINGLE_ROUTES,
  MENU_POPULATE,
} from './homepage-populate';
import {
  attachOfferCounts,
  capCuratedLists,
  dropDeadOffers,
  fillTopDeals,
  headerNotificationPayload,
  mergePopularBrandsIntoStores,
  routeMetadata,
} from './homepage-transforms';
import { featureByPath } from '../../site-configuration/services/country-registry';
import { filterSiteChrome } from '../../site-configuration/services/site-chrome-filter';
import { filterHomepage } from '../../site-configuration/services/homepage-filter';
import { findEntityTemplateOwners } from '../../site-configuration/services/entity-template-owners';
import {
  attachStablePublicOfferIdsForRequest,
  requestedOfferTargetLocale,
} from '../../coupon/services/public-offer-ids';
import { DEFAULT_CONTENT_LOCALE } from '../../../constants/content-locales';

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async homepageFull(ctx) {
    const locale = requestedOfferTargetLocale(ctx) ?? DEFAULT_CONTENT_LOCALE;
    // Homepage has draftAndPublish disabled — every entry is live; no status filter.
    const [homepage, siteSettings] = await Promise.all([
      strapi.documents('api::homepage.homepage').findFirst({
        locale,
        populate: HOMEPAGE_POPULATE as any,
      }),
      (strapi.service('api::site-configuration.site-configuration') as any).publicSettings(),
    ]);

    if (!homepage) {
      return ctx.notFound('Homepage not found');
    }

    const sanitized = await sanitizeOutput(strapi, ctx, 'api::homepage.homepage', homepage);
    dropDeadOffers(sanitized);
    await fillTopDeals(strapi, ctx, sanitized);
    // Remove catalog-disabled entities before applying combined list caps or
    // running per-entity count queries. Otherwise disabled stores could consume
    // every Popular Stores & Brands slot before the live brands are retained.
    filterHomepage(sanitized, siteSettings.features);
    capCuratedLists(sanitized);
    await attachOfferCounts(strapi, sanitized);
    mergePopularBrandsIntoStores(sanitized);
    // Nested Coupon cards emit offerText as words; Deal benefit labels and
    // computed pricing content are normalized by the same response walker.
    arrayizeOfferText(sanitized);
    // Resolves each offer's Checkout Merchant to its festive offer. Needs a
    // database read, so it cannot ride the synchronous walker above; it walks
    // the same nested section tree.
    await attachFestiveOffers(strapi, sanitized);
    await attachStablePublicOfferIdsForRequest(strapi, ctx, sanitized);

    return ctx.send({ data: sanitized, siteSettings });
  },

  async siteChrome(ctx) {
    const locale = requestedOfferTargetLocale(ctx) ?? DEFAULT_CONTENT_LOCALE;
    const [menu, footer, global, siteSettings, sharedChannels] = await Promise.all([
      strapi.documents('api::menu.menu').findFirst({ locale, populate: MENU_POPULATE as any }),
      strapi.documents('api::footer.footer').findFirst({ locale, populate: FOOTER_POPULATE as any }),
      strapi.documents('api::global.global').findFirst({ locale, populate: GLOBAL_POPULATE as any }),
      (strapi.service('api::site-configuration.site-configuration') as any).publicSettings(),
      locale === DEFAULT_CONTENT_LOCALE ? Promise.resolve(null) : strapi.documents('api::global.global').findFirst({
        locale: DEFAULT_CONTENT_LOCALE, fields: ['telegramUrl', 'whatsappUrl'] as any,
      }),
    ]);

    const [sanitizedMenu, sanitizedFooter, sanitizedGlobal] = await Promise.all([
      menu ? sanitizeOutput(strapi, ctx, 'api::menu.menu', menu) : null,
      footer ? sanitizeOutput(strapi, ctx, 'api::footer.footer', footer) : null,
      global ? sanitizeOutput(strapi, ctx, 'api::global.global', global) : null,
    ]);

    if (sanitizedMenu?.topStores) {
      sanitizedMenu.topStores = cap(sanitizedMenu.topStores, MAX_TOP_STORES);
    }
    if (sanitizedMenu?.topBrands) {
      sanitizedMenu.topBrands = cap(sanitizedMenu.topBrands, MAX_TOP_BRANDS);
    }
    if (sanitizedMenu?.searchTopStores) {
      sanitizedMenu.searchTopStores = cap(sanitizedMenu.searchTopStores, 8);
    }

    const filtered = filterSiteChrome(
      sanitizedMenu,
      sanitizedFooter,
      siteSettings.features,
    );
    await attachStablePublicOfferIdsForRequest(strapi, ctx, filtered);

    const publicGlobal = publicGlobalIntegrations(sanitizedGlobal, sharedChannels ?? global);
    return ctx.send({
      menu: filtered.menu,
      footer: publicChannelFooter(filtered.footer, publicGlobal),
      global: publicGlobal,
      siteSettings,
    });
  },

  async headerNotification(ctx) {
    const locale = requestedOfferTargetLocale(ctx) ?? DEFAULT_CONTENT_LOCALE;
    const menu = await strapi.documents('api::menu.menu').findFirst({
      locale,
      fields: ['documentId'] as any,
      populate: HEADER_NOTIFICATION_POPULATE as any,
    });
    if (!menu) return ctx.send({ data: [] });

    const sanitizedMenu = await sanitizeOutput(
      strapi,
      ctx,
      'api::menu.menu',
      menu,
    );
    await attachStablePublicOfferIdsForRequest(strapi, ctx, sanitizedMenu);
    return ctx.send({ data: headerNotificationPayload(sanitizedMenu) });
  },

  async publicRouteMetadata(ctx) {
    const locale = requestedOfferTargetLocale(ctx) ?? DEFAULT_CONTENT_LOCALE;
    const siteSettings = await (
      strapi.service('api::site-configuration.site-configuration') as any
    ).publicSettings();
    const liveManagedRoutes = MANAGED_SINGLE_ROUTES.filter(([, path]) => {
      if (path === '/') return true;
      const feature = featureByPath(path);
      return feature ? siteSettings.features[feature.key]?.live === true : true;
    });
    const careersLive = siteSettings.features.careers?.live === true;
    const [singleRows, jobs, campaignPages] = await Promise.all([
      Promise.all(
        liveManagedRoutes.map(([uid]) =>
          strapi.documents(uid as any).findFirst({
            locale,
            fields: ['documentId', 'updatedAt'] as any,
            populate: {
              seo: { fields: ['noIndex'] },
            } as any,
          }),
        ),
      ),
      careersLive ? strapi.documents('api::job.job' as any).findMany({
        locale,
        filters: { isActive: true } as any,
        fields: ['documentId', 'slug', 'updatedAt'] as any,
        populate: {
          seo: { fields: ['noIndex'] },
        } as any,
      }) : Promise.resolve([]),
      Promise.all([
        ['festival', 'festivalTemplate', 'api::festival-page.festival-page'],
        ['blackFriday', 'blackFridayTemplate', 'api::black-friday-page.black-friday-page'],
        ['christmas', 'christmasTemplate', 'api::christmas-page.christmas-page'],
        ['dealOfTheDay', 'dealTemplate', 'api::deal-of-the-day-page.deal-of-the-day-page'],
        ['independenceDaySale', 'independenceDayTemplate', 'api::independence-day-sale-page.independence-day-sale-page'],
      ].map(async ([featureKey, pageTemplate, uid]) => {
        if (siteSettings.features[featureKey]?.live !== true) return [];
        const [owners, singleton]: [any[], any] = await Promise.all([
          findEntityTemplateOwners(strapi, pageTemplate as any, locale),
          strapi.documents(uid as any).findFirst({
            locale,
            fields: ['documentId', 'updatedAt', ...(['festival', 'blackFriday', 'christmas'].includes(featureKey) ? ['enabled'] : [])] as any,
            ...(featureKey === 'blackFriday' || featureKey === 'christmas' ? {} : { populate: (featureKey === 'festival' ? FESTIVAL_POPULATE : { seo: { fields: ['noIndex'] } }) as any }),
          }),
        ]);
        if (featureKey === 'festival' ? !festivalTemplateEnabled(singleton) : featureKey === 'blackFriday' ? !blackFridayTemplateEnabled(singleton) : featureKey === 'christmas' ? !christmasTemplateEnabled(singleton) : !singleton) return [];
        // Only the first (authoritative) owner renders the campaign template —
        // any accidental duplicate falls back to its generic entity page, so
        // it must not inherit the singleton's route metadata.
        return owners.slice(0, 1).map((owner) => {
          const timestamps = [owner.updatedAt, singleton?.updatedAt]
            .map((value) => new Date(value ?? 0))
            .filter((value) => Number.isFinite(value.getTime()));
          const updatedAt = timestamps.length > 0
            ? new Date(Math.max(...timestamps.map((value) => value.getTime()))).toISOString()
            : undefined;
          return routeMetadata(`/${owner.slug}/`, {
            ...singleton,
            updatedAt,
          });
        });
      })),
    ]);

    const pages = singleRows.flatMap((row, index) =>
      row ? [routeMetadata(liveManagedRoutes[index]![1], row)] : [],
    );
    const jobRoutes = (Array.isArray(jobs) ? jobs : []).flatMap((job: any) => {
      const slug = typeof job?.slug === 'string' ? job.slug.trim() : '';
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return [];
      return [routeMetadata(`/careers/${slug}/`, job)];
    });

    const subscriptionPages = await subscriptionRouteMetadata(strapi, locale);
    const telegramPages = await telegramRouteMetadata(strapi, locale);
    return ctx.send({ data: [...pages, ...jobRoutes, ...campaignPages.flat(), ...subscriptionPages, ...telegramPages] });
  },
});
