// LENIENT PER-FIELD RESOLUTION for one translated chunk.
//
// Editors can write anything in English, so one awkward field must never
// freeze a whole entry. Before this, a single bare-name banner alt text
// ("Dyson") failed the quality gate on every attempt and kept the UAE Arabic
// homepage on Black Friday content for nearly four weeks.
//
// Each field is resolved on its own, best first:
//   1. a clean translation, from the editor or else the writer pass (the
//      editor sometimes breaks or reverts a field the writer had right);
//   2. a translation with only "looks untranslated" problems — it is still
//      the model's text, so it is published and flagged;
//   3. the English source, when every model output would change facts
//      (prices, codes, links), break formatting, overflow the field, or is
//      missing. English is never wrong, only untranslated.
// Every field that is not a clean translation is listed for the editor to
// check in Strapi and is re-translated on the next run.
import type { TranslatableLeaf } from './field-map';
import {
  validateTranslatedBatch,
  type LeafProblem,
  type ProtectedValueMask,
} from './validate';

/** Problems that mean "probably untranslated", never "factually wrong". */
const SOFT_PROBLEMS = new Set<LeafProblem>(['untranslated-source', 'target-language-missing']);

const HARD_REASON: Partial<Record<LeafProblem, string>> = {
  'protected-value-changed': 'the translation changed a price, code, date or link',
  'html-structure-changed': 'the translation broke the text formatting',
  'over-budget': 'the translation was longer than the field allows',
  missing: 'no translation was returned',
  empty: 'no translation was returned',
  'not-a-string': 'no translation was returned',
};

const NOTE_EXCERPT = 60;

export type FieldReview = {
  path: string;
  /** `model`: the model's text was published; `english`: the source was kept. */
  kept: 'model' | 'english';
  note: string;
};

export type ResolvedChunk = {
  /** path → restored target-locale text, one per leaf. */
  values: Map<string, string>;
  reviews: FieldReview[];
  /**
   * Treat as a provider failure, never as editor input: no field produced
   * usable text, or a multi-field chunk came back without a single clean
   * translation (a model glitch that would publish a whole page in English).
   */
  nothingTranslated: boolean;
};

/**
 * Editor-facing field name: "hero.banners.1.altText" → "hero › banners #2 ›
 * altText". Repeatable rows are numbered from 1, as editors see them.
 */
export function fieldLabel(path: string): string {
  const parts: string[] = [];
  for (const segment of path.split('.')) {
    if (/^\d+$/u.test(segment) && parts.length > 0) {
      parts[parts.length - 1] += ` #${Number(segment) + 1}`;
    } else {
      parts.push(segment);
    }
  }
  return parts.join(' › ');
}

function excerpt(value: string): string {
  const chars = [...value.replace(/\s+/gu, ' ').trim()];
  return JSON.stringify(chars.length > NOTE_EXCERPT
    ? `${chars.slice(0, NOTE_EXCERPT).join('')}…` : chars.join(''));
}

function problemsByPath(
  chunk: readonly TranslatableLeaf[],
  batch: Record<string, unknown>,
  targetScript: RegExp | null,
  masks: ReadonlyMap<string, ProtectedValueMask>,
): Map<string, LeafProblem[]> {
  return new Map(
    validateTranslatedBatch(chunk, batch, targetScript, masks)
      .map(({ path, problems }) => [path, problems] as const),
  );
}

function restored(
  path: string,
  batch: Record<string, unknown>,
  masks: ReadonlyMap<string, ProtectedValueMask>,
): string | undefined {
  const raw = batch[path];
  if (typeof raw !== 'string') return undefined;
  return masks.get(path)?.restore(raw) ?? raw;
}

const softOnly = (problems: readonly LeafProblem[] | undefined) =>
  !problems || problems.every((problem) => SOFT_PROBLEMS.has(problem));

export function resolveChunkLeniently(
  chunk: readonly TranslatableLeaf[],
  writerBatch: Record<string, unknown>,
  editorBatch: Record<string, unknown>,
  targetScript: RegExp | null,
  masks: ReadonlyMap<string, ProtectedValueMask>,
): ResolvedChunk {
  const editorProblems = problemsByPath(chunk, editorBatch, targetScript, masks);
  const writerProblems = problemsByPath(chunk, writerBatch, targetScript, masks);
  const values = new Map<string, string>();
  const reviews: FieldReview[] = [];
  let modelFields = 0;
  let cleanFields = 0;

  for (const leaf of chunk) {
    const candidates = [
      { value: restored(leaf.path, editorBatch, masks), issues: editorProblems.get(leaf.path) },
      { value: restored(leaf.path, writerBatch, masks), issues: writerProblems.get(leaf.path) },
    ];
    // A clean translation from either pass beats an untranslated-looking one:
    // the editor reverting a good draft to English must not win.
    const clean = candidates.find((candidate) => candidate.value !== undefined && !candidate.issues);
    if (clean) {
      values.set(leaf.path, clean.value!);
      modelFields += 1;
      cleanFields += 1;
      continue;
    }
    const soft = candidates.find((candidate) => candidate.value !== undefined && softOnly(candidate.issues));
    if (soft) {
      values.set(leaf.path, soft.value!);
      modelFields += 1;
      reviews.push({
        path: leaf.path,
        kept: 'model',
        note: `${fieldLabel(leaf.path)}: published ${excerpt(soft.value!)}, which looks untranslated — check it reads correctly in this language`,
      });
      continue;
    }
    const issues = candidates[0].issues ?? candidates[1].issues ?? ['missing'];
    const reason = issues.map((problem) => HARD_REASON[problem]).find(Boolean)
      ?? 'the translation failed the quality check';
    values.set(leaf.path, leaf.value);
    reviews.push({
      path: leaf.path,
      kept: 'english',
      note: `${fieldLabel(leaf.path)}: English kept because ${reason} — check the English text ${excerpt(leaf.value)}`,
    });
  }

  const nothingTranslated = chunk.length > 0
    && (modelFields === 0 || (chunk.length > 1 && cleanFields === 0));
  return { values, reviews, nothingTranslated };
}
