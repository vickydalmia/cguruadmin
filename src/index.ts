import { WEBSITE_REFRESH_ACTION_ATTRIBUTES } from './api/website-refresh/controllers/website-refresh';
import { ADS_GENERATOR_ACTION_ATTRIBUTES } from './constants/ads-generator';
import { seedSubscriptionPage } from './api/subscription-page/services/seed-subscription-page';
import { GLOBAL_SETTINGS_LABELS } from './constants/global-settings';
import { installMigrationLockTimeout } from './register/migration-lock-timeout';
import { readWriteSerializationTimeout } from './utils/write-serialization';
import { startTranslationConfigurationWatcher, stopTranslationConfigurationWatcher } from './translation/configuration-watcher';
import { initializeBackgroundContext } from './background/execution-context';
import type { Core } from '@strapi/strapi';
import { BLACK_FRIDAY_PAGE_UID, BLACK_FRIDAY_SECTION_LABELS } from './constants/black-friday-page';
import { CHRISTMAS_PAGE_UID, CHRISTMAS_SECTION_LABELS } from './constants/christmas-page';
import { FESTIVAL_PAGE_UID, FESTIVAL_SECTION_LABELS } from './constants/festival-page';
import { DOTD_SECTION_LABELS, DOTD_UID } from './constants/deal-of-the-day-sections';
import {
  INDEPENDENCE_DAY_SALE_SECTION_LABELS,
  INDEPENDENCE_DAY_SALE_UID,
} from './constants/independence-day-sale-sections';
import {
  TELEGRAM_CONFIG_UID,
  TELEGRAM_PAGE_SECTION_LABELS,
  TELEGRAM_PAGE_UID,
  TELEGRAM_SETTINGS_LABELS,
} from './constants/telegram';
import {
  HOMEPAGE_SECTION_LABELS,
  HOMEPAGE_UID,
} from './constants/homepage-sections';
import { hasTrustedIpsConfigured } from './middlewares/rate-limit';
import { initializeSearchRuntime } from './api/search/services/search-runtime';
import { startIsrOutbox, stopIsrOutbox } from './isr-outbox/runtime';
import { installDocumentWriteMiddleware } from './register/document-write-middleware';
// Lives in src/register/, NOT src/middlewares/: Strapi auto-loads every file
// in src/middlewares as a global HTTP middleware via its default export, and
// this module has none — it would register 'global::record-lock-document' as
// an undefined factory that throws the moment anything references it.
import { installRecordLockDocumentMiddleware } from './register/record-lock-document';
import { installContentLocaleReadMiddleware } from './register/content-locale-read-middleware';
import { getCuratedOfferRelations } from './utils/curated-offer-relations';
import { registerCuratedOfferRelationQueryFilter } from './utils/curated-offer-live-filter';
import { primeOfferContentLocalization } from './utils/offer-content-localization';
import { configuredPublicSiteUrl } from './utils/public-site-url';
import { ENTITY_COUPON_LAYOUT_ACTION_ATTRIBUTES } from './api/entity-coupon-layout/services/entity-coupon-layout';
import { CHECKOUT_MERCHANT_CUSTOM_FIELD_NAME } from './constants/checkout-merchant';
import { OFFER_COUNTRIES_CUSTOM_FIELD_NAME } from './constants/offer-countries';
import {
  hideFieldsFromComponentManager,
  hideRelationsFromContentManager,
} from './bootstrap/content-manager-visibility';
import {
  ensureComponentEntryTitles,
  ensureSingleTypeEntryTitles,
} from './bootstrap/content-manager-entry-titles';
import { ensureSectionLabels } from './bootstrap/content-manager-section-labels';
import {
  ensureFullWidthEditFields,
  ensureNavigationIconPlacement,
  ensureSaleStripControlPlacement,
} from './bootstrap/content-manager-edit-widths';
import {
  ensureOfferListStatusColumn,
  ensureSortableListColumns,
} from './bootstrap/content-manager-list-columns';
import {
  ensureComponentFieldDescriptions,
  ensureFieldDescriptions,
} from './bootstrap/field-hints';
import {
  ensureAdminRelationSearchFields,
  ensureRelationTargetFieldReadability,
} from './bootstrap/relation-search';
import {
  ensurePublicReadPermissions,
  restrictSingleTypesToSuperAdmin,
  seedEditorCouponLayoutPermission,
} from './bootstrap/permissions';
import {
  ensureCultureGalleryMediaFolder,
  ensureTelegramMediaFolder,
  ensureUploadSettings,
} from './bootstrap/upload';
import { runDatabaseReconciliations } from './bootstrap/db-reconciliation';
import { ensureTelegramPageSeed } from './bootstrap/telegram-page-seed';
import {
  registerAdsGeneratorRoutes,
  registerAdminRuntimeConfigRoutes,
  registerCsvExportRoutes,
  registerCountrySetupRoutes,
  registerDatabaseBackupRoutes,
  registerEntityCouponLayoutRoutes,
  registerEntityDealPageRoutes,
  registerOfferCountryRoutes,
  registerRecordLockRoutes,
  registerTranslationRoutes,
  registerTelegramProcessingRoutes,
  registerUiDictionaryRoutes,
  registerWebsiteRefreshRoutes,
} from './register/admin-routes';
import { TRANSLATION_ACTION_ATTRIBUTES } from './api/translation/controllers/translation';
import { UI_DICTIONARY_ACTION_ATTRIBUTES } from './api/ui-dictionary/controllers/ui-dictionary-admin';
import {
  bootstrapContentLocales,
  stopContentLocaleBootstrapRetry,
} from './translation/locales/bootstrap';
import {
  startTranslationOutbox,
  stopTranslationOutbox,
} from './translation/outbox/runtime';
import {
  startTranslationBackfillRunner,
  stopTranslationBackfillRecovery,
} from './translation/backfill-run';
import {
  startDatabaseBackupRunner,
  stopDatabaseBackupRunner,
} from './database-backup/runner';

