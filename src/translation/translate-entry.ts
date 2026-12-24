// Translate ONE ENTRY's leaves with two independent roles: a first
// target-language writer and a native copy editor. Both outputs are structurally validated;
// a failed stage receives one corrective pass. Nothing is returned to the
// writer unless every leaf passes, so partial English or clipped text can
// never be persisted as a locale version.
import type { Core } from '@strapi/strapi';
import type { TranslationConfig } from './config';
import { TranslationError } from './errors';
import { resolveChunkLeniently, type FieldReview } from './lenient-resolution';
import type { TranslatableLeaf } from './field-map';
import { unicodeScriptPattern, type ContentLocale } from './locales/resolve';
import { editorSystemPrompt, writerSystemPrompt } from './prompts';
import {
  completeWithRetry,
  type CompletionAttemptHooks,
} from './provider';
import type { TranslationProvider } from './provider/types';
import {
  maskProtectedValues,
  validateTranslatedBatch,
  type LeafVerdict,
  type ProtectedValueMask,
} from './validate';

export type EntryTranslation = {
  /** path → final target-locale text, one entry per input leaf. */
  translations: Map<string, string>;
  /** True when any field was published leniently and should be checked in Strapi. */
  needsReview: boolean;
  /** One editor-facing line per field that is not a clean translation. */
  reviewNotes: string[];
  /** Fields to re-translate on the next run instead of reusing from memory. */
  reviewPaths: string[];
  inputTokens: number;
  outputTokens: number;
  model: string;
};

export type TranslationContentContext = {
  uid?: string;
  contentType?: string;
  sourceLocale?: string;
  targetLocale?: string;
  /** Free-form guidance about THIS batch (e.g. "short UI labels"), shown under the context. */
  brief?: string;
};

export type TranslationAttemptStage =
  | 'writer'
  | 'writer-correction'
  | 'editor'
  | 'editor-correction';

export type TranslationAttemptHookFactory = (
  stage: TranslationAttemptStage,
) => CompletionAttemptHooks | undefined;

function contextSection(
  locale: ContentLocale,
  context?: TranslationContentContext,
): string {
  return [
    '## Content context',
    `* Content type: ${context?.contentType ?? context?.uid ?? 'Strapi content'}`,
    `* Source locale: ${context?.sourceLocale ?? 'en'}`,
    `* Target locale: ${context?.targetLocale ?? locale.code}`,
    '* Field identifiers in the JSON describe each text’s role and are not copy.',
    ...(context?.brief?.trim() ? ['', context.brief.trim()] : []),
  ].join('\n');
}

/**
 * Lives in the USER message on purpose: the system prompts are hashed into
 * every stored translation (translationPromptFingerprint), so a wording
 * change there re-translates the whole catalogue at real cost.
 */
function markerSection(): string {
  return [
    '## Markers',
    '* Tokens of the form {{CGPV_X}} stand for immutable source facts: prices,',
    '  numbers, percentages, URLs, e-mail addresses, placeholders and HTML tags.',
    '* Reproduce every marker exactly once, unchanged, where that fact belongs in',
    '  the sentence. Never alter, drop, duplicate, translate or spell one out.',
    '* Do not add any number, amount, currency, URL or e-mail of your own.',
  ].join('\n');
}

/**
 * Campaign names are brand decisions. Kept in the USER message so adding one
 * does not change the prompt fingerprint and re-translate the catalogue.
 */
function campaignTermsSection(locale: ContentLocale): string {
  if (locale.code !== 'ar') return '';
  return [
    '## Required campaign terms',
    '* Translate "Black Friday" as "الجمعة السوداء" in every field.',
    '* Never use "الجمعة البيضاء" (White Friday) unless the English source says White Friday.',
  ].join('\n');
}

function sourcePayload(leaves: readonly TranslatableLeaf[]): Record<string, string> {
  const payload: Record<string, string> = {};
  for (const leaf of leaves) payload[leaf.path] = leaf.value;
  return payload;
}

