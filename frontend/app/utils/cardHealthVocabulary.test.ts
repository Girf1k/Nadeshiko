import { beforeEach, expect, test, vi } from 'vitest';
import {
  assessAnalysis,
  decodeIdDeltas,
  forgetCardHealthVocabularyForTests,
  loadCardHealthVocabulary,
} from './cardHealthVocabulary';

const request = vi.fn();
vi.stubGlobal('$fetch', request);

beforeEach(() => {
  request.mockReset();
  forgetCardHealthVocabularyForTests();
});

test('decodes the sorted id gaps the server sends', () => {
  expect([...decodeIdDeltas([3, 4, 1])]).toEqual([3, 7, 8]);
  expect(decodeIdDeltas([]).size).toBe(0);
});

test('counts words the reader neither knows nor ignores, in sentence order', () => {
  const sets = { revision: 1, known: new Set([1]), ignored: new Set([2]) };
  const tokens: Array<[number, string]> = [
    [3, '昨日'],
    [1, '本'],
    [2, '日'],
    [4, '部屋'],
  ];
  expect(assessAnalysis({ present: true, tokens }, sets)).toEqual({ present: true, unknown: ['昨日', '部屋'] });
  expect(assessAnalysis({ present: false }, null)).toEqual({ present: false, unknown: [] });
});

test('fetches the sets once per revision and only the version while they are current', async () => {
  const signal = new AbortController().signal;
  request.mockResolvedValueOnce({ analysis: 'v1', revision: 5, known: [1, 1], ignored: [9] });
  const first = await loadCardHealthVocabulary(signal);
  expect([...first.sets!.known]).toEqual([1, 2]);
  expect(request.mock.calls[0]?.[1].query).toBeUndefined();

  request.mockResolvedValueOnce({ analysis: 'v1', revision: 5 });
  const second = await loadCardHealthVocabulary(signal);
  expect(request.mock.calls[1]?.[1].query).toEqual({ revision: 5 });
  expect(second.sets).toBe(first.sets);

  request.mockResolvedValueOnce({ analysis: 'v2', revision: 6, known: [1], ignored: [] });
  const third = await loadCardHealthVocabulary(signal);
  expect(third).toMatchObject({ analysis: 'v2', sets: { revision: 6 } });
});

test('readers without Smart Search get the version and no sets', async () => {
  request.mockResolvedValueOnce({ analysis: 'v1', revision: 2 });
  expect(await loadCardHealthVocabulary(new AbortController().signal)).toEqual({ analysis: 'v1', sets: null });
});
