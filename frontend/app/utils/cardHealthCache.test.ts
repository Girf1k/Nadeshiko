import { afterEach, expect, test, vi } from 'vitest';
import {
  type AnalysisSnapshot,
  type AnalysisStorage,
  type ExampleSample,
  type ExampleStorage,
  openAnalysisCache,
  openExampleCache,
  saveEditedAnalysis,
} from './cardHealthCache';

function memory() {
  const saved = new Map<string, AnalysisSnapshot>();
  const storage: AnalysisStorage = {
    read: vi.fn(async (scope) => structuredClone(saved.get(scope))),
    write: vi.fn(async (scope, snapshot) => {
      saved.set(scope, structuredClone(snapshot));
    }),
  };
  return { saved, storage };
}

const example = (id: number, sentence = '例文' + id) => ({ id, word: '語', sentence, field: 'Sentence' });
const analysis = { present: true, tokens: [[7, '例'] as [number, string]] };

afterEach(() => vi.useRealTimers());

test('analyses survive any vocabulary change and are reused by fingerprint, never by text', async () => {
  const { saved, storage } = memory();
  const first = await openAnalysisCache('scope', 'v1', [example(1)], new AbortController().signal, storage);
  first!.put(1, analysis);
  await first!.flush({ force: true });
  expect(JSON.stringify([...saved.get('scope')!.entries.keys()])).not.toContain('例文');

  // A later visit: same sentence under another note id, plus an edited one.
  const next = await openAnalysisCache(
    'scope',
    'v1',
    [example(9, '例文1'), example(2)],
    new AbortController().signal,
    storage,
  );
  expect(next!.get(9)).toEqual(analysis);
  expect(next!.get(2)).toBeUndefined();
});

test('a new parser or dictionary version drops every older analysis', async () => {
  const { storage } = memory();
  const cache = await openAnalysisCache('scope', 'v1', [example(1)], new AbortController().signal, storage);
  cache!.put(1, analysis);
  await cache!.flush({ force: true });
  const reopened = await openAnalysisCache('scope', 'v2', [example(1)], new AbortController().signal, storage);
  expect(reopened!.get(1)).toBeUndefined();

  const midScan = await openAnalysisCache('scope', 'v1', [example(1)], new AbortController().signal, storage);
  expect(midScan!.get(1)).toEqual(analysis);
  midScan!.adopt('v2');
  expect(midScan!.get(1)).toBeUndefined();
});

test('saves batches as they arrive, at most every two seconds, and prunes entries unused for 30 days', async () => {
  vi.useFakeTimers({ now: 0 });
  const { saved, storage } = memory();
  const cache = await openAnalysisCache('scope', 'v1', [example(1), example(2)], new AbortController().signal, storage);
  cache!.put(1, analysis);
  await cache!.flush();
  cache!.put(2, analysis);
  await cache!.flush();
  expect(storage.write).toHaveBeenCalledTimes(1);
  await cache!.flush({ force: true });
  expect(saved.get('scope')!.entries.size).toBe(2);
  await cache!.flush({ force: true });
  expect(storage.write).toHaveBeenCalledTimes(2);

  vi.setSystemTime(31 * 86_400_000);
  const later = await openAnalysisCache('scope', 'v1', [example(2)], new AbortController().signal, storage);
  expect(later!.get(2)).toEqual(analysis);
  await later!.flush({ force: true });
  expect(saved.get('scope')!.entries.size).toBe(1);
});

test('an edited note updates its own entry only under the current version', async () => {
  const { saved, storage } = memory();
  const cache = await openAnalysisCache('scope', 'v1', [example(1)], new AbortController().signal, storage);
  await cache!.flush({ force: true });
  await saveEditedAnalysis('scope', 'v0', example(1, '新しい'), analysis, storage);
  expect(saved.get('scope')!.entries.size).toBe(0);
  await saveEditedAnalysis('scope', 'v1', example(1, '新しい'), analysis, storage);
  expect(saved.get('scope')!.entries.size).toBe(1);
});

test('storage failures leave the scan working from the server', async () => {
  const storage: AnalysisStorage = {
    read: async () => {
      throw new Error('quota');
    },
    write: async () => {
      throw new Error('quota');
    },
  };
  const cache = await openAnalysisCache('scope', 'v1', [example(1)], new AbortController().signal, storage);
  cache!.put(1, analysis);
  await expect(cache!.flush({ force: true })).resolves.toBeUndefined();
  expect(await openAnalysisCache('scope', 'v1', [], new AbortController().signal, null)).toBeUndefined();
});

function exampleMemory() {
  const saved = new Map<string, Map<string, { samples: ExampleSample[]; at: number }>>();
  const storage: ExampleStorage = {
    read: vi.fn(async (scope) => structuredClone(saved.get(scope))),
    write: vi.fn(async (scope, entries) => {
      saved.set(scope, structuredClone(entries));
    }),
  };
  return { saved, storage };
}
const sample = { publicId: 'seg-1', textJa: '勇気を出して。' };

test('scenes are kept per account under a fingerprint of the headword', async () => {
  const { saved, storage } = exampleMemory();
  const first = await openExampleCache('user-1', storage);
  first!.put('勇気', [sample]);
  await first!.flush({ force: true });
  expect(JSON.stringify([...saved.values()].flatMap((entries) => [...entries.keys()]))).not.toContain('勇気');

  const next = await openExampleCache('user-1', storage);
  expect(next!.get('勇気')).toEqual([sample]);
  expect((await openExampleCache('user-2', storage))!.get('勇気')).toBeUndefined();
});

test('a word without scenes is asked again sooner than one with scenes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
  const { storage } = exampleMemory();
  const cache = await openExampleCache('user-1', storage);
  cache!.put('勇気', [sample]);
  cache!.put('鼓動', []);
  vi.setSystemTime(7 * 3_600_000);
  expect(cache!.get('勇気')).toEqual([sample]);
  expect(cache!.get('鼓動')).toBeUndefined();
  vi.setSystemTime(4 * 86_400_000);
  expect(cache!.get('勇気')).toBeUndefined();
});
