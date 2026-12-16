import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
const loadUserDetailedVocabularyMock = vi.fn();
const getCachedUserVocabularyMock = vi.fn();
const rescueExamplesMock = vi.fn();
const searchWithFiltersMock = vi.fn();
const getIndexedWordIdsMock = vi.fn();
const attributeTokensOnDemandMock = vi.fn();

const access = vi.hoisted(() => vi.fn(async () => ({ unlimited: true })));
vi.mock('@app/services/vocabulary/quota', () => ({ resolveUserSmartSearchAccess: access }));
vi.mock('@config/database', () => ({
  AppDataSource: { query: (...args: unknown[]) => queryMock(...args) },
}));

vi.mock('@config/log', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@app/services/vocabulary/repository', () => ({
  loadUserDetailedVocabulary: (...args: unknown[]) => loadUserDetailedVocabularyMock(...args),
  getCachedUserVocabulary: (...args: unknown[]) => getCachedUserVocabularyMock(...args),
}));

vi.mock('@app/services/search/SegmentDocument', () => ({
  SegmentDocument: {
    rescueExamples: (...args: unknown[]) => rescueExamplesMock(...args),
    searchWithFilters: (...args: unknown[]) => searchWithFiltersMock(...args),
    getIndexedWordIds: (...args: unknown[]) => getIndexedWordIdsMock(...args),
  },
}));

vi.mock('@app/services/search/segmentDocument/wordAttribution', () => ({
  computeComprehension: () => ({
    level: 1,
    unknownCount: 1,
    knownCount: 4,
    totalCount: 5,
    ignoredCount: 0,
  }),
  isCountableToken: () => true,
  tokenAttributionCacheKey: (t: { d?: string; s: string }) => t.d || t.s,
}));

vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', () => ({
  attributeTokensOnDemand: (...args: unknown[]) => attributeTokensOnDemandMock(...args),
}));

vi.mock('@app/controllers/mappers/searchMapper', () => ({
  toSearchResponseDTO: (result: unknown) => result,
}));

import { clearLeechRescueCache, getLeechClips, listLeechRescue } from '@app/controllers/leechRescueController';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { VOCAB_STATE } from '@app/services/vocabulary/types';

function makeRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; body: Record<string, unknown> };
}

function makeSegmentResult(publicId: string, mediaId: number, mediaPublicId: string, episode = 1) {
  return {
    segments: [
      {
        id: Number(publicId.replace(/\D/g, '')) || 101,
        publicId,
        mediaId,
        mediaPublicId,
        episode,
        textJa: { content: '勇気を出して', tokens: [{ s: '勇気', d: '勇気' }] },
        textEn: { content: 'Be brave' },
        textEs: { content: 'Ten valor' },
        urls: {
          audioUrl: `https://cdn.nadeshiko.co/${publicId}.opus`,
          imageUrl: `https://cdn.nadeshiko.co/${publicId}.webp`,
        },
      },
    ],
    includes: {
      media: {
        [mediaPublicId]: {
          publicId: mediaPublicId,
          nameEn: `Anime ${mediaId}`,
          nameJa: `アニメ${mediaId}`,
          nameRomaji: `Anime ${mediaId}`,
          category: 'ANIME',
        },
      },
    },
    pagination: { hasMore: false, estimatedTotalHits: 1, estimatedTotalHitsRelation: 'EXACT', cursor: null },
  };
}