export default {
  async register({ strapi }: { strapi: Core.Strapi }) {
    readWriteSerializationTimeout();
    installMigrationLockTimeout(strapi);
    // The Checkout Merchant custom field, which is what lets ONE dropdown
    // offer Stores and Brands together in the main edit form (a relation can
    // only target one content type — src/constants/checkout-merchant.ts has
    // the full reasoning).
    //
    // Registering HERE is mandatory, not stylistic: Strapi.register() runs the
    // user register lifecycle and only THEN calls convertCustomFieldType(),
    // which swaps `"type": "customField"` in the offer schemas for this
    // field's underlying `string`. Register any later and both schemas fail to
    // load with "Could not find Custom Field: global::checkout-merchant".
    //
    // No `plugin` key, so the registry derives the `global::` uid the two
    // schema.json files name. The admin half registers the matching Input in
    // src/admin/app.tsx.
    strapi.customFields.register({
      name: CHECKOUT_MERCHANT_CUSTOM_FIELD_NAME,
      type: 'string',
      inputSize: { default: 6, isResizable: true },
    });

    // Offer Countries: the optional "valid in these countries" tag list on
    // Coupon and Product Deal, stored as a csv of registry codes in one
    // string column (src/constants/offer-countries.ts). A custom field for
    // the same reason as checkoutMerchant: the option list is dynamic (the
    // Country Setup subset), which a schema enumeration cannot express, and
    // a custom field is the only supported seam in the main edit form. Same
    // register-before-convertCustomFieldType rule as above.
    strapi.customFields.register({
      name: OFFER_COUNTRIES_CUSTOM_FIELD_NAME,
      type: 'string',
      inputSize: { default: 6, isResizable: true },
    });

    // NOTE: no custom /_health route — Strapi core already serves /_health
    // (all methods, 204, no auth) and registers it BEFORE this lifecycle,
    // so a route here would be dead code. The docker healthcheck and
    // deploy.sh curl both hit the built-in.

    registerEntityDealPageRoutes(strapi);

    // Register the coupon-layout RBAC action HERE, not in `bootstrap`.
    //
    // The admin plugin's own bootstrap runs before the user bootstrap
    // (Strapi.js: runPluginsLifecycles(BOOTSTRAP) then runUserLifecycles) and
    // calls cleanPermissionsInDatabase(), which deletes every permission row
    // whose action is not yet in the action provider. Registering in the user
    // bootstrap therefore let the cleanup delete the granted row first and
    // register the action immediately afterwards — so every grant survived
    // exactly until the next restart, including ones made by hand in
    // Settings → Roles.
    //
    // The user `register` lifecycle runs before all of that, and the provider
    // only refuses registration once `strapi.isLoaded` is set (after
    // bootstrap), so this is both early enough and allowed.
    await strapi.service('admin::permission').actionProvider.registerMany([
      ENTITY_COUPON_LAYOUT_ACTION_ATTRIBUTES,
      // Same register-not-bootstrap rule as above, or its grants are wiped
      // on every restart by cleanPermissionsInDatabase().
      TRANSLATION_ACTION_ATTRIBUTES,
      UI_DICTIONARY_ACTION_ATTRIBUTES,
      WEBSITE_REFRESH_ACTION_ATTRIBUTES,
      ADS_GENERATOR_ACTION_ATTRIBUTES,
    ]);

    registerEntityCouponLayoutRoutes(strapi);
    registerRecordLockRoutes(strapi);
    registerCsvExportRoutes(strapi);
    registerCountrySetupRoutes(strapi);
    registerOfferCountryRoutes(strapi);
    registerAdminRuntimeConfigRoutes(strapi);
    registerTranslationRoutes(strapi);
    registerUiDictionaryRoutes(strapi);
    registerWebsiteRefreshRoutes(strapi);
    registerDatabaseBackupRoutes(strapi);
    registerTelegramProcessingRoutes(strapi);
    registerAdsGeneratorRoutes(strapi);

    // Document-service middlewares. Registration order = execution order:
    // the record-lock guard must run before the document-write pipeline
    // (validation + integrity side-effects + ISR outbox), matching the order
    // the two blocks had inline here. The content-locale read injector is
    // read-only and order-independent of the two write guards.
    installContentLocaleReadMiddleware(strapi);
    installRecordLockDocumentMiddleware(strapi);
    installDocumentWriteMiddleware(strapi);
  },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    initializeBackgroundContext();
    await seedEditorCouponLayoutPermission(strapi);
    // Offer response walkers are synchronous; load the site localization they
    // read before the first public request is served.
    await primeOfferContentLocalization(strapi);

    // The renderer fetches every page of a Deal catalogue to regenerate one
    // entity Deal page, so a single render can spend a large share of the
    // public 60/min per-IP budget. RATE_LIMIT_TRUSTED_IPS is what exempts the
    // Astro origin from the limiter; without it those bursts surface as
    // intermittent 429s that the renderer turns into 5xx pages, which is very
    // hard to read back from a stack trace. Say so at boot instead.
    if (!hasTrustedIpsConfigured()) {
      strapi.log.warn(
        '[rate-limit] RATE_LIMIT_TRUSTED_IPS is empty — ISR renders share the '
        + 'public per-IP budget and signed ISR cache-bypass requests will be '
        + "rejected. Set it to the Astro origin's private IP.",
      );
    }

    // The admin browser learns this deployment identity at runtime rather
    // than from its compiled bundle. Missing/invalid configuration remains
    // fail-closed (public-link actions are disabled and absolute rich-text
    // links are treated as external), but production must make the problem
    // visible immediately instead of waiting for an editor to click a row.
    if (process.env.NODE_ENV === 'production' && !configuredPublicSiteUrl()) {
      strapi.log.error(
        '[public-site] PUBLIC_SITE_URL is missing or invalid — Coupon/Deal public-link ' +
          'actions are disabled and absolute rich-text links will be saved as external.',
      );
    }

    // Content Manager's relation picker queries the immediate component UID,
    // not the Homepage / Deal of the Day single type. A request-scoped Query
    // Engine lifecycle filter keeps only live Coupons/Deals in those pickers
    // while leaving the normal offer collection views fully manageable.
    registerCuratedOfferRelationQueryFilter(strapi);

    // The curated set is derived from the schemas at boot; this log is the
    // audit trail for which pickers are live-filtered.
    const curatedRelations = getCuratedOfferRelations(strapi);
    if (curatedRelations.length === 0) {
      strapi.log.error(
        '[curated-offers] schema derivation returned zero relations — '
        + 'live-offer filtering and cleanup are inactive',
      );
    } else {
      strapi.log.info(
        `[curated-offers] live-filtered relations (${curatedRelations.length}): `
        + curatedRelations
          .map((r) => `${r.sourceUid}.${r.field} → ${r.targetUid}`)
          .join('; '),
      );
    }

    await runDatabaseReconciliations(strapi);
    await seedSubscriptionPage(strapi).catch((error) => {
      // A pre-existing URL reservation must not prevent a production upgrade
      // from starting. The editor can create/configure the page explicitly.
      strapi.log.warn(`[subscription-page] initial content was not installed: ${error?.message ?? error}`);
    });
    // Figma content for the Join Telegram page: written once (marker), only
    // into a missing or content-less row; never over an editor's changes.
    await ensureTelegramPageSeed(strapi);

    // Fix the search implementation for this process before serving traffic:
    // the database dialect alone selects Postgres full-set SQL or the
    // non-Postgres full-set query-engine path. pg_trgm/index checks are
    // diagnostics only and never change result semantics or runtime mode.
    await initializeSearchRuntime(strapi);
    await hideRelationsFromContentManager(strapi);
    await hideFieldsFromComponentManager(strapi);
    await ensurePublicReadPermissions(strapi);
    await restrictSingleTypesToSuperAdmin(strapi);
    await ensureUploadSettings(strapi);
    await ensureCultureGalleryMediaFolder(strapi);
    await ensureTelegramMediaFolder(strapi);
    await ensureComponentEntryTitles(strapi);
    await ensureAdminRelationSearchFields(strapi);
    await ensureRelationTargetFieldReadability(strapi);
    await ensureNavigationIconPlacement(strapi);
    await ensureSaleStripControlPlacement(strapi);
    await ensureComponentFieldDescriptions(strapi);
    await ensureFieldDescriptions(strapi);
    await ensureSingleTypeEntryTitles(strapi);
    await ensureOfferListStatusColumn(strapi);
    await ensureSortableListColumns(strapi);
    await ensureFullWidthEditFields(strapi);
    await ensureSectionLabels(strapi, HOMEPAGE_UID, HOMEPAGE_SECTION_LABELS);
    await ensureSectionLabels(strapi, 'api::global.global', GLOBAL_SETTINGS_LABELS);
    await ensureSectionLabels(strapi, DOTD_UID, DOTD_SECTION_LABELS);
    await ensureSectionLabels(strapi, FESTIVAL_PAGE_UID, FESTIVAL_SECTION_LABELS);
    await ensureSectionLabels(strapi, BLACK_FRIDAY_PAGE_UID, BLACK_FRIDAY_SECTION_LABELS);
    await ensureSectionLabels(strapi, CHRISTMAS_PAGE_UID, CHRISTMAS_SECTION_LABELS);
    await ensureSectionLabels(
      strapi,
      INDEPENDENCE_DAY_SALE_UID,
      INDEPENDENCE_DAY_SALE_SECTION_LABELS,
    );
    await ensureSectionLabels(strapi, TELEGRAM_CONFIG_UID, TELEGRAM_SETTINGS_LABELS);
    await ensureSectionLabels(strapi, TELEGRAM_PAGE_UID, TELEGRAM_PAGE_SECTION_LABELS);

    // S3_UPLOAD_ENABLED defaults OFF in production (config/plugins.ts), so a
    // boot missing the flag silently writes uploads to the container's local
    // disk — tmpfs in the hardened deploy, wiped on every redeploy. Loud
    // error, never a throw: the instance must still boot so the env can be
    // fixed and redeployed.
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.S3_UPLOAD_ENABLED !== 'true'
    ) {
      strapi.log.error(
        '[upload] S3_UPLOAD_ENABLED is not "true" — uploads will go to LOCAL DISK ' +
          '(ephemeral tmpfs, lost on redeploy). Set S3_UPLOAD_ENABLED=true in the production env.'
      );
    }

    // The upload MIME allow list is FILE config (config/plugins.ts →
    // plugin::upload.security), not the plugin store, so nothing in the DB
    // records that it was ever set. Drop the key and @strapi/upload silently
    // goes back to accepting every file type, warning only once per upload
    // request in the request log — far too easy to miss. Check it at boot.
    const uploadAllowedTypes = strapi.config.get(['plugin::upload', 'security', 'allowedTypes']);
    if (!Array.isArray(uploadAllowedTypes)) {
      strapi.log.error(
        '[upload] plugin::upload.security.allowedTypes is missing — the Media Library ' +
          'will accept ANY file type. Restore the `security` block in config/plugins.ts.'
      );
    } else if (uploadAllowedTypes.length === 0) {
      strapi.log.error(
        '[upload] plugin::upload.security.allowedTypes is empty — EVERY upload will be ' +
          'rejected. List the permitted MIME types in config/plugins.ts.'
      );
    }

    // AI translation: create the opted-in content locales, prime the sync
    // locale mirror the ISR path expansion reads, then start the job
    // dispatcher. All BEFORE startIsrOutbox so every event created after
    // boot carries its locale path twins. Fail safe throughout: a broken
    // TRANSLATION_* env logs loudly and stays off, and a database hiccup here
    // is retried in the background (60 s doubling to 10 min) instead of
    // leaving the locale mirror empty for the life of the process.
    await bootstrapContentLocales(strapi, {
      onReady: async () => {
        await startTranslationOutbox(strapi);
        startTranslationBackfillRunner(strapi);
      },
    });

    startTranslationConfigurationWatcher(strapi);
    startIsrOutbox(strapi);
    // Last: only the container with BACKUP_RUNNER_ENABLED=true takes backups;
    // everywhere else this logs "disabled" and returns.
    await startDatabaseBackupRunner(strapi);
  },

  async destroy() {
    stopContentLocaleBootstrapRetry();
    stopTranslationConfigurationWatcher();
    stopTranslationBackfillRecovery();
    await Promise.all([stopIsrOutbox(), stopTranslationOutbox(), stopDatabaseBackupRunner()]);
  },
};