function fieldNotesSection(leaves: readonly TranslatableLeaf[]): string {
  const notes = leaves
    .filter((leaf) => leaf.note?.trim())
    .map((leaf) => `* ${leaf.path}: ${leaf.note?.trim()}`);
  return notes.length ? ['## Field notes', notes.join('\n')].join('\n') : '';
}

function budgetsSection(leaves: readonly TranslatableLeaf[]): string {
  const budgets = leaves
    .filter((leaf) => leaf.maxLength)
    .map((leaf) => `* ${leaf.path}: maxChars ${leaf.maxLength}`);
  return budgets.length ? ['## Length budgets', budgets.join('\n')].join('\n') : '';
}

export function providerFacingLengthLimit(
  restoredLimit: number | undefined,
  mask: ProtectedValueMask,
): number | undefined {
  if (!restoredLimit) return restoredLimit;
  return Math.max(0, restoredLimit - mask.restoredLengthDelta);
}

function writerMessage(
  locale: ContentLocale,
  leaves: readonly TranslatableLeaf[],
  context?: TranslationContentContext,
): string {
  return [
    contextSection(locale, context),
    markerSection(),
    campaignTermsSection(locale),
    '## English source JSON',
    JSON.stringify(sourcePayload(leaves), null, 1),
    fieldNotesSection(leaves),
    budgetsSection(leaves),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function editorMessage(
  locale: ContentLocale,
  leaves: readonly TranslatableLeaf[],
  draft: Record<string, unknown>,
  context?: TranslationContentContext,
): string {
  return [
    contextSection(locale, context),
    markerSection(),
    campaignTermsSection(locale),
    '## English source JSON',
    JSON.stringify(sourcePayload(leaves), null, 1),
    `## ${locale.name} draft JSON`,
    JSON.stringify(draft, null, 1),
    fieldNotesSection(leaves),
    budgetsSection(leaves),
    `Return the fully edited final ${locale.name} JSON. Rewrite any draft wording that does not sound native.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function correctiveMessage(
  stage: 'writer' | 'editor',
  locale: ContentLocale,
  leaves: readonly TranslatableLeaf[],
  verdicts: readonly LeafVerdict[],
  context?: TranslationContentContext,
  draft?: Record<string, unknown>,
  masks?: ReadonlyMap<string, ProtectedValueMask>,
): string {
  const notes = verdicts.map(
    ({ path, problems }) => `* ${path}: ${problems.join(', ')}`,
  );
  const exactLimits = verdicts.flatMap(({ path, problems }) => {
    if (!problems.includes('over-budget')) return [];
    const leaf = leaves.find((candidate) => candidate.path === path);
    const limit = leaf?.validationMaxLength ?? leaf?.maxLength;
    const rawLimit = limit
      ? providerFacingLengthLimit(limit, masks?.get(path) ?? maskProtectedValues(''))
      : undefined;
    return limit
      ? [
          `* ${path}: restored schema ceiling ${limit} Unicode characters; ` +
            `the JSON value you return must be at most ${rawLimit} Unicode characters ` +
            `including its protected markers.`,
        ]
      : [];
  });
  return [
    'Your previous answer had problems with these fields:',
    notes.join('\n'),
    'Return the COMPLETE object again with exactly the requested keys.',
    '- Rephrase naturally to fit maxChars; never truncate.',
    ...(exactLimits.length
      ? [
          'For the over-budget SEO fields, use these exact schema ceilings:',
          exactLimits.join('\n'),
          'Compact wording only; never cut rich text, remove HTML, or remove protected markers.',
        ]
      : []),
    '- Reproduce source HTML tags, order, and attributes exactly.',
    '- Preserve every {{CGPV_*}} marker exactly once; each marker is an immutable source fact.',
    '- Preserve numbers, prices, percentages, URLs, emails, and placeholders verbatim.',
    `- Replace unchanged English prose with fluent ${locale.name}.`,
    '',
    stage === 'editor'
      ? editorMessage(locale, leaves, draft ?? {}, context)
      : writerMessage(locale, leaves, context),
  ].join('\n');
}

/** Tolerant JSON extraction: models occasionally fence the object. */
export function parseBatchJson(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const unfenced = trimmed.replace(/^```(?:json)?\s*/iu, '').replace(/```\s*$/u, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new TranslationError('TRANSLATION_MALFORMED_OUTPUT', {
      detail: 'no JSON object in provider output',
    });
  }
  try {
    const parsed = JSON.parse(unfenced.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    throw new TranslationError('TRANSLATION_MALFORMED_OUTPUT', {
      cause: error,
      detail: 'provider output was not parseable JSON',
    });
  }
}

function chunkLeaves(
  leaves: readonly TranslatableLeaf[],
  chunkChars: number,
): TranslatableLeaf[][] {
  const chunks: TranslatableLeaf[][] = [];
  let current: TranslatableLeaf[] = [];
  let currentChars = 0;
  for (const leaf of leaves) {
    const size = leaf.value.length;
    if (current.length && currentChars + size > chunkChars) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(leaf);
    currentChars += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function pickBatchKeys(
  batch: Record<string, unknown>,
  leaves: readonly TranslatableLeaf[],
): Record<string, unknown> {
  return Object.fromEntries(
    leaves
      .filter((leaf) => Object.prototype.hasOwnProperty.call(batch, leaf.path))
      .map((leaf) => [leaf.path, batch[leaf.path]]),
  );
}

function expectedVerdicts(verdicts: readonly LeafVerdict[]): LeafVerdict[] {
  return verdicts.filter(
    (verdict) => !verdict.problems.includes('unexpected-key'),
  );
}

export async function translateEntryLeaves(
  strapi: Core.Strapi,
  provider: TranslationProvider,
  config: TranslationConfig,
  locale: ContentLocale,
  leaves: readonly TranslatableLeaf[],
  context?: TranslationContentContext,
  attemptHooks?: TranslationAttemptHookFactory,
): Promise<EntryTranslation> {
  const writerSystem = writerSystemPrompt(strapi, locale);
  const editorSystem = editorSystemPrompt(strapi, locale);
  const targetScript = unicodeScriptPattern(locale.script);
  const translations = new Map<string, string>();
  const reviews: FieldReview[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let model = config.model;

  const addUsage = (completion: {
    inputTokens: number;
    outputTokens: number;
    model: string;
  }) => {
    inputTokens += completion.inputTokens;
    outputTokens += completion.outputTokens;
    model = completion.model;
  };

  const parseOrEmpty = (text: string): Record<string, unknown> => {
    try {
      return parseBatchJson(text);
    } catch {
      return {};
    }
  };

  const requireClean = (
    stage: 'writer' | 'editor',
    chunk: readonly TranslatableLeaf[],
    batch: Record<string, unknown>,
    masks: ReadonlyMap<string, ProtectedValueMask>,
  ): Record<string, unknown> => {
    const verdicts = validateTranslatedBatch(chunk, batch, targetScript, masks);
    if (verdicts.length) {
      const detail = verdicts
        .map(({ path, problems }) => `${path}: ${problems.join(', ')}`)
        .join('; ');
      // Only failed fields, bounded to fit the existing last_error column
      // budget. Never store a whole provider response or request envelope.
      const excerpt = (value: unknown) => typeof value === 'string'
        ? JSON.stringify([...value].slice(0, 160).join('')) : '[missing/non-string]';
      const samples = verdicts.slice(0, 3).map(({ path }) => {
        const source = chunk.find((leaf) => leaf.path === path)?.value;
        const raw = batch[path];
        const rejected = typeof raw === 'string' ? masks.get(path)?.restore(raw) ?? raw : raw;
        return `${path}: source=${excerpt(source)}, rejected=${excerpt(rejected)}`;
      }).join('; ');
      throw new TranslationError('TRANSLATION_QUALITY_GATE_FAILED', {
        detail: `${stage} output failed validation after correction (${detail.slice(0, 2000)}); ${samples}`,
      });
    }
    return batch;
  };

  for (const chunk of chunkLeaves(leaves, config.chunkChars)) {
    const masks = new Map(
      chunk.map((leaf) => [leaf.path, maskProtectedValues(leaf.value)] as const),
    );
    const modelChunk = chunk.map((leaf) => {
      const mask = masks.get(leaf.path)!;
      return {
        ...leaf,
        value: mask.masked,
        // Keep the real restored-text ceiling available to the focused
        // correction. Dictionary leaves do not normally carry a separate
        // validationMaxLength, so without this they had the marker adjustment
        // applied twice and were told an artificially small limit.
        validationMaxLength: leaf.validationMaxLength ?? leaf.maxLength,
        maxLength: providerFacingLengthLimit(leaf.maxLength, mask),
      };
    });
    // Validated on the RAW model output: the markers are the facts, and the
    // validator restores the source bytes itself for the structure, budget
    // and script checks.
    const validateModelBatch = (batch: Record<string, unknown>) =>
      validateTranslatedBatch(chunk, batch, targetScript, masks);

    const first = await completeWithRetry(provider, config, {
      system: writerSystem,
      user: writerMessage(locale, modelChunk, context),
    }, attemptHooks?.('writer'));
    addUsage(first);
    let writerBatch = pickBatchKeys(parseOrEmpty(first.text), modelChunk);
    let writerVerdicts = validateModelBatch(writerBatch);
    if (writerVerdicts.length) {
      const repairVerdicts = expectedVerdicts(writerVerdicts);
      const repairPaths = new Set(repairVerdicts.map((verdict) => verdict.path));
      const repairLeaves = modelChunk.filter((leaf) => repairPaths.has(leaf.path));
      if (repairLeaves.length > 0) {
        const correction = await completeWithRetry(provider, config, {
          system: writerSystem,
          user: correctiveMessage(
            'writer',
            locale,
            repairLeaves,
            repairVerdicts,
            context,
            undefined,
            masks,
          ),
        }, attemptHooks?.('writer-correction'));
        addUsage(correction);
        Object.assign(
          writerBatch,
          pickBatchKeys(parseOrEmpty(correction.text), repairLeaves),
        );
      }
    }
    // No writer-stage rejection: the editor pass gets the draft either way,
    // and each field is resolved on its own below.

    const edited = await completeWithRetry(provider, config, {
      system: editorSystem,
      user: editorMessage(locale, modelChunk, writerBatch, context),
    }, attemptHooks?.('editor'));
    addUsage(edited);
    let editorBatch = pickBatchKeys(parseOrEmpty(edited.text), modelChunk);
    let editorVerdicts = validateModelBatch(editorBatch);
    if (editorVerdicts.length) {
      const repairVerdicts = expectedVerdicts(editorVerdicts);
      const repairPaths = new Set(repairVerdicts.map((verdict) => verdict.path));
      const repairLeaves = modelChunk.filter((leaf) => repairPaths.has(leaf.path));
      if (repairLeaves.length > 0) {
        const correction = await completeWithRetry(provider, config, {
          system: editorSystem,
          user: correctiveMessage(
            'editor',
            locale,
            repairLeaves,
            repairVerdicts,
            context,
            pickBatchKeys(writerBatch, repairLeaves),
            masks,
          ),
        }, attemptHooks?.('editor-correction'));
        addUsage(correction);
        Object.assign(
          editorBatch,
          pickBatchKeys(parseOrEmpty(correction.text), repairLeaves),
        );
      }
    }
    const resolved = resolveChunkLeniently(chunk, writerBatch, editorBatch, targetScript, masks);
    if (resolved.nothingTranslated) {
      // Not one usable field: a provider or parsing failure, not editor
      // input. Fail the job so it retries instead of publishing all-English.
      requireClean('editor', chunk, editorBatch, masks);
      throw new TranslationError('TRANSLATION_QUALITY_GATE_FAILED', {
        detail: 'editor output contained no usable translation',
      });
    }
    for (const [path, value] of resolved.values) translations.set(path, value);
    reviews.push(...resolved.reviews);
  }

  return {
    translations,
    needsReview: reviews.length > 0,
    reviewNotes: reviews.map((review) => review.note),
    reviewPaths: reviews.map((review) => review.path),
    inputTokens,
    outputTokens,
    model,
  };
}
