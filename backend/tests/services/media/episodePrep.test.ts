import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { isEsAvailable } from '../../helpers/esFixtures';
import { difficultyOf, episodeOverviews, episodeWords, pickSegments } from '@app/services/media/episodePrep';

const MEDIA_ID = 990_072;

const esAvailable = await isEsAvailable();

describe('pickSegments', () => {
  const hit = (publicId: string, startTimeMs: number, characterCount: number, contentRating = 'SAFE') => ({
    publicId,
    startTimeMs,
    endTimeMs: startTimeMs + 1000,
    characterCount,
    contentRating,
  });

  it('keeps safe segments closest to a card length, in the order they are said', () => {
    const picked = pickSegments([
      hit('long', 0, 60),
      hit('ideal-late', 9000, 18),
      hit('explicit-ideal', 1000, 18, 'EXPLICIT'),
      hit('short', 2000, 4),
      hit('near', 3000, 20),
    ]);
    expect(picked).toEqual(['short', 'near', 'ideal-late']);
  });

  it('falls back to other ratings when there are not enough safe ones', () => {
    expect(pickSegments([hit('explicit', 0, 18, 'EXPLICIT'), hit('safe', 5000, 50)])).toEqual(['explicit', 'safe']);
  });
});

describe('difficultyOf', () => {
  it.each([
    [95, 'easy'],
    [90, 'easy'],
    [85, 'medium'],
    [70, 'hard'],
  ] as const)('%s%% is %s', (pct, difficulty) => {
    expect(difficultyOf(pct)).toBe(difficulty);
  });
});

interface Doc {
  publicId: string;
  episode: number;
  wordIds: number[];
  startTimeMs: number;
  characterCount?: number;
  contentRating?: string;
  recurringRepeat?: boolean;
  status?: string;
}

async function indexSegments(docs: Doc[]) {
  await client.bulk({
    refresh: true,
    operations: docs.flatMap((doc) => [
      { index: { _index: INDEX_NAME, _id: `ep-prep-${doc.publicId}` } },
      {
        status: 'ACTIVE',
        recurringRepeat: false,
        contentRating: 'SAFE',
        characterCount: 10,
        ...doc,
        mediaId: MEDIA_ID,
        storage: 'R2',
        storageBasePath: 'media/990072',
        hashedId: doc.publicId,
        endTimeMs: doc.startTimeMs + 3000,
        durationMs: 3000,
      },
    ]),
  });
}

async function seedWord(id: number, source: 'jmdict' | 'jmnedict', forms: Array<[string, boolean]>, gloss: string) {
  await TestDataSource.query(`INSERT INTO dict.word (id, source, active) VALUES ($1, $2, $3)`, [
    id,
    source,
    id !== 104,
  ]);
  for (const [idx, [text, kana]] of forms.entries()) {
    await TestDataSource.query(
      `INSERT INTO dict.form (word_id, idx, text, kana, common, applies_to_kanji) VALUES ($1, $2, $3, $4, true, '{}')`,
      [id, idx, text, kana],
    );
  }
  await TestDataSource.query(
    `INSERT INTO dict.sense (word_id, idx, lang, glosses, misc) VALUES ($1, 0, 'eng', $2, '{}')`,
    [id, JSON.stringify([{ text: gloss, type: null }])],
  );
}

