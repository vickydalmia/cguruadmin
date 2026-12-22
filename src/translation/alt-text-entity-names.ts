import type { Core } from '@strapi/strapi';
import { DEFAULT_CONTENT_LOCALE } from '../constants/content-locales';

// Banner alt text is often exactly a store or brand name ("Dyson", "TEMU").
// The model correctly keeps such a name in Latin script, but the quality gate
// requires target-script output for every leaf, so one bare-name alt text
// failed the whole entry (the UAE homepage stayed on Black Friday content for
// weeks). Only an alt text that equals a real Store or Brand name, checked
// against the database here, may stay in its original spelling.
//
// Runtime-only evidence, never a synthetic relation or a persisted CMS field.
const verifiedNames = new WeakMap<object, { altText: string; name: string }>();

const ENTITY_UIDS = ['api::store.store', 'api::brand.brand'] as const;
const MAX_NAME_LENGTH = 80;
const BATCH_SIZE = 50;
const MAX_DEPTH = 8;

function candidateName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name && [...name].length <= MAX_NAME_LENGTH ? name : undefined;
}

/** The verified name, only while the component still holds the same alt text. */
export function altTextEntityName(component: any): string | undefined {
  const verified = component && typeof component === 'object'
    ? verifiedNames.get(component) : undefined;
  return verified && component.altText === verified.altText ? verified.name : undefined;
}

function collectAltTextComponents(value: unknown, found: any[], depth: number, seen: Set<object>): void {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectAltTextComponents(item, found, depth + 1, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.altText === 'string') {
    verifiedNames.delete(record);
    if (candidateName(record.altText)) found.push(record);
  }
  for (const child of Object.values(record)) {
    if (child && typeof child === 'object') collectAltTextComponents(child, found, depth + 1, seen);
  }
}

/** Batch verification shared by single-entry translation and repair scans. */
export async function verifyAltTextEntityNames(
  strapi: Core.Strapi,
  entries: readonly any[],
  locale: string,
): Promise<void> {
  if (locale !== DEFAULT_CONTENT_LOCALE) return;
  const components: any[] = [];
  const seen = new Set<object>();
  for (const entry of entries) collectAltTextComponents(entry, components, 0, seen);
  if (components.length === 0) return;

  const names = [...new Set(components.map((component) => candidateName(component.altText)!))];
  const known = new Set<string>();
  for (let offset = 0; offset < names.length; offset += BATCH_SIZE) {
    const batch = names.slice(offset, offset + BATCH_SIZE);
    for (const entityUid of ENTITY_UIDS) {
      const entities = await strapi.db.query(entityUid as any).findMany({
        where: {
          locale: DEFAULT_CONTENT_LOCALE,
          $or: batch.map((name) => ({ name: { $eqi: name } })),
        },
        select: ['documentId', 'name'],
      });
      for (const entity of entities ?? []) {
        if (entity?.documentId && typeof entity.name === 'string' && entity.name.trim()) {
          known.add(entity.name.trim().toLocaleLowerCase('en'));
        }
      }
    }
  }
  for (const component of components) {
    const name = candidateName(component.altText);
    if (name && known.has(name.toLocaleLowerCase('en'))) {
      verifiedNames.set(component, { altText: component.altText, name });
    }
  }
}
