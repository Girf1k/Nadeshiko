import { describe, expect, test } from 'vitest';
import {
  type EpisodeWordList,
  NO_FILTERS,
  type PrepWord,
  activeFilterCount,
  coverageOf,
  densityOf,
  formatClock,
  isKeyWord,
  kanjiOf,
  passesFilters,
  selectForTarget,
  sortWords,
  targetsFor,
  wordStatus,
} from './episodePrep';

const word = (id: number, overrides: Partial<PrepWord> = {}): PrepWord => ({
  id,
  headword: `w${id}`,
  reading: null,
  furigana: null,
  gloss: null,
  frequency: id * 1000,
  name: false,
  kana: false,
  count: 1,
  times: [0],
  segments: [`seg${id}`],
  firstEpisode: 1,
  seriesEpisodes: 1,
  ...overrides,
});

describe('wordStatus', () => {
  test('estimates from the level without a profile', () => {
    expect(wordStatus({ id: 1, frequency: 900 }, null, 1000)).toBe('known');
    expect(wordStatus({ id: 1, frequency: 1200 }, null, 1000)).toBe('unknown');
    expect(wordStatus({ id: 1, frequency: null }, null, 10000)).toBe('unknown');
  });

  test('uses the profile, with this visit’s marks on top', () => {
    const states = { known: new Set([1]), learning: new Set([2]) };
    expect(wordStatus({ id: 1, frequency: 99999 }, states, 1000)).toBe('known');
    expect(wordStatus({ id: 2 }, states, 1000)).toBe('learning');
    expect(wordStatus({ id: 3, frequency: 1 }, states, 1000)).toBe('unknown');
    expect(wordStatus({ id: 3 }, states, 1000, new Map([[3, 'known']]))).toBe('known');
  });
});

describe('coverageOf', () => {
  const list: EpisodeWordList = {
    episode: 1,
    segments: 10,
    durationMs: 60_000,
    words: [word(1, { count: 5 }), word(2, { count: 3 }), word(3, { count: 2 })],
    unlisted: [{ id: 99, count: 10 }],
  };
  const states = { known: new Set([1]), learning: new Set([2]) };

  test('counts known, in Anki and selected occurrences over the whole episode', () => {
    const cover = coverageOf(list, (w) => wordStatus(w, states, 0), new Set([3]));
    expect(cover.known).toBe(25);
    expect(cover.withAnki).toBe(40);
    expect(cover.after).toBe(50);
  });

  test('an empty episode is fully understood', () => {
    expect(coverageOf({ ...list, words: [], unlisted: [] }, () => 'unknown', new Set()).after).toBe(100);
  });
});

describe('targets and selection', () => {
  test('offers two reachable targets above the reader, then all', () => {
    expect(targetsFor(80.2, 95)).toEqual([82, 84, 'all']);
    expect(targetsFor(93, 94.5)).toEqual([94, 'all']);
    expect(targetsFor(94, 94)).toEqual(['all']);
  });

  test('picks the most useful words until the target is met', () => {
    const pool = [word(1, { count: 1 }), word(2, { count: 4 }), word(3, { count: 2 })];
    expect([...selectForTarget(pool, 80, 100, 84, 1)]).toEqual([2]);
    expect([...selectForTarget(pool, 80, 100, 85, 1)]).toEqual([2, 3]);
    expect(selectForTarget(pool, 80, 100, 'all', 1).size).toBe(3);
  });
});

describe('filters and sort', () => {
  test('filters new, key, kana-only, rare and kanji words', () => {
    const fresh = word(1, { firstEpisode: 3, seriesEpisodes: 6, count: 3, headword: '告白' });
    const old = word(2, { firstEpisode: 1, kana: true, count: 1 });
    expect(passesFilters(fresh, { ...NO_FILTERS, onlyNew: true }, 3, 12)).toBe(true);
    expect(passesFilters(old, { ...NO_FILTERS, onlyNew: true }, 3, 12)).toBe(false);
    expect(passesFilters(fresh, { ...NO_FILTERS, onlyKey: true }, 3, 12)).toBe(true);
    expect(passesFilters(old, { ...NO_FILTERS, hideKana: true }, 3, 12)).toBe(false);
    expect(passesFilters(old, { ...NO_FILTERS, minCount: 2 }, 3, 12)).toBe(false);
    expect(passesFilters(fresh, { ...NO_FILTERS, kanji: '白' }, 3, 12)).toBe(true);
    expect(activeFilterCount({ ...NO_FILTERS, onlyNew: true, minCount: 3 })).toBe(2);
  });

  test('key words need a title of three episodes or more', () => {
    expect(isKeyWord(word(1, { seriesEpisodes: 2 }), 2)).toBe(false);
    expect(isKeyWord(word(1, { seriesEpisodes: 2 }), 4)).toBe(true);
  });

  test('sorts by appearance, episode count and corpus rank', () => {
    const words = [
      word(1, { times: [500], count: 1, frequency: 50 }),
      word(2, { times: [100], count: 5, frequency: null }),
      word(3, { times: [300], count: 2, frequency: 10 }),
    ];
    expect(sortWords(words, 'order', 1).map((w) => w.id)).toEqual([2, 3, 1]);
    expect(sortWords(words, 'episode', 1).map((w) => w.id)).toEqual([2, 3, 1]);
    expect(sortWords(words, 'common', 1).map((w) => w.id)).toEqual([3, 1, 2]);
  });
});

describe('densityOf', () => {
  test('buckets each occurrence and keeps the earliest word to open', () => {
    const buckets = densityOf([word(1, { times: [0, 59_000] }), word(2, { headword: 'b', times: [500] })], 60_000, 4);
    expect(buckets.map((b) => b.count)).toEqual([2, 0, 0, 1]);
    expect(buckets[0]?.first).toEqual({ wordId: 1, timeMs: 0 });
    expect(buckets[0]?.headwords).toEqual(['w1', 'b']);
  });
});

describe('kanjiOf', () => {
  test('counts kanji over words, known when a known word uses it, skipping names', () => {
    const words = [
      word(1, { headword: '生徒会', count: 3, firstEpisode: 1 }),
      word(2, { headword: '会長', count: 2, firstEpisode: 2 }),
      word(3, { headword: '白銀', name: true }),
    ];
    const kanji = kanjiOf(words, 2, (w) => (w.id === 1 ? 'known' : 'unknown'));
    const kai = kanji.find((k) => k.char === '会');
    expect(kai).toMatchObject({ count: 5, known: true, newHere: false });
    expect(kanji.find((k) => k.char === '長')).toMatchObject({ known: false, newHere: true });
    expect(kanji.some((k) => k.char === '白')).toBe(false);
    expect(kanji[0]?.known).toBe(false);
  });
});

test('formatClock', () => {
  expect(formatClock(0)).toBe('0:00');
  expect(formatClock(83_400)).toBe('1:23');
});