describe.skipIf(!esAvailable)('episode preparation (integration)', () => {
  setupTestSuite();

  beforeEach(async () => {
    await seedWord(
      101,
      'jmdict',
      [
        ['食べる', false],
        ['たべる', true],
      ],
      'to eat',
    );
    await seedWord(102, 'jmdict', [['これ', true]], 'this');
    await seedWord(
      103,
      'jmnedict',
      [
        ['田中', false],
        ['たなか', true],
      ],
      'Tanaka',
    );
    await seedWord(
      104,
      'jmdict',
      [
        ['旧語', false],
        ['きゅうご', true],
      ],
      'retired word',
    );
    for (const [id, rank] of [
      [101, 1],
      [102, 2],
    ]) {
      await TestDataSource.query(
        `INSERT INTO dict.frequency (word_id, count, per_million, rank) VALUES ($1, 1, 1, $2)`,
        [id, rank],
      );
    }
    await indexSegments([
      { publicId: 'e1-a', episode: 1, wordIds: [101, 102], startTimeMs: 0, characterCount: 18 },
      { publicId: 'e1-b', episode: 1, wordIds: [101, 103], startTimeMs: 60_000, characterCount: 30 },
      // An opening line repeated every episode, and a hidden segment: neither counts.
      { publicId: 'e1-op', episode: 1, wordIds: [104], startTimeMs: 90_000, recurringRepeat: true },
      { publicId: 'e1-hidden', episode: 1, wordIds: [104], startTimeMs: 95_000, status: 'HIDDEN' },
      { publicId: 'e2-a', episode: 2, wordIds: [101], startTimeMs: 0, contentRating: 'EXPLICIT' },
      { publicId: 'e2-b', episode: 2, wordIds: [102, 104], startTimeMs: 30_000 },
      // Past the opening: the thumbnail, even though an earlier safe segment exists.
      { publicId: 'e2-c', episode: 2, wordIds: [], startTimeMs: 300_000 },
    ]);
  });

  afterEach(async () => {
    await client.deleteByQuery({ index: INDEX_NAME, refresh: true, query: { term: { mediaId: MEDIA_ID } } });
  });

  it('lists an episode words with when they are said and where else the title says them', async () => {
    const result = await episodeWords(TestDataSource, MEDIA_ID, 1, 'en');
    expect(result).toMatchObject({ episode: 1, segments: 2, durationMs: 63_000, unlisted: [] });
    expect(result?.words).toEqual([
      {
        id: 101,
        headword: '食べる',
        reading: 'たべる',
        furigana: null,
        gloss: 'to eat',
        frequency: 1,
        jlpt: null,
        pos: [],
        name: false,
        kana: false,
        count: 2,
        times: [0, 60_000],
        segments: ['e1-a', 'e1-b'],
        firstEpisode: 1,
        seriesEpisodes: 2,
      },
      expect.objectContaining({ id: 102, headword: 'これ', reading: null, kana: true, count: 1, seriesEpisodes: 2 }),
      expect.objectContaining({ id: 103, headword: '田中', name: true, count: 1, firstEpisode: 1, seriesEpisodes: 1 }),
    ]);
  });

  it('keeps words the dictionary retired as ids, so coverage still counts them', async () => {
    const result = await episodeWords(TestDataSource, MEDIA_ID, 2, 'en');
    expect(result?.words.map((word) => word.id)).toEqual([101, 102]);
    expect(result?.unlisted).toEqual([{ id: 104, count: 1 }]);
    expect(result?.words.find((word) => word.id === 102)).toMatchObject({ firstEpisode: 1, seriesEpisodes: 2 });
  });

  it('answers null for an episode with no segments', async () => {
    expect(await episodeWords(TestDataSource, MEDIA_ID, 3, 'en')).toBeNull();
  });

  it('gives each episode its figures and the coverage of a reader who knows the most frequent words', async () => {
    const episodes = await episodeOverviews(TestDataSource, MEDIA_ID);
    expect(episodes.map((episode) => episode.episode)).toEqual([1, 2]);
    expect(episodes[0]).toMatchObject({
      segments: 2,
      durationMs: 63_000,
      // Two segments of 3 seconds each.
      speechMs: 6_000,
      // 101, 102 and 103, with one of them said twice.
      words: 4,
      uniqueWords: 3,
      // 48 characters over 6 seconds of speech.
      charsPerMinute: 480,
      averageSegmentChars: 24,
      // 101 and 102 are known, 103 is not: 3 of 4 word uses.
      estimates: { k1000: 75, k3000: 75, k5000: 75, k10000: 75 },
      difficulty: 'hard',
    });
    expect(episodes[0]?.thumbnailUrl).toMatch(/\/media\/990072\/1\/e1-a\.webp$/);
    // 104 is outside the top words too: 2 of 3.
    expect(episodes[1]?.estimates.k1000).toBe(66.7);
    expect(episodes[1]?.thumbnailUrl).toMatch(/\/2\/e2-c\.webp$/);
  });
});
