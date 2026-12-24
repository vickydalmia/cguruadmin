import { describe, expect, it } from 'vitest';
import type { TranslatableLeaf } from './field-map';
import { resolveChunkLeniently } from './lenient-resolution';
import { maskProtectedValues } from './validate';

const arabic = /\p{Script=Arabic}/u;
const leaf = (path: string, value: string, extra: Partial<TranslatableLeaf> = {}): TranslatableLeaf =>
  ({ path, value, kind: 'plain', ...extra });
const masksFor = (leaves: TranslatableLeaf[]) =>
  new Map(leaves.map((entry) => [entry.path, maskProtectedValues(entry.value)] as const));
describe('lenient per-field resolution', () => {
  it('publishes the UAE homepage shape: clean copy, a bare brand alt text, and keeps going', () => {
    const chunk = [leaf('hero.heading', 'Christmas offers'), leaf('hero.banners.0.altText', 'Dyson')];
    const editor = { 'hero.heading': 'عروض الكريسماس', 'hero.banners.0.altText': 'Dyson' };
    const result = resolveChunkLeniently(chunk, editor, editor, arabic, masksFor(chunk));
    expect(Object.fromEntries(result.values)).toEqual(editor);
    expect(result.nothingTranslated).toBe(false);
    expect(result.reviews).toEqual([expect.objectContaining({
      path: 'hero.banners.0.altText', kept: 'model',
    })]);
    expect(result.reviews[0].note).toContain('published "Dyson"');
  });

  it('keeps the English for a field whose translation changed a price, and flags it', () => {
    const chunk = [leaf('title', 'Holiday deals'), leaf('description', 'Save AED 150 today')];
    const masks = masksFor(chunk);
    const writer = { title: 'عروض العطلات', description: 'وفّر اليوم' };
    const result = resolveChunkLeniently(chunk, writer, writer, arabic, masks);
    expect(result.values.get('title')).toBe('عروض العطلات');
    expect(result.values.get('description')).toBe('Save AED 150 today');
    expect(result.reviews).toEqual([expect.objectContaining({ path: 'description', kept: 'english' })]);
    expect(result.reviews[0].note).toContain('changed a price, code, date or link');
  });

  it('falls back to the writer when only the editor broke a field', () => {
    const chunk = [leaf('title', 'Holiday deals'), leaf('body', '<p>Hi <strong>there</strong></p>', { kind: 'richtext' })];
    // The model sees tags as {{CGPV_*}} markers; the editor dropped them.
    const writer = { title: 'عروض العطلات', body: '{{CGPV_A}}مرحبا {{CGPV_B}}هناك{{CGPV_C}}{{CGPV_D}}' };
    const editor = { title: 'عروض العطلات', body: '{{CGPV_A}}مرحبا' };
    const result = resolveChunkLeniently(chunk, writer, editor, arabic, masksFor(chunk));
    expect(result.values.get('body')).toBe('<p>مرحبا <strong>هناك</strong></p>');
    expect(result.reviews).toEqual([]);
  });

  it('treats a multi-field batch with no clean field as a provider failure', () => {
    const chunk = [leaf('title', 'Holiday deals'), leaf('tagline', 'Save more')];
    const echo = { title: 'Holiday deals', tagline: 'Save more' };
    expect(resolveChunkLeniently(chunk, echo, echo, arabic, masksFor(chunk)).nothingTranslated).toBe(true);
    expect(resolveChunkLeniently(chunk, {}, {}, arabic, masksFor(chunk)).nothingTranslated).toBe(true);
  });

  it('bounds the note excerpt', () => {
    const long = 'Dyson '.repeat(40).trim();
    const chunk = [leaf('a', 'Offers today'), leaf('b', long)];
    const result = resolveChunkLeniently(chunk, { a: 'عروض اليوم', b: long }, { a: 'عروض اليوم', b: long }, arabic, masksFor(chunk));
    expect(result.reviews[0].note.length).toBeLessThan(220);
  });
});
