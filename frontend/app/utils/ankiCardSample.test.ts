import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadCardSample } from './ankiCardSample';

const { lookup, search } = vi.hoisted(() => ({ lookup: vi.fn(), search: vi.fn() }));
vi.mock('./wordLookup', () => ({ fetchWord: lookup }));
vi.mock('./resolvers', () => ({ resolveSearchResponse: (response: unknown) => response }));

beforeEach(() => {
  vi.stubGlobal('$fetch', search);
  lookup.mockResolvedValue(null);
  search.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllGlobals());
const load = () => loadCardSample('猫', 'en', new AbortController().signal);
const clip = (content: string, urls?: Record<string, string>, contentRating = 'SAFE') => ({
  segment: { contentRating, textJa: { content }, urls },
  media: { nameJa: 'Example' },
});
it('prefers matching safe clips with both media and escapes the highlighted sentence', async () => {
  const urls = { audioUrl: 'audio', imageUrl: 'image' };
  search.mockResolvedValue({
    results: [
      clip('猫', urls, 'EXPLICIT'),
      clip('犬', urls),
      clip('猫'),
      clip('猫!', { audioUrl: 'other' }),
      clip('<猫&猫>', urls),
    ],
  });
  expect(await load()).toMatchObject({
    image: 'image',
    audio: { 'sentence-audio': 'audio' },
    values: { word: '猫', 'sentence-info': 'Example', content_jp_highlight: '&lt;<b>猫</b>&amp;<b>猫</b>&gt;' },
  });
});
it('uses an audio-only example when the dictionary is unavailable', async () => {
  lookup.mockRejectedValue(new Error('offline'));
  search.mockResolvedValue({ results: [clip('猫'), clip('猫!', { audioUrl: 'sound' })] });
  expect(await load()).toMatchObject({
    image: '',
    audio: { 'sentence-audio': 'sound' },
    values: { 'sentence-jp': '猫!' },
  });
});
it('keeps translations even without media URLs', async () => {
  const item = clip('猫');
  search.mockResolvedValue({
    results: [
      {
        media: { nameEn: 'Title' },
        segment: { ...item.segment, textEn: { content: 'cat' }, textEs: { content: 'gato' } },
      },
    ],
  });
  expect((await load())?.values).toMatchObject({
    'sentence-info': 'Title',
    'sentence-en': 'cat',
    'sentence-es': 'gato',
  });
});
it('prefers an exact dictionary match and keeps definitions when search fails', async () => {
  const entry = {
    headword: '猫',
    reading: 'ねこ',
    entries: [{ dictionary: 'jmdict', senses: [{ definitions: [{ lang: 'en', text: 'cat' }], tags: [] }] }],
  };
  lookup.mockResolvedValue({ candidates: [{ ...entry, headword: '犬' }, entry] });
  search.mockRejectedValue(new Error('offline'));
  const sample = await load();
  expect(sample?.values.word).toBe('猫');
  expect(sample?.values['definition:jmdict']).toContain('cat');
});
it('drops cancelled and empty samples', async () => {
  expect(await load()).toBeNull();
  search.mockResolvedValue({ results: [clip('猫')] });
  expect(await loadCardSample('猫', 'en', AbortSignal.abort())).toBeNull();
});