describe('leechRescueController', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    access.mockResolvedValue({ unlimited: true });
    clearLeechRescueCache();
    getCachedUserVocabularyMock.mockResolvedValue({
      userId: 1,
      revision: 3,
      knownIds: [10, 20],
      ignoredIds: [],
      coveredIds: [],
      knownSet: new Set([10, 20]),
      ignoredSet: new Set(),
      packedKnown: { bits: '', minId: 0, maxId: -1, overflow: [10, 20] },
      packedIgnored: { bits: '', minId: 0, maxId: -1, overflow: [] },
    });
    getIndexedWordIdsMock.mockResolvedValue(new Map([[101, [10, 500]]]));
    attributeTokensOnDemandMock.mockResolvedValue(new Map([['勇気', 500]]));
  });

  it('rejects unauthenticated requests with 401', async () => {
    const req = { query: {} } as unknown as Request;
    const res = makeRes();

    await listLeechRescue(req, res);

    expect(res.statusCode).toBe(401);
  });

  it('returns empty payload with hasAnkiSource=false when the reader has no Anki data', async () => {
    loadUserDetailedVocabularyMock.mockResolvedValue(new Map());
    queryMock.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const req = { user: { id: 1, vocabularyRevision: 1 }, query: {} } as unknown as Request;
    const res = makeRes();

    await listLeechRescue(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      total: 0,
      hasAnkiSource: false,
      hasWatchedMedia: false,
      spoilerGuardEnabled: false,
      busy: false,
      items: [],
    });
  });

  it('loads an imported Card Health page with one multi-search and no per-word ranking', async () => {
    const entry = { state: VOCAB_STATE.LEARNING, lapses: 8, isLeech: true, contributors: [{ source: 'anki' }] };
    loadUserDetailedVocabularyMock.mockResolvedValue(
      new Map([
        [500, entry],
        [501, entry],
      ]),
    );
    queryMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { word_id: 500, headword: '勇気' },
        { word_id: 501, headword: '雨' },
      ]);
    const sample = { publicId: 'seg', textJa: '勇気を出して' };
    rescueExamplesMock.mockResolvedValueOnce([[sample], []]);
    const res = makeRes();
    await listLeechRescue({ user: { id: 1 }, query: { availabilityOnly: 'true' } } as unknown as Request, res);
    expect(res.body).toMatchObject({
      items: [
        { samples: [sample], clips: [] },
        { samples: [], clips: [] },
      ],
    });
    expect(rescueExamplesMock).toHaveBeenCalledTimes(1);
    expect(searchWithFiltersMock).not.toHaveBeenCalled();
  });

  it('reports a busy search on the affected word even when the fallback has no clips', async () => {
    loadUserDetailedVocabularyMock.mockResolvedValue(
      new Map([
        [
          500,
          {
            state: VOCAB_STATE.LEARNING,
            lapses: 8,
            isLeech: true,
            contributors: [{ source: 'anki', state: 'learning' }],
          },
        ],
      ]),
    );
    queryMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ word_id: 500, headword: '勇気', reading: 'ゆうき', gloss: 'courage' }]);
    searchWithFiltersMock.mockResolvedValueOnce({ segments: [], includes: { media: {} } });
    const slot = vi.spyOn(smartSearchSemaphore, 'run').mockResolvedValueOnce({ busy: true });
    try {
      const res = makeRes();
      await listLeechRescue({ user: { id: 1, vocabularyRevision: 3 }, query: {} } as unknown as Request, res);
      expect(res.body).toMatchObject({ busy: true, items: [{ wordId: 500, busy: true, clips: [] }] });
    } finally {
      slot.mockRestore();
    }
  });

  it('prioritizes watched anime clips and respects spoiler guard on WATCHING titles', async () => {
    loadUserDetailedVocabularyMock.mockResolvedValue(
      new Map([
        [
          500,
          {
            state: VOCAB_STATE.LEARNING,
            source: 'anki',
            lapses: 7,
            isLeech: true,
            cardCount: 1,
            suspendedCount: 1,
            ankiNoteId: 999888,
            contributors: [{ source: 'anki', state: 'learning' }],
          },
        ],
      ]),
    );

    queryMock
      // UserMediaProgress
      .mockResolvedValueOnce([{ media_id: 42, status: 'WATCHING', progress: 3 }])
      // TrackerConnection
      .mockResolvedValueOnce([{ spoiler_guard_enabled: true }])
      // dict.word hydration
      .mockResolvedValueOnce([
        { word_id: 500, headword: '勇気', reading: 'ゆうき', gloss: 'courage', rank: 1200, jlpt: 3 },
      ]);

    // Watched pass returns 1 clip, corpus pass returns 1 additional clip.
    searchWithFiltersMock
      .mockResolvedValueOnce(makeSegmentResult('seg-101', 42, 'media-42', 2))
      .mockResolvedValueOnce(makeSegmentResult('seg-202', 99, 'media-99', 5))
      .mockResolvedValueOnce({ segments: [], includes: { media: {} } })
      .mockResolvedValueOnce({ segments: [], includes: { media: {} } });

    const req = {
      user: { id: 1, vocabularyRevision: 3 },
      query: { filter: 'all', minLapses: '4', clipsPerWord: '2' },
    } as unknown as Request;
    const res = makeRes();

    await listLeechRescue(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      total: number;
      hasAnkiSource: boolean;
      hasWatchedMedia: boolean;
      spoilerGuardEnabled: boolean;
      items: Array<{
        wordId: number;
        ankiNoteId: number;
        clips: Array<{ watchedMatch: boolean; result: { segment: { publicId: string } } }>;
      }>;
    };
    expect(body.total).toBe(1);
    expect(body.hasAnkiSource).toBe(true);
    expect(body.hasWatchedMedia).toBe(true);
    expect(body.spoilerGuardEnabled).toBe(true);
    expect(body.items[0]?.ankiNoteId).toBe(999888);
    expect(body.items[0]?.clips.map((c) => [c.result.segment.publicId, c.watchedMatch])).toEqual([
      ['seg-101', true],
      ['seg-202', false],
    ]);

    // Verify watched pass enforced maxEpisode = 3 for spoiler guard.
    const firstCallRequest = searchWithFiltersMock.mock.calls[0]?.[0] as {
      filters?: { media?: { include?: Array<{ mediaId: number; maxEpisode?: number }> } };
    };
    expect(firstCallRequest.filters?.media?.include).toEqual([{ mediaId: 42, mediaPublicId: '42', maxEpisode: 3 }]);
  });

  it('fetches additional clips for one word while excluding already-shown segments', async () => {
    queryMock
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 101 }]);
    searchWithFiltersMock
      .mockResolvedValueOnce(makeSegmentResult('seg-303', 12, 'media-12', 1))
      .mockResolvedValueOnce({ segments: [], includes: { media: {} } });

    const req = {
      user: { id: 1, vocabularyRevision: 3 },
      body: { headword: '勇気', excludeSegmentIds: ['seg-101'], limit: 2 },
    } as unknown as Request;
    const res = makeRes();

    await getLeechClips(req, res);

    expect(res.statusCode).toBe(200);
    const body = res.body as { clips: Array<{ result: { segment: { publicId: string } } }> };
    expect(body.clips.map((c) => c.result.segment.publicId)).toEqual(['seg-303']);
    expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('public_id = ANY'), [['seg-101']]);
    for (const [, filters] of searchWithFiltersMock.mock.calls) {
      expect(filters).toContainEqual({ bool: { must_not: [{ ids: { values: ['101'] } }] } });
    }
  });

  it('checks distinct headwords together with spoiler exclusions and no vocabulary hydration', async () => {
    queryMock
      .mockResolvedValueOnce([{ media_id: 42, status: 'WATCHING', progress: 0 }])
      .mockResolvedValueOnce([{ spoiler_guard_enabled: true }]);
    const sample = { publicId: 'seg-303', textJa: '勇気を出して' };
    rescueExamplesMock.mockResolvedValueOnce([[sample], null, []]);
    const res = makeRes();
    await getLeechClips(
      { user: { id: 1 }, body: { headwords: ['勇気', '空', '勇気', '雨'] } } as unknown as Request,
      res,
    );
    expect(res.body).toEqual({
      results: [
        { word: '勇気', samples: [sample], busy: false },
        { word: '空', busy: true, samples: [] },
        { word: '雨', busy: false, samples: [] },
      ],
    });
    expect(rescueExamplesMock).toHaveBeenCalledTimes(1);
    expect(rescueExamplesMock).toHaveBeenCalledWith(['勇気', '空', '雨'], expect.anything(), [
      { term: { mediaId: 42 } },
    ]);
    expect(searchWithFiltersMock).not.toHaveBeenCalled();
    expect(getCachedUserVocabularyMock).not.toHaveBeenCalled();
  });

  it('rejects oversized batches before starting searches', async () => {
    const res = makeRes();
    await getLeechClips({ user: { id: 1 }, body: { headwords: Array(101).fill('花') } } as unknown as Request, res);
    expect(res.statusCode).toBe(400);
    expect(searchWithFiltersMock).not.toHaveBeenCalled();
  });

  it('keeps standard examples available without running i+1 on free accounts', async () => {
    access.mockResolvedValueOnce({ unlimited: false });
    queryMock.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    searchWithFiltersMock.mockResolvedValueOnce(makeSegmentResult('seg-303', 12, 'media-12', 1));
    const res = makeRes();
    await getLeechClips({ user: { id: 1 }, body: { headword: '勇気', limit: 1 } } as Request, res);
    expect(res.body).toMatchObject({
      clips: [{ matchTier: 'fallback', result: { segment: { comprehension: null } } }],
    });
    expect(attributeTokensOnDemandMock).not.toHaveBeenCalled();
    expect(searchWithFiltersMock).toHaveBeenCalledTimes(1);
  });
});
