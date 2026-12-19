import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { Media, PatreonConnection, PATREON_QUOTA_STALE_MS, Tier } from '@app/models';
import { invalidatePatreonQuotaCache, invalidateTierCache } from '@app/services/quota/effectiveQuota';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import * as wordAttributionLookup from '@app/services/search/segmentDocument/wordAttributionLookup';
import * as repoSvc from '@app/services/vocabulary/repository';
import * as quotaSvc from '@app/services/vocabulary/quota';
import * as searchFilters from '@app/controllers/searchFilters';
import * as searchMapper from '@app/controllers/mappers/searchMapper';
import {
  getComprehensionCounts,
  getMediaComprehension,
  getMediaEpisodeComprehension,
  searchWithComprehension,
} from '@app/controllers/smartSearchController';

function makeRes() {
  const state = { statusCode: 200, body: undefined as unknown };
  const res = {
    status: vi.fn().mockImplementation((code: number) => {
      state.statusCode = code;
      return res;
    }),
    json: vi.fn().mockImplementation((body: unknown) => {
      state.body = body;
      return res;
    }),
  };
  return { state, res: res as unknown as Response };
}

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    user: { id: 9, tierId: 'tier-free', role: 'USER', vocabularyRevision: 1 },
    body: {},
    ...overrides,
  } as unknown as Request;
}

const SEED = '22710324';
const FLOWER = '28118736';
const NADESHIKO = '30077695';

const paidTiers = [
  { id: 'free', displayName: 'Free', monthlyQuotaLimit: 5000, patreonTierId: null, features: [] },
  { id: 'plus', displayName: 'Seed', monthlyQuotaLimit: 15_000, patreonTierId: SEED, features: ['smart-search'] },
  { id: 'pro', displayName: 'Flower', monthlyQuotaLimit: 30_000, patreonTierId: FLOWER, features: ['smart-search'] },
  {
    id: 'max',
    displayName: 'Nadeshiko',
    monthlyQuotaLimit: 60_000,
    patreonTierId: NADESHIKO,
    features: ['smart-search'],
  },
] as unknown as Tier[];

function activePatron(entitledTierIds: string[], checkedAt = new Date()) {
  return { patronStatus: 'active_patron', entitledTierIds, membershipCheckedAt: checkedAt };
}

const vocabStub = {
  userId: 9,
  revision: 1,
  knownIds: [10],
  coveredIds: [],
  ignoredIds: [],
  knownSet: new Set([10]),
  ignoredSet: new Set<number>(),
  packedKnown: { bits: '', minId: 0, maxId: -1, overflow: [10] },
  packedIgnored: { bits: '', minId: 0, maxId: -1, overflow: [] },
};

