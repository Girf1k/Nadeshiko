import { describe, expect, it } from 'vitest';
import type { StoredWord } from '@app/services/dictionary/identify';
import { buildWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import {
  buildWaniKaniImportItems,
  cleanAnkiFieldValue,
  countUnmatchedByReason,
  mapJpdbCardState,
  matchAnkiItems,
  parseJitenExportJson,
  parseJpdbReviewsJson,
  parseTextVocabularyLines,
} from '@app/services/vocabulary/importers';
import { VOCAB_STATE } from '@app/services/vocabulary/types';

function makeWord(id: number, kanji: string, kana: string, pos: string[], perMillion = 100): StoredWord {
  return {
    id,
    source: 'jmdict',
    common: true,
    active: true,
    jlpt: null,
    frequency: { rank: 100, perMillion },
    forms: [
      { idx: 0, text: kanji, kana: false, common: true, tags: [], applies_to_kanji: [], active: true },
      { idx: 1, text: kana, kana: true, common: true, tags: [], applies_to_kanji: ['*'], active: true },
    ],
    senses: [
      {
        idx: 0,
        lang: 'eng',
        pos,
        misc: [],
        field: [],
        dialect: [],
        info: [],
        applies_to_kanji: [],
        applies_to_kana: [],
        glosses: [],
      },
    ],
  };
}

describe('vocabulary importers', () => {
  it('parses Jiten JSON export and deduplicates multiple readings per ent_seq', () => {
    const entries = parseJitenExportJson(
      [
        { wordId: 1358280, states: ['Young'] },
        { wordId: 1358280, states: ['Mastered'] },
        { wordId: 1529560, states: ['Blacklisted'] },
        { wordId: 1196010, state: 'Learning' },
      ],
      10_000,
    );

    expect(entries).toEqual([
      { wordId: 1196010, state: VOCAB_STATE.LEARNING, observedAtMs: 10_000 },
      { wordId: 1358280, state: VOCAB_STATE.KNOWN, observedAtMs: 10_000 },
      { wordId: 1529560, state: VOCAB_STATE.IGNORED, observedAtMs: 10_000 },
    ]);
  });

  it('parses an FSRS backup by card state and interval', () => {
    const day = 24 * 60 * 60;
    const lr = 1_765_000_000;
    const entries = parseJitenExportJson(
      {
        exportDate: '2026-12-16T00:00:00Z',
        userId: 'u',
        totalCards: 8,
        totalReviews: 3,
        cards: [
          { w: 1000010, r: 0, s: 5, du: lr, ca: lr },
          { w: 1000020, r: 0, s: 4, du: lr, ca: lr },
          { w: 1000030, r: 0, s: 2, du: lr + 30 * day, lr, ca: lr, l: [{ ra: 3, dt: lr }] },
          { w: 1000040, r: 0, s: 2, du: lr + 3 * day, lr, ca: lr },
          { w: 1000050, r: 0, s: 1, du: lr, lr, ca: lr },
          { w: 1000060, r: 0, s: 0, du: lr, ca: lr },
          // Second reading of a word: the stronger state wins.
          { w: 1000040, r: 1, s: 3, du: lr + 40 * day, lr, ca: lr },
          { w: 1000070, r: 0, s: 6, du: lr + 25 * day, lr, ca: lr },
        ],
        archive: [{ w: 1000080, r: 0, s: 5, du: lr }],
      },
      10_000,
    );

    expect(entries).toEqual([
      { wordId: 1000010, state: VOCAB_STATE.KNOWN, observedAtMs: 10_000 },
      { wordId: 1000020, state: VOCAB_STATE.IGNORED, observedAtMs: 10_000 },
      { wordId: 1000030, state: VOCAB_STATE.KNOWN, observedAtMs: lr * 1000 },
      { wordId: 1000040, state: VOCAB_STATE.KNOWN, observedAtMs: lr * 1000 },
      { wordId: 1000050, state: VOCAB_STATE.LEARNING, observedAtMs: lr * 1000 },
      { wordId: 1000070, state: VOCAB_STATE.KNOWN, observedAtMs: lr * 1000 },
    ]);
  });

  it('parses a Nadeshiko JSON backup', () => {
    expect(
      parseJitenExportJson(
        {
          version: 1,
          words: [
            { wordId: 1000010, state: 'known', source: 'manual' },
            { wordId: 1000020, state: 'ignored' },
          ],
        },
        10_000,
      ),
    ).toEqual([
      { wordId: 1000010, state: VOCAB_STATE.KNOWN, observedAtMs: 10_000 },
      { wordId: 1000020, state: VOCAB_STATE.IGNORED, observedAtMs: 10_000 },
    ]);
  });

  it('cleans Anki furigana brackets, ruby HTML, and extracts bold/cloze targets from sentences', () => {
    expect(cleanAnkiFieldValue('食[た]べる')).toEqual({ cleaned: '食べる', extractedFromSentence: false });
    expect(cleanAnkiFieldValue('<ruby>矛盾<rt>むじゅん</rt></ruby>')).toEqual({
      cleaned: '矛盾',
      extractedFromSentence: false,
    });
    expect(cleanAnkiFieldValue('彼は些細な<b>矛盾</b>も見逃さなかった。')).toEqual({
      cleaned: '矛盾',
      extractedFromSentence: true,
    });
    expect(cleanAnkiFieldValue('毎日{{c1::食べる::to eat}}のが好きです。')).toEqual({
      cleaned: '食べる',
      extractedFromSentence: true,
    });
  });

  it('matches Anki cards with reading disambiguation, aliases, and classifies unmatched reasons', () => {
    const lookup = buildWordAttributionLookup(
      [
        makeWord(1358280, '食べる', 'たべる', ['v1'], 300),
        makeWord(1196010, '開く', 'ひらく', ['v5k'], 120),
        makeWord(1196020, '開く', 'あく', ['v5k'], 120),
      ],
      [
        { key: '食べる', word_id: 1358280 },
        { key: '開く', word_id: 1196010 },
        { key: '開く', word_id: 1196020 },
      ],
    );

    const aliases = new Map<string, number | null>([
      ['custom-alias', 1358280],
      ['grammar-note', null],
    ]);

    const res = matchAnkiItems(
      [
        { noteId: 1, rawWord: '食[た]べる', intervalDays: 45, reps: 10 },
        { noteId: 2, rawWord: '開く', rawReading: 'ひらく', intervalDays: 5, reps: 2 },
        { noteId: 3, rawWord: '開く', intervalDays: 30, reps: 8 }, // no reading -> ambiguous!
        { noteId: 4, rawWord: 'custom-alias', intervalDays: 30, reps: 5 },
        { noteId: 5, rawWord: 'grammar-note', intervalDays: 30, reps: 5 },
        { noteId: 6, rawWord: 'new-unseen', intervalDays: 0, reps: 0 }, // never reviewed: matched as `new`, if a word
        { noteId: 7, rawWord: 'これはとても長いマークのない日本語の文です。', intervalDays: 30, reps: 4 },
        { noteId: 8, rawWord: 'EnglishOnly', intervalDays: 30, reps: 4 },
        { noteId: 9, rawWord: '謎のスラング語', intervalDays: 30, reps: 4 },
      ],
      lookup,
      aliases,
      { nowMs: 5_000 },
    );

    expect(res.matched).toEqual([
      { wordId: 1196010, state: VOCAB_STATE.LEARNING, observedAtMs: 5_000, noteId: 2 },
      { wordId: 1358280, state: VOCAB_STATE.KNOWN, observedAtMs: 5_000, noteId: 1 },
    ]);
    expect(res.ambiguous.map((a) => a.noteId)).toEqual([3]);
    expect(res.unmatched.map((u) => [u.noteId, u.reason])).toEqual([
      [6, 'non_word'],
      [7, 'sentence'],
      [8, 'non_word'],
      [9, 'not_in_dict'],
    ]);
    expect(res.skipped).toBe(1); // grammar-note
  });

  it('maps never-reviewed Anki notes to `new` instead of skipping them, without beating a studied note', () => {
    const lookup = buildWordAttributionLookup(
      [makeWord(1358280, '食べる', 'たべる', ['v1'], 300), makeWord(1196010, '開く', 'ひらく', ['v5k'], 120)],
      [
        { key: '食べる', word_id: 1358280 },
        { key: '開く', word_id: 1196010 },
      ],
    );

    const res = matchAnkiItems(
      [
        // Never reviewed: `new`.
        { noteId: 1, rawWord: '食べる', intervalDays: 0, reps: 0 },
        // Same word on a second note: a never-reviewed note, then a studied one; the studied state wins.
        { noteId: 2, rawWord: '開く', intervalDays: 0, reps: 0 },
        { noteId: 3, rawWord: '開く', intervalDays: 3, reps: 2 },
        // Suspended and never reviewed: still skipped unless suspended cards are included.
        { noteId: 4, rawWord: '食べる', intervalDays: 0, reps: 0, suspended: true },
      ],
      lookup,
      new Map(),
      { nowMs: 9_000 },
    );

    expect(res.matched).toEqual([
      { wordId: 1196010, state: VOCAB_STATE.LEARNING, observedAtMs: 9_000, noteId: 3 },
      { wordId: 1358280, state: VOCAB_STATE.NEW, observedAtMs: 9_000, noteId: 1 },
    ]);
    expect(res.skipped).toBe(1);
  });

  it('links the leech note even if another note for the same word has more lapses', () => {
    const lookup = buildWordAttributionLookup(
      [makeWord(1358280, '食べる', 'たべる', ['v1'], 300)],
      [{ key: '食べる', word_id: 1358280 }],
    );
    const notes = [
      { noteId: 1, rawWord: '食べる', intervalDays: 45, reps: 20, lapses: 10 },
      { noteId: 2, rawWord: '食べる', intervalDays: 5, reps: 10, lapses: 8, isLeech: true },
    ];
    for (const items of [notes, [...notes].reverse()]) {
      const { matched } = matchAnkiItems(items, lookup, new Map(), { nowMs: 5_000 });
      expect(matched).toEqual([
        { wordId: 1358280, state: VOCAB_STATE.KNOWN, observedAtMs: 5_000, noteId: 2, lapses: 10, isLeech: true },
      ]);
    }
  });

  it('parses plain text, TSV, CSV, and Anki .txt exports into matchable items', () => {
    const raw = [
      '#separator:tab',
      '#html:true',
      '食べる\tたべる\tto eat',
      '"卒業",そつぎょう,graduation',
      '図書館',
      '',
    ].join('\n');

    const items = parseTextVocabularyLines(raw, 'known');
    expect(items).toEqual([
      { noteId: 3, rawWord: '食べる', rawReading: 'たべる', intervalDays: 30, reps: 1, suspended: false },
      { noteId: 4, rawWord: '卒業', rawReading: 'そつぎょう', intervalDays: 30, reps: 1, suspended: false },
      { noteId: 5, rawWord: '図書館', rawReading: undefined, intervalDays: 30, reps: 1, suspended: false },
    ]);
  });

  it('maps JPDB card states and parses reviews.json', () => {
    expect(mapJpdbCardState(['known'])).toBe(VOCAB_STATE.KNOWN);
    expect(mapJpdbCardState(['never-forget'])).toBe(VOCAB_STATE.KNOWN);
    expect(mapJpdbCardState(['blacklisted'])).toBe(VOCAB_STATE.IGNORED);
    expect(mapJpdbCardState(['learning'])).toBe(VOCAB_STATE.LEARNING);
    expect(mapJpdbCardState(['new'])).toBeNull();

    const parsed = parseJpdbReviewsJson({
      cards_vocabulary_jp_en: [
        {
          vid: 10,
          spelling: '食べる',
          reading: 'たべる',
          reviews: [
            { timestamp: 1_700_000_000, grade: 'okay' },
            { timestamp: 1_701_000_000, grade: 'okay' },
          ],
        },
        {
          vid: 11,
          spelling: '図書館',
          reading: 'としょかん',
          reviews: [{ timestamp: 1_701_000_000, grade: 'nothing' }],
        },
        {
          vid: 12,
          spelling: '卒業',
          reading: 'そつぎょう',
          reviews: [],
        },
      ],
    });

    expect(parsed).toEqual([
      {
        noteId: 10,
        rawWord: '食べる',
        rawReading: 'たべる',
        intervalDays: 30,
        reps: 2,
        explicitState: VOCAB_STATE.KNOWN,
        observedAtMs: 1_701_000_000_000,
      },
      {
        noteId: 11,
        rawWord: '図書館',
        rawReading: 'としょかん',
        intervalDays: 1,
        reps: 1,
        explicitState: VOCAB_STATE.LEARNING,
        observedAtMs: 1_701_000_000_000,
      },
    ]);
  });

  it('maps WaniKani assignments + subjects respecting minKnownStage and includeLearning', () => {
    const subjects = new Map([
      [1, { id: 1, characters: '食べる', reading: 'たべる' }],
      [2, { id: 2, characters: '図書館', reading: 'としょかん' }],
      [3, { id: 3, characters: '卒業', reading: 'そつぎょう' }],
    ]);
    const assignments = [
      { subjectId: 1, srsStage: 6, observedAtMs: 1000 },
      { subjectId: 2, srsStage: 3, observedAtMs: 2000 },
      { subjectId: 3, srsStage: 0, observedAtMs: 3000 },
    ];

    expect(buildWaniKaniImportItems(assignments, subjects, { minKnownStage: 5, includeLearning: true })).toEqual([
      {
        noteId: 1,
        rawWord: '食べる',
        rawReading: 'たべる',
        intervalDays: 30,
        reps: 6,
        explicitState: VOCAB_STATE.KNOWN,
        observedAtMs: 1000,
      },
      {
        noteId: 2,
        rawWord: '図書館',
        rawReading: 'としょかん',
        intervalDays: 1,
        reps: 3,
        explicitState: VOCAB_STATE.LEARNING,
        observedAtMs: 2000,
      },
    ]);

    expect(buildWaniKaniImportItems(assignments, subjects, { minKnownStage: 5, includeLearning: false })).toHaveLength(
      1,
    );
  });
});

describe('countUnmatchedByReason', () => {
  it('counts unmatched notes per reason', () => {
    expect(
      countUnmatchedByReason([
        { noteId: 1, raw: '家に帰る。', reason: 'sentence' },
        { noteId: 2, raw: '大きなお世話だ', reason: 'not_in_dict' },
        { noteId: 3, raw: 'それが俺の夢だった', reason: 'not_in_dict' },
        { noteId: 4, raw: '', reason: 'empty' },
      ]),
    ).toEqual({ sentence: 1, not_in_dict: 2, empty: 1 });
    expect(countUnmatchedByReason([])).toEqual({});
  });
});
