import { beforeEach, expect, test, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { catalog, classify, loadGridWords, readingProgress, replayWords, type GridWord } from '@app/services/kanjiGrid';

const loadUserDetailedVocabulary = vi.hoisted(() => vi.fn());
vi.mock('@app/services/vocabulary/repository', () => ({ loadUserDetailedVocabulary }));

beforeEach(() => {
  loadUserDetailedVocabulary.mockReset();
});

function word(text: string, ruby?: string, trouble = false, known = true): GridWord {
  return { text, known, trouble, parts: ruby ? [{ text: '食', ruby }] : null };
}
test('shared or repeated characters do not turn one word into multiple observations', () => {
  expect(classify([word('時々'), word('時々'), word('多々'), word('食べる', 'た')]).weak).toBe('時多食');
  expect(classify([word('食事', 'しょく'), word('食堂', 'しょく')]).familiar).toBe('');
});
test('distinct readings or three words are independent signals of familiarity', () => {
  expect(classify([word('食事', 'しょく'), word('食べる', 'た')]).familiar).toBe('食');
  expect(classify([word('食事'), word('食べる'), word('食堂')]).familiar).toBe('食');
  expect(
    classify([{ ...word('食事'), parts: [{ text: '食事', ruby: 'しょくじ' }] }, word('食べる', 'た')]).familiar,
  ).toBe('');
});
test('struggling takes priority for half or more of the evidence, kana do not appear', () => {
  const result = classify([
    word('食事', 'しょく', true),
    word('食べる', 'た'),
    word('読む', undefined, false, false),
    word('こんにちは'),
  ]);
  expect(result.struggling).toBe('食事');
  expect(result.learning).toBe('読');
  expect(classify([])).toEqual({ weak: '', learning: '', familiar: '', struggling: '' });
});

test('loadGridWords filters vocabulary, computes min strength and skips recent-lapse query for non-Anki sources', async () => {
  const vocab = new Map([
    [
      1,
      {
        state: VOCAB_STATE.KNOWN,
        ankiNoteId: 101,
        isLeech: false,
        lapses: 0,
        contributors: [{ source: 'anki', state: 'known' }],
      },
    ],
    [
      2,
      {
        state: VOCAB_STATE.LEARNING,
        ankiNoteId: 102,
        isLeech: false,
        lapses: 0,
        contributors: [{ source: 'jpdb', state: 'learning' }],
      },
    ],
    [
      3,
      {
        state: VOCAB_STATE.IGNORED,
        ankiNoteId: null,
        isLeech: false,
        lapses: 0,
        contributors: [],
      },
    ],
  ]);
  loadUserDetailedVocabulary.mockResolvedValue(vocab);
  const query = vi
    .fn()
    .mockResolvedValueOnce([
      { id: 1, text: '食べる', reading: 'たべる', parts: [{ text: '食', ruby: 'た' }] },
      { id: 2, text: '飲む', reading: 'のむ', parts: null },
    ])
    .mockResolvedValueOnce([{ id: '102' }]);
  const db = { query } as unknown as DataSource;

  const archive = [
    {
      note: 101,
      deck: 'Core',
      interval: 20,
      retention: 90,
      stable: true,
      strength: 4 as const,
      changes: [[1, 3] as [number, 3]],
    },
    { note: 101, deck: 'Core', interval: 3, retention: 60, stable: false, strength: 1 as const, changes: [] },
  ];
  const rows = await loadGridWords(db, 7, 'p1', { source: '', deck: '', archive });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ id: 1, strength: 1, known: true, trouble: true });
  expect(rows[1]).toMatchObject({ id: 2, strength: undefined, known: false, trouble: true });
  expect(replayWords(rows)).toEqual([{ text: '食べる', changes: [[1, 3]] }]);

  query.mockReset().mockResolvedValueOnce([{ id: 1, text: '食べる', reading: null, parts: null }]);
  const cached = await loadGridWords(db, 7, 'p1', { source: '', deck: '', archive, replayOnly: true });
  expect(replayWords(cached)).toEqual(replayWords(rows));
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(expect.not.stringContaining('furigana'), [[1]]);

  // Non-Anki source filter skips the CardHealthState query
  query.mockReset().mockResolvedValueOnce([{ id: 2, text: '飲む', reading: 'のむ', parts: null }]);
  const jpdbRows = await loadGridWords(db, 7, 'p1', { source: 'jpdb', deck: '', archive });
  expect(query).toHaveBeenCalledTimes(1);
  expect(jpdbRows[0]).toMatchObject({ id: 2, cards: [], known: false, trouble: false });

  // Deck filter with no matching notes returns empty immediately without querying DB
  query.mockReset();
  expect(await loadGridWords(db, 7, 'p1', { source: 'anki', deck: 'Missing', archive })).toEqual([]);
  expect(query).not.toHaveBeenCalled();
});

test('readingProgress tallies per-reading evidence and catalog delegates query', async () => {
  loadUserDetailedVocabulary.mockResolvedValue(
    new Map([
      [1, { state: VOCAB_STATE.KNOWN, ankiNoteId: 10, isLeech: false, lapses: 0, contributors: [] }],
      [2, { state: VOCAB_STATE.LEARNING, ankiNoteId: null, isLeech: false, lapses: 0, contributors: [] }],
    ]),
  );
  const query = vi
    .fn()
    .mockResolvedValueOnce([
      { id: 1, text: '食事', reading: 'しょくじ', parts: [{ text: '食', ruby: 'しょく' }] },
      { id: 2, text: '食べる', reading: 'たべる', parts: [{ text: '食', ruby: 'た' }] },
    ])
    .mockResolvedValueOnce([{ readings: ['ショク', 'た.べる'] }]);
  const db = { query } as unknown as DataSource;

  const progress = await readingProgress(db, 7, '', { source: '', deck: '', archive: [] }, '食');
  expect(progress.readings).toEqual({
    ショク: { known: 1, learning: 0 },
    'た.べる': { known: 0, learning: 1 },
  });
  expect(progress.words.map((w) => [w.headword, w.state])).toEqual([
    ['食事', 'known'],
    ['食べる', 'learning'],
  ]);

  query.mockResolvedValueOnce([{ character: '食', grade: 2, strokes: 9, kanken: 9, jlpt: 5, rank: 100 }]);
  expect(await catalog(db)).toHaveLength(1);
});