describe('smartSearchController', () => {
  afterEach(() => {
    invalidateTierCache();
    for (const id of [9, 101, 102, 103, 104, 105, 106, 107, 108, 109]) invalidatePatreonQuotaCache(id);
    vi.restoreAllMocks();
  });

  it('handles searchWithComprehension auth, validation, upgrade gate, quota, cache, and annotation', async () => {
    const unauth = makeRes();
    await searchWithComprehension(makeReq({ user: undefined }), unauth.res);
    expect(unauth.state.statusCode).toBe(401);

    const badLevel = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 9 } } }), badLevel.res);
    expect(badLevel.state.statusCode).toBe(400);

    invalidateTierCache();
    invalidatePatreonQuotaCache(9);
    vi.spyOn(Tier, 'find').mockResolvedValue(paidTiers);
    let membership: ReturnType<typeof activePatron> | null = null;
    vi.spyOn(PatreonConnection, 'findOne').mockImplementation(async () => membership as never);
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue(vocabStub);
    vi.spyOn(wordAttributionLookup, 'attributeTokensOnDemand').mockResolvedValue(new Map());
    const denied = {
      allowed: false,
      alreadyCounted: false,
      used: 10,
      remaining: 0,
      limit: 10,
      resetAtUtc: '2026-12-09T00:00:00.000Z',
    };
    const checkQuota = vi.spyOn(quotaSvc, 'checkSmartSearchQuota').mockResolvedValue(denied);

    // A signed-in reader with no samples left is refused. An active member never reaches this check.
    const upgradeI1 = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 1 } } }), upgradeI1.res);
    expect(upgradeI1.state.statusCode).toBe(429);
    expect((upgradeI1.state.body as { code: string }).code).toBe('SMART_SEARCH_QUOTA_EXCEEDED');

    const upgradeI2 = makeRes();
    await searchWithComprehension(makeReq({ body: { comprehension: { level: 2 } } }), upgradeI2.res);
    expect(upgradeI2.state.statusCode).toBe(429);
    checkQuota.mockClear();

    // Free user running regular search (no comprehension filter) gets 200 with badges
    vi.spyOn(searchFilters, 'resolveMediaFilterIds').mockResolvedValue({});
    vi.spyOn(searchFilters, 'resolvePreferredMediaIds').mockResolvedValue(new Set());
    vi.spyOn(SegmentDocument, 'search').mockResolvedValueOnce({
      segments: [{ id: 1 }],
      total: 1,
    } as never);
    vi.spyOn(searchMapper, 'toSearchResponseDTO').mockReturnValueOnce({
      segments: [{ publicId: 's1', textJa: { content: '猫', tokens: [] } }],
      media: {},
      pagination: { total: 1, estimatedTotalHits: 1, hasMore: false },
    } as never);

    const regularFree = makeRes();
    await searchWithComprehension(makeReq({ body: { query: { search: '猫' } } }), regularFree.res);
    expect(regularFree.state.statusCode).toBe(200);

    // An active Seed member whose account tier is still Free is allowed, and the response is cached.
    membership = activePatron([SEED]);
    invalidatePatreonQuotaCache(9);
    const seedReq = (body: Record<string, unknown>) =>
      makeReq({
        user: {
          id: 9,
          tierId: 'free',
          role: 'USER',
          vocabularyRevision: 1,
        } as unknown as Request['user'],
        body,
      });

    vi.spyOn(SegmentDocument, 'searchWithFilters').mockResolvedValueOnce({
      segments: [{ id: 1 }],
      total: 1,
    } as never);
    vi.spyOn(searchMapper, 'toSearchResponseDTO').mockReturnValueOnce({
      segments: [{ publicId: 's1', textJa: { content: '猫', tokens: [] } }],
      media: {},
      pagination: { total: 1, estimatedTotalHits: 1, hasMore: false },
    } as never);

    const ok = makeRes();
    await searchWithComprehension(
      seedReq({ query: { search: '猫' }, comprehension: { level: 1, mode: 'exact' } }),
      ok.res,
    );
    expect(ok.state.statusCode).toBe(200);
    expect(checkQuota).not.toHaveBeenCalled();

    // Second identical call hits in-memory response cache
    const cached = makeRes();
    await searchWithComprehension(
      seedReq({ query: { search: '猫' }, comprehension: { level: 1, mode: 'exact' } }),
      cached.res,
    );
    expect(cached.state.statusCode).toBe(200);
  });

  it('gates i+N on the linked Patreon membership and counts a free sample', async () => {
    invalidateTierCache();
    vi.spyOn(Tier, 'find').mockResolvedValue(paidTiers);
    let membership:
      | ReturnType<typeof activePatron>
      | { patronStatus: string; entitledTierIds: string[]; membershipCheckedAt: Date }
      | null = null;
    vi.spyOn(PatreonConnection, 'findOne').mockImplementation(async () => membership as never);
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue(vocabStub);
    vi.spyOn(wordAttributionLookup, 'attributeTokensOnDemand').mockResolvedValue(new Map());
    vi.spyOn(searchFilters, 'resolveMediaFilterIds').mockResolvedValue({});
    vi.spyOn(searchFilters, 'resolvePreferredMediaIds').mockResolvedValue(new Set());
    vi.spyOn(SegmentDocument, 'searchWithFilters').mockResolvedValue({ segments: [{ id: 1 }], total: 1 } as never);
    vi.spyOn(searchMapper, 'toSearchResponseDTO').mockReturnValue({
      segments: [{ publicId: 's1', textJa: { content: '猫', tokens: [] } }],
      media: {},
      pagination: { total: 1, estimatedTotalHits: 1, hasMore: false },
    } as never);
    vi.spyOn(quotaSvc, 'checkSmartSearchQuota').mockResolvedValue({
      allowed: true,
      alreadyCounted: false,
      used: 3,
      remaining: 7,
      limit: 10,
      resetAtUtc: '2026-12-09T00:00:00.000Z',
    });
    const consume = vi.spyOn(quotaSvc, 'consumeSmartSearchQuota').mockResolvedValue({
      allowed: true,
      alreadyCounted: true,
      used: 4,
      remaining: 6,
      limit: 10,
      resetAtUtc: '2026-12-09T00:00:00.000Z',
    });

    const run = async (user: { id: number; tierId: string; role: string }, query: string, level: 0 | 1 | 2 | 3 = 1) => {
      invalidatePatreonQuotaCache(user.id);
      consume.mockClear();
      const result = makeRes();
      await searchWithComprehension(
        makeReq({
          user: { ...user, vocabularyRevision: 1 } as unknown as Request['user'],
          body: { query: { search: query }, comprehension: { level, mode: 'exact' } },
        }),
        result.res,
      );
      return result;
    };

    membership = activePatron([SEED]);
    expect((await run({ id: 101, tierId: 'free', role: 'USER' }, 'seed', 0)).state.statusCode).toBe(200);
    expect(consume).not.toHaveBeenCalled();
    expect((await run({ id: 101, tierId: 'free', role: 'USER' }, 'seed-1', 1)).state.statusCode).toBe(200);
    expect((await run({ id: 101, tierId: 'free', role: 'USER' }, 'seed-3', 3)).state.statusCode).toBe(200);

    membership = activePatron([FLOWER]);
    expect((await run({ id: 102, tierId: 'free', role: 'USER' }, 'flower')).state.statusCode).toBe(200);
    expect(consume).not.toHaveBeenCalled();

    membership = activePatron([NADESHIKO]);
    expect((await run({ id: 103, tierId: 'free', role: 'USER' }, 'nadeshiko')).state.statusCode).toBe(200);
    expect(consume).not.toHaveBeenCalled();

    membership = null;
    const free = await run({ id: 104, tierId: 'free', role: 'USER' }, 'free');
    expect(free.state.statusCode).toBe(200);
    expect(consume).toHaveBeenCalledTimes(1);
    expect(
      (free.state.body as { smartSearch: { quota: { remaining: number; used: number } } }).smartSearch.quota,
    ).toMatchObject({
      used: 4,
      remaining: 6,
    });

    membership = {
      patronStatus: 'declined_patron',
      entitledTierIds: [SEED],
      membershipCheckedAt: new Date(),
    };
    expect((await run({ id: 105, tierId: 'free', role: 'USER' }, 'declined')).state.statusCode).toBe(200);
    expect(consume).toHaveBeenCalledTimes(1);

    membership = {
      patronStatus: 'former_patron',
      entitledTierIds: [NADESHIKO],
      membershipCheckedAt: new Date(),
    };
    expect((await run({ id: 106, tierId: 'free', role: 'USER' }, 'lapsed')).state.statusCode).toBe(200);
    expect(consume).toHaveBeenCalledTimes(1);

    membership = activePatron([SEED], new Date(Date.now() - PATREON_QUOTA_STALE_MS - 1));
    expect((await run({ id: 107, tierId: 'free', role: 'USER' }, 'expired')).state.statusCode).toBe(200);
    expect(consume).toHaveBeenCalledTimes(1);

    membership = null;
    expect((await run({ id: 108, tierId: 'free', role: 'ADMIN' }, 'admin')).state.statusCode).toBe(200);
    expect(consume).not.toHaveBeenCalled();
    expect((await run({ id: 109, tierId: 'plus', role: 'USER' }, 'assigned-tier')).state.statusCode).toBe(200);
    expect(consume).not.toHaveBeenCalled();

    vi.spyOn(quotaSvc, 'checkSmartSearchQuota').mockResolvedValue({
      allowed: false,
      alreadyCounted: false,
      used: 10,
      remaining: 0,
      limit: 10,
      resetAtUtc: '2026-12-09T00:00:00.000Z',
    });
    const exhausted = await run({ id: 104, tierId: 'free', role: 'USER' }, 'eleventh');
    expect(exhausted.state.statusCode).toBe(429);
    expect((exhausted.state.body as { code: string }).code).toBe('SMART_SEARCH_QUOTA_EXCEEDED');
    expect(consume).not.toHaveBeenCalled();
  });

  it('validates the search body like /v1/search', async () => {
    for (const body of [{ take: 3000 }, { take: 'abc' }, { cursor: 'x'.repeat(501) }]) {
      const search = makeRes();
      await searchWithComprehension(makeReq({ body: { ...body, comprehension: { level: 1 } } }), search.res);
      expect(search.state.statusCode).toBe(400);
      const counts = makeRes();
      await getComprehensionCounts(makeReq({ body }), counts.res);
      expect(counts.state.statusCode).toBe(400);
    }
  });

  it('rates from indexed wordIds, keeps the sort when busy and does not charge an empty search', async () => {
    invalidateTierCache();
    vi.spyOn(Tier, 'find').mockResolvedValue(paidTiers);
    vi.spyOn(PatreonConnection, 'findOne').mockResolvedValue(null);
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue(vocabStub);
    vi.spyOn(searchFilters, 'resolveMediaFilterIds').mockResolvedValue({});
    vi.spyOn(searchFilters, 'resolvePreferredMediaIds').mockResolvedValue(new Set());
    vi.spyOn(quotaSvc, 'checkSmartSearchQuota').mockResolvedValue({
      allowed: true,
      alreadyCounted: false,
      used: 0,
      remaining: 10,
      limit: 10,
      resetAtUtc: '2026-12-10T00:00:00.000Z',
    });
    const consume = vi.spyOn(quotaSvc, 'consumeSmartSearchQuota').mockResolvedValue({
      allowed: true,
      alreadyCounted: true,
      used: 1,
      remaining: 9,
      limit: 10,
      resetAtUtc: '2026-12-10T00:00:00.000Z',
    });
    const tokens = [
      { s: '猫', d: '猫', r: 'ネコ', p: '名詞' },
      { s: '犬', d: '犬', r: 'イヌ', p: '名詞' },
      { s: '鳥', d: '鳥', r: 'トリ', p: '名詞' },
    ];
    // Live attribution maps the tokens to 10 (known), 20 and 21; the index holds only 10 and 20.
    vi.spyOn(wordAttributionLookup, 'attributeTokensOnDemand').mockResolvedValue(
      new Map(tokens.map((t, i) => [tokenAttributionCacheKey(t), [10, 20, 21][i] as number])),
    );
    vi.spyOn(SegmentDocument, 'getIndexedWordIds').mockResolvedValue(new Map([[1, [10, 20]]]));
    vi.spyOn(SegmentDocument, 'searchWithFilters').mockResolvedValue({ segments: [{ id: 1 }] } as never);
    vi.spyOn(searchMapper, 'toSearchResponseDTO').mockReturnValue({
      segments: [
        { id: 1, publicId: 's1', textJa: { content: '猫犬鳥', tokens } },
        { id: 2, publicId: 's2', textJa: { content: '猫犬鳥', tokens } },
      ],
      pagination: { hasMore: false },
    } as never);
    const freeReq = (id: number, search: string) =>
      makeReq({
        user: { id, tierId: 'free', role: 'USER', vocabularyRevision: 1 } as unknown as Request['user'],
        body: { query: { search }, comprehension: { level: 1 } },
      });

    const rated = makeRes();
    await searchWithComprehension(freeReq(201, 'a'), rated.res);
    expect(rated.state.statusCode).toBe(200);
    const segs = (
      rated.state.body as {
        segments: Array<{ comprehension: { unknownCount: number; unknownTokenIndices: number[] } | null }>;
      }
    ).segments;
    // The index says i+1 (word 20); the token live attribution maps to 21 is neither counted nor underlined.
    expect(segs[0]?.comprehension?.unknownCount).toBe(1);
    expect(segs[0]?.comprehension?.unknownTokenIndices).toEqual([1]);
    // Indexed without wordIds: the filter never returns it, so it is not rated either.
    expect(segs[1]?.comprehension).toBeNull();
    expect(consume).toHaveBeenCalledTimes(1);

    // Nothing found: no unit charged.
    consume.mockClear();
    vi.spyOn(SegmentDocument, 'searchWithFilters').mockResolvedValue({ segments: [] } as never);
    const empty = makeRes();
    await searchWithComprehension(freeReq(202, 'b'), empty.res);
    expect(empty.state.statusCode).toBe(200);
    expect(consume).not.toHaveBeenCalled();

    // Busy: the unfiltered fallback keeps the filtered search's sort, so a cursor from page 1 still fits.
    vi.spyOn(smartSearchSemaphore, 'run').mockResolvedValue({ busy: true });
    const fallback = vi.spyOn(SegmentDocument, 'search').mockResolvedValue({ segments: [{ id: 1 }] } as never);
    const busy = makeRes();
    await searchWithComprehension(freeReq(203, 'c'), busy.res);
    expect(fallback.mock.calls[0]?.[0].sort).toEqual({ mode: 'DIFFICULTY_ASC' });
    expect((busy.state.body as { smartSearch: { busy: boolean } }).smartSearch.busy).toBe(true);
    expect(consume).not.toHaveBeenCalled();
  });

  it('handles getComprehensionCounts and getMediaComprehension including caching', async () => {
    const unauth = makeRes();
    await getComprehensionCounts(makeReq({ user: undefined }), unauth.res);
    expect(unauth.state.statusCode).toBe(401);

    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue(vocabStub);
    vi.spyOn(searchFilters, 'resolveMediaFilterIds').mockResolvedValue({});
    const countsSpy = vi
      .spyOn(SegmentDocument, 'comprehensionCounts')
      .mockResolvedValueOnce({ 0: 4, 1: 8, 2: 2, 3: 1 });

    const countsRes = makeRes();
    await getComprehensionCounts(makeReq({ body: { query: { search: '犬' } } }), countsRes.res);
    expect(countsRes.state.statusCode).toBe(200);
    expect(countsRes.state.body).toEqual({ counts: { 0: 4, 1: 8, 2: 2, 3: 1 }, cappedAt: 1000, revision: 1 });

    // Cached second call
    const countsCached = makeRes();
    await getComprehensionCounts(makeReq({ body: { query: { search: '犬' } } }), countsCached.res);
    expect(countsSpy).toHaveBeenCalledTimes(1);

    // getMediaComprehension empty input
    const emptyMedia = makeRes();
    await getMediaComprehension(makeReq({ body: { mediaPublicIds: [] } }), emptyMedia.res);
    expect(emptyMedia.state.body).toEqual({ media: {}, revision: 1 });

    // getMediaComprehension fetches missing then caches
    const qb = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getMany: vi.fn().mockResolvedValue([{ id: 50, publicId: 'media-abc' }]),
    };
    vi.spyOn(Media, 'createQueryBuilder').mockReturnValueOnce(qb as never);
    const statsSpy = vi.spyOn(SegmentDocument, 'mediaComprehensionStats').mockResolvedValueOnce(
      new Map([
        [
          50,
          {
            knownWordPct: 85,
            uniqueWordPct: 62.5,
            knownSentencePct: 70,
            i1SentencePct: 20,
            i2SentencePct: 5,
            i0Count: 70,
            i1Count: 20,
            i2Count: 5,
            totalRated: 100,
            wordCount: 400,
            uniqueWordCount: 160,
            uniqueKnownCount: 100,
            characterCount: 1500,
            avgSentenceLength: 15,
            avgDifficulty: 1800,
          },
        ],
      ]),
    );

    const mediaRes = makeRes();
    await getMediaComprehension(makeReq({ body: { mediaPublicIds: ['media-abc'] } }), mediaRes.res);
    expect(mediaRes.state.statusCode).toBe(200);
    expect((mediaRes.state.body as { media: Record<string, { i1Count: number }> }).media['media-abc']?.i1Count).toBe(
      20,
    );

    // Second call hits cache
    const mediaCached = makeRes();
    await getMediaComprehension(makeReq({ body: { mediaPublicIds: ['media-abc'] } }), mediaCached.res);
    expect(statsSpy).toHaveBeenCalledTimes(1);
  });

  it('serves per-episode comprehension for one title, cached per revision', async () => {
    const unauth = makeRes();
    await getMediaEpisodeComprehension(makeReq({ user: undefined }), unauth.res);
    expect(unauth.state.statusCode).toBe(401);

    const missing = makeRes();
    await getMediaEpisodeComprehension(makeReq({ body: {} }), missing.res);
    expect(missing.state.statusCode).toBe(400);

    vi.spyOn(quotaSvc, 'resolveUserSmartSearchAccess').mockResolvedValue({ unlimited: true });
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue({ ...vocabStub, revision: 7 });
    const qb = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValue({ id: 51, publicId: 'media-eps' }),
    };
    vi.spyOn(Media, 'createQueryBuilder').mockReturnValue(qb as never);
    const statsSpy = vi.spyOn(SegmentDocument, 'mediaEpisodeComprehensionStats').mockResolvedValueOnce(
      new Map([
        [
          1,
          {
            knownWordPct: 91.2,
            i0Count: 40,
            i1Count: 12,
            i2Count: 5,
            totalRated: 70,
            uniqueWords: 400,
            uniqueKnown: 360,
          },
        ],
        [
          2,
          {
            knownWordPct: 84,
            i0Count: 30,
            i1Count: 15,
            i2Count: 9,
            totalRated: 66,
            uniqueWords: 380,
            uniqueKnown: 300,
          },
        ],
      ]),
    );

    const first = makeRes();
    await getMediaEpisodeComprehension(makeReq({ body: { mediaPublicId: 'media-eps' } }), first.res);
    expect(first.state.statusCode).toBe(200);
    expect(first.state.body).toEqual({
      episodes: {
        '1': {
          knownWordPct: 91.2,
          i0Count: 40,
          i1Count: 12,
          i2Count: 5,
          totalRated: 70,
          uniqueWords: 400,
          uniqueKnown: 360,
        },
        '2': {
          knownWordPct: 84,
          i0Count: 30,
          i1Count: 15,
          i2Count: 9,
          totalRated: 66,
          uniqueWords: 380,
          uniqueKnown: 300,
        },
      },
      totals: { totalRated: 136, i0Count: 70, i1Count: 27, i2Count: 14 },
      revision: 7,
    });
    expect(statsSpy).toHaveBeenCalledWith(
      51,
      vocabStub.knownIds,
      vocabStub.ignoredIds,
      vocabStub.packedKnown,
      vocabStub.packedIgnored,
    );

    // Cache hit for a free reader keeps totals + episode 1 unlocked and masks episode 2's i+N counts.
    vi.spyOn(quotaSvc, 'resolveUserSmartSearchAccess').mockResolvedValueOnce({ unlimited: false });
    const cached = makeRes();
    await getMediaEpisodeComprehension(makeReq({ body: { mediaPublicId: 'media-eps' } }), cached.res);
    expect(statsSpy).toHaveBeenCalledTimes(1);
    expect(cached.state.body).toEqual({
      episodes: {
        '1': {
          knownWordPct: 91.2,
          i0Count: 40,
          i1Count: 12,
          i2Count: 5,
          totalRated: 70,
          uniqueWords: 400,
          uniqueKnown: 360,
        },
        '2': {
          knownWordPct: 84,
          i0Count: null,
          i1Count: null,
          i2Count: null,
          locked: true,
          totalRated: 66,
          uniqueWords: 380,
          uniqueKnown: 300,
        },
      },
      totals: { totalRated: 136, i0Count: 70, i1Count: 27, i2Count: 14 },
      revision: 7,
    });
  });

  it('returns no episodes for an unknown title and 503 when Smart Search is busy', async () => {
    vi.spyOn(quotaSvc, 'resolveUserSmartSearchAccess').mockResolvedValue({ unlimited: false });
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue({ ...vocabStub, revision: 8 });
    const qb = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 52, publicId: 'media-busy' }),
    };
    vi.spyOn(Media, 'createQueryBuilder').mockReturnValue(qb as never);

    const unknown = makeRes();
    await getMediaEpisodeComprehension(makeReq({ body: { mediaPublicId: 'nope' } }), unknown.res);
    expect(unknown.state.body).toEqual({
      episodes: {},
      totals: { totalRated: 0, i0Count: 0, i1Count: 0, i2Count: 0 },
      revision: 8,
    });

    vi.spyOn(smartSearchSemaphore, 'run').mockResolvedValueOnce({ busy: true } as never);
    const busy = makeRes();
    await getMediaEpisodeComprehension(makeReq({ body: { mediaPublicId: 'media-busy' } }), busy.res);
    expect(busy.state.statusCode).toBe(503);
  });
});
