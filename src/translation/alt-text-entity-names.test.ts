import { describe, expect, it, vi } from 'vitest';
import { altTextEntityName, verifyAltTextEntityNames } from './alt-text-entity-names';
import { collectTranslatableLeaves } from './field-map';
import { validateTranslatedBatch } from './validate';
import { loadPopulatedEntry } from './writer';

const uid = 'api::homepage.homepage';
const models: Record<string, any> = {
  [uid]: require('../api/homepage/content-types/homepage/schema.json'),
  'home.hero-section': require('../components/home/hero-section.json'),
  'homepage.slider-slide': require('../components/homepage/slider-slide.json'),
};
const arabic = /\p{Script=Arabic}/u;
const banner = (altText: string) => ({ altText, link: '/x/', desktopImage: { id: 1 } });

/** Mimics Strapi's `$or: [{ name: { $eqi } }]` filter over the given names. */
function harness(entities: Record<string, string[]>, homepage?: any) {
  const queries: string[] = [];
  const strapi = {
    getModel: (model: string) => models[model] ?? { attributes: {} },
    documents: () => ({ findOne: vi.fn().mockResolvedValue(homepage) }),
    db: {
      query: (model: string) => ({
        findMany: vi.fn(async ({ where }: any) => {
          queries.push(model);
          const wanted = new Set(where.$or.map((clause: any) => clause.name.$eqi.toLowerCase()));
          return (entities[model] ?? [])
            .filter((name) => wanted.has(name.toLowerCase()))
            .map((name) => ({ documentId: `${model}:${name}`, name }));
        }),
      }),
    },
  } as any;
  return { strapi, queries };
}

const altLeaves = (strapi: any, entry: any) =>
  collectTranslatableLeaves(strapi, uid, entry).filter((leaf) => leaf.path.endsWith('.altText'));

describe('alt text entity-name verification', () => {
  it('lets the production homepage banners keep store and brand names (UAE incident)', async () => {
    const homepage = { hero: { banners: [
      banner('Riyadh Air'), banner('Dyson'), banner('TEMU'), banner('Christmas & New Year'),
    ] } };
    const { strapi } = harness({
      'api::store.store': ['Riyadh Air', 'Temu'],
      'api::brand.brand': ['Dyson'],
    }, homepage);
    const loaded = await loadPopulatedEntry(strapi, uid, 'home', 'en');
    const leaves = altLeaves(strapi, loaded);
    expect(leaves.map((leaf) => leaf.linkedEntityName))
      .toEqual(['Riyadh Air', 'Dyson', 'TEMU', undefined]);
    const verdicts = validateTranslatedBatch(leaves,
      Object.fromEntries(leaves.map((leaf) => [leaf.path, leaf.value])), arabic);
    // Only the promotional alt text still has to be translated.
    expect(verdicts).toEqual([{ path: 'hero.banners.3.altText',
      problems: ['untranslated-source', 'target-language-missing'] }]);
  });

  it('still accepts a translated or transliterated name', async () => {
    const entry = { hero: { banners: [banner('Dyson')] } };
    const { strapi } = harness({ 'api::brand.brand': ['Dyson'] });
    await verifyAltTextEntityNames(strapi, [entry], 'en');
    const leaves = altLeaves(strapi, entry);
    expect(validateTranslatedBatch(leaves, { [leaves[0].path]: 'دايسون' }, arabic)).toEqual([]);
  });

  it.each(['Dyson sale banner', 'Arabian Advetures', 'Sale'])(
    'keeps rejecting an untranslated alt text that is not exactly a known name: %s', async (altText) => {
      const entry = { hero: { banners: [banner(altText)] } };
      const { strapi } = harness({ 'api::store.store': ['Dyson', 'Arabian Adventures'] });
      await verifyAltTextEntityNames(strapi, [entry], 'en');
      const leaves = altLeaves(strapi, entry);
      expect(leaves[0].linkedEntityName).toBeUndefined();
      expect(validateTranslatedBatch(leaves, { [leaves[0].path]: altText }, arabic))
        .toEqual([expect.objectContaining({ problems: ['untranslated-source', 'target-language-missing'] })]);
    },
  );

  it('rejects an output that changes the name, and stale evidence after an edit', async () => {
    const slide = banner('Dyson');
    const { strapi } = harness({ 'api::brand.brand': ['Dyson'] });
    await verifyAltTextEntityNames(strapi, [{ hero: { banners: [slide] } }], 'en');
    expect(altTextEntityName(slide)).toBe('Dyson');
    const leaves = altLeaves(strapi, { hero: { banners: [slide] } });
    expect(validateTranslatedBatch(leaves, { [leaves[0].path]: 'Dyson Store' }, arabic)).toHaveLength(1);
    slide.altText = 'Dyson deals';
    expect(altTextEntityName(slide)).toBeUndefined();
  });

  it('only verifies English sources, queries stores and brands once, and leaves content untouched', async () => {
    const entry = { hero: { banners: [banner('Dyson'), banner('Dyson'), banner('  ')] } };
    const before = JSON.stringify(entry);
    const { strapi, queries } = harness({ 'api::brand.brand': ['Dyson'] });
    await verifyAltTextEntityNames(strapi, [entry], 'ar');
    expect(queries).toEqual([]);
    await verifyAltTextEntityNames(strapi, [entry], 'en');
    expect(queries).toEqual(['api::store.store', 'api::brand.brand']);
    expect(JSON.stringify(entry)).toBe(before);
  });

  it('does not exempt the same name on a field that is not alt text', () => {
    const leaf = { path: 'hero.heading', kind: 'plain' as const, value: 'Dyson', linkedEntityName: 'Dyson' };
    expect(validateTranslatedBatch([leaf], { [leaf.path]: 'Dyson' }, arabic)).toHaveLength(1);
  });
});
