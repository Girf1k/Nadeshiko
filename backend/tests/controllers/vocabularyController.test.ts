import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { PatreonConnection, Tier } from '@app/models';
import { invalidatePatreonQuotaCache, invalidateTierCache } from '@app/services/quota/effectiveQuota';
import * as wordAttributionLookup from '@app/services/search/segmentDocument/wordAttributionLookup';
import * as repoSvc from '@app/services/vocabulary/repository';
import * as ankiImportSvc from '@app/services/vocabulary/ankiImport';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import * as wordSetsSvc from '@app/services/vocabulary/wordSets';
import { EMPTY_WORD_ATTRIBUTION_LOOKUP } from '@app/services/search/segmentDocument/wordAttribution';
import {
  bulkUpsertManualMarks,
  deleteVocabularySource,
  dismissNonWordUnmatched,
  exportUserVocabulary,
  getVocabularyOverview,
  getVocabularyWordStates,
  lookupVocabularyWordStates,
  getWordSetWords,
  getAnkiImport,
  importAnkiChunk,
  importJitenVocabulary,
  importJpdbVocabulary,
  importTextVocabulary,
  importWaniKaniVocabulary,
  listUnmatchedItems,
  listUserVocabularyWords,
  listWordSets,
  resetUserVocabulary,
  searchUserVocabulary,
  updateDerivationGroups,
  updateFrequencyBootstrap,
  updateWordSetSubscription,
  upsertManualMark,
  upsertVocabularyAlias,
} from '@app/controllers/vocabularyController';

function makeRes() {
  const state = { statusCode: 200, body: undefined as unknown, headers: {} as Record<string, string> };
  const res = {
    status: vi.fn().mockImplementation((code: number) => {
      state.statusCode = code;
      return res;
    }),
    setHeader: vi.fn().mockImplementation((k: string, v: string) => {
      state.headers[k] = v;
      return res;
    }),
    json: vi.fn().mockImplementation((body: unknown) => {
      state.body = body;
      return res;
    }),
    send: vi.fn().mockImplementation((body: unknown) => {
      state.body = body;
      return res;
    }),
  };
  return { state, res: res as unknown as Response };
}

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    user: { id: 7, tierId: null, vocabularyRevision: 2 },
    params: {},
    query: {},
    body: {},
    ...overrides,
  } as unknown as Request;
}

const mergedStub = {
  knownIds: [1],
  ignoredIds: [],
  coveredIds: [],
  knownCount: 1,
  learningCount: 0,
  newCount: 0,
  ignoredCount: 0,
  revision: 3,
};

describe('vocabularyController', () => {
  afterEach(() => {
    invalidateTierCache();
    for (const id of [7, 11, 12, 13]) invalidatePatreonQuotaCache(id);
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const { state, res } = makeRes();
    await getVocabularyOverview(makeReq({ user: undefined }), res);
    expect(state.statusCode).toBe(401);
  });

  function mockOverviewQueries() {
    const query = vi.spyOn(AppDataSource, 'query');
    query.mockReset();
    query
      .mockResolvedValueOnce([
        {
          vocabulary_revision: 2,
          frequency_bootstrap_rank: 1500,
          role: 'USER',
          tier_id: null,
        },
      ])
      .mockResolvedValueOnce([
        { known_count: 100, learning_count: 5, ignored_count: 2, revision: 2, updated_at: new Date() },
      ])
      .mockResolvedValueOnce([{ source: 'anki', count: 80, updated_at: new Date('2026-01-01T00:00:00Z') }])
      .mockResolvedValueOnce([{ count: 4 }])
      .mockResolvedValueOnce([{ set_id: 1, state: 1 }])
      .mockResolvedValueOnce([{ reason: 'no_match', count: 3 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
  }

  const overviewTiers = [
    { id: 'free', displayName: 'Free', monthlyQuotaLimit: 5000, patreonTierId: null, features: [] },
    {
      id: 'plus',
      displayName: 'Seed',
      monthlyQuotaLimit: 15_000,
      patreonTierId: '22710324',
      features: ['smart-search'],
    },
    {
      id: 'pro',
      displayName: 'Flower',
      monthlyQuotaLimit: 30_000,
      patreonTierId: '28118736',
      features: ['smart-search'],
    },
    {
      id: 'max',
      displayName: 'Nadeshiko',
      monthlyQuotaLimit: 60_000,
      patreonTierId: '30077695',
      features: ['smart-search'],
    },
  ] as unknown as Tier[];

  it('returns vocabulary overview', async () => {
    vi.spyOn(wordAttributionLookup, 'loadWordAttributionLookup').mockResolvedValue(EMPTY_WORD_ATTRIBUTION_LOOKUP);
    invalidateTierCache();
    invalidatePatreonQuotaCache(7);
    vi.spyOn(Tier, 'find').mockResolvedValue(overviewTiers);
    vi.spyOn(PatreonConnection, 'findOne').mockResolvedValue(null);
    mockOverviewQueries();

    const { state, res } = makeRes();
    await getVocabularyOverview(makeReq(), res);
    expect(state.statusCode).toBe(200);
    expect(state.body).toMatchObject({
      enabled: true,
      revision: 2,
      frequencyBootstrapRank: 1500,
      counts: { known: 100, learning: 5, ignored: 2, manualMarks: 4, activeWordSets: 1 },
      access: { unlimited: false },
      quota: { remaining: 10, limit: 10, used: 0 },
    });
  });

  it('counts the common words a profile knows while no frequency level is set', async () => {
    invalidateTierCache();
    invalidatePatreonQuotaCache(7);
    vi.spyOn(Tier, 'find').mockResolvedValue(overviewTiers);
    vi.spyOn(PatreonConnection, 'findOne').mockResolvedValue(null);
    const query = vi.spyOn(AppDataSource, 'query');
    query.mockReset();
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM "User" WHERE id')) return [{ vocabulary_revision: 2, frequency_bootstrap_rank: null }];
      if (sql.includes('known_count, learning_count')) {
        return [{ known_count: 4792, learning_count: 959, ignored_count: 0, revision: 2, updated_at: new Date() }];
      }
      if (sql.includes('FROM dict.frequency f')) return [{ known: 27, total: 1000 }];
      return [];
    });

    const { state, res } = makeRes();
    await getVocabularyOverview(makeReq(), res);
    expect(state.statusCode).toBe(200);
    expect(state.body).toMatchObject({ frequencyBootstrapRank: null, commonWords: { known: 27, total: 1000 } });
  });

  it('reports i+N as unlocked when a Free account has an active paid Patreon membership', async () => {
    invalidateTierCache();
    vi.spyOn(Tier, 'find').mockResolvedValue(overviewTiers);
    const cases = [
      ['22710324', 11],
      ['28118736', 12],
      ['30077695', 13],
    ] as const;
    for (const [patreonTierId, userId] of cases) {
      invalidatePatreonQuotaCache(userId);
      vi.spyOn(PatreonConnection, 'findOne').mockResolvedValue({
        patronStatus: 'active_patron',
        entitledTierIds: [patreonTierId],
        membershipCheckedAt: new Date(),
      } as unknown as PatreonConnection);
      mockOverviewQueries();
      const { state, res } = makeRes();
      await getVocabularyOverview(
        makeReq({ user: { id: userId, tierId: 'free', role: 'USER', vocabularyRevision: 2 } as never }),
        res,
      );
      expect(state.statusCode).toBe(200);
      expect(state.body).toMatchObject({ access: { unlimited: true } });
    }
  });

  it('updates frequency bootstrap and manual marks with validation', async () => {
    const badRank = makeRes();
    await updateFrequencyBootstrap(makeReq({ body: { rank: -5 } }), badRank.res);
    expect(badRank.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'setFrequencyBootstrap').mockResolvedValueOnce(mergedStub);
    const okRank = makeRes();
    await updateFrequencyBootstrap(makeReq({ body: { rank: 2000 } }), okRank.res);
    expect(okRank.state.statusCode).toBe(200);

    const badWord = makeRes();
    await upsertManualMark(makeReq({ params: { wordId: 'abc' } }), badWord.res);
    expect(badWord.state.statusCode).toBe(400);

    const badState = makeRes();
    await upsertManualMark(makeReq({ params: { wordId: '10' }, body: { state: 'invalid' } }), badState.res);
    expect(badState.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'setManualMark').mockResolvedValueOnce(mergedStub);
    const okMark = makeRes();
    await upsertManualMark(makeReq({ params: { wordId: '10' }, body: { state: 'known' } }), okMark.res);
    expect(okMark.state.statusCode).toBe(200);
  });

  it('saves derivation groups, keeping only known keys in their fixed order', async () => {
    for (const groups of [undefined, 'honorific', ['honorific', 'nope'], [1]]) {
      const bad = makeRes();
      await updateDerivationGroups(makeReq({ body: { groups } }), bad.res);
      expect(bad.state.statusCode).toBe(400);
    }

    const save = vi.spyOn(repoSvc, 'setDerivationGroups').mockResolvedValueOnce(mergedStub);
    const ok = makeRes();
    await updateDerivationGroups(makeReq({ body: { groups: ['masuStem', 'honorific'] } }), ok.res);
    expect(ok.state.statusCode).toBe(200);
    expect(save).toHaveBeenCalledWith(expect.anything(), expect.any(Number), ['honorific', 'masuStem']);
    const body = ok.state.body as { derivationGroups: Array<{ key: string; enabled: boolean }> };
    expect(body.derivationGroups.filter((group) => group.enabled).map((group) => group.key)).toEqual([
      'honorific',
      'masuStem',
    ]);

    // An empty list turns every family off; it is not "the defaults".
    const none = vi.spyOn(repoSvc, 'setDerivationGroups').mockResolvedValueOnce(mergedStub);
    await updateDerivationGroups(makeReq({ body: { groups: [] } }), makeRes().res);
    expect(none).toHaveBeenCalledWith(expect.anything(), expect.any(Number), []);
  });

  it('lists word sets, gets word set words, and updates subscriptions', async () => {
    const ws = {
      id: 1,
      slug: 'jlpt-n5',
      name: 'JLPT N5',
      description: 'Core',
      ruleJson: null,
      wordIds: [10],
      exclusions: [],
      wordCount: 1,
      revision: 1,
      regeneratedAt: null,
    };
    const wsMap = new Map([[1, ws]]);
    vi.spyOn(wordSetsSvc, 'loadWordSetsMap').mockResolvedValue(wsMap);
    vi.spyOn(wordSetsSvc, 'ensureInitialWordSets').mockResolvedValue(undefined);
    vi.spyOn(repoSvc, 'loadUserEffectiveVocabulary').mockResolvedValue(
      new Map([[10, { state: 1, source: 'manual', observedAtMs: 1000, priority: 1 }]]),
    );
    vi.spyOn(AppDataSource, 'query')
      .mockResolvedValueOnce([{ set_id: 1, state: 1 }])
      .mockResolvedValueOnce([
        { word_id: 10, headword: '猫', reading: 'ねこ', gloss: 'cat', rank: 120, jlpt: 5, total_count: 1 },
      ]);

    const listRes = makeRes();
    await listWordSets(makeReq(), listRes.res);
    expect(listRes.state.statusCode).toBe(200);

    const missingWs = makeRes();
    await getWordSetWords(makeReq({ params: { setId: '999' } }), missingWs.res);
    expect(missingWs.state.statusCode).toBe(404);

    const wordsRes = makeRes();
    await getWordSetWords(makeReq({ params: { setId: '1' }, query: { limit: '10', offset: '0' } }), wordsRes.res);
    expect(wordsRes.state.statusCode).toBe(200);
    expect((wordsRes.state.body as { words: Array<{ state: string }> }).words[0]?.state).toBe('known');

    const badSub = makeRes();
    await updateWordSetSubscription(makeReq({ params: { setId: '1' }, body: { state: 'bad' } }), badSub.res);
    expect(badSub.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'setWordSetSubscription').mockResolvedValueOnce(mergedStub);
    const okSub = makeRes();
    await updateWordSetSubscription(makeReq({ params: { setId: '1' }, body: { state: 'known' } }), okSub.res);
    expect(okSub.state.statusCode).toBe(200);
  });

  it('handles bulk manual marks and individual source clearing', async () => {
    const badBulk = makeRes();
    await bulkUpsertManualMarks(makeReq({ body: { wordIds: [], state: 'known' } }), badBulk.res);
    expect(badBulk.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'setManualMarksBulk').mockResolvedValueOnce(mergedStub);
    const okBulk = makeRes();
    await bulkUpsertManualMarks(makeReq({ body: { wordIds: [10, 20], state: 'known' } }), okBulk.res);
    expect(okBulk.state.statusCode).toBe(200);

    const badSrc = makeRes();
    await deleteVocabularySource(makeReq({ params: { source: 'unknown_src' } }), badSrc.res);
    expect(badSrc.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'deleteSourceVocabulary').mockResolvedValueOnce(mergedStub);
    const okSrc = makeRes();
    await deleteVocabularySource(makeReq({ params: { source: 'jpdb' } }), okSrc.res);
    expect(okSrc.state.statusCode).toBe(200);
  });

  it('handles Jiten import, Anki chunk validation, unmatched list, aliases, reset, and search', async () => {
    const badJiten = makeRes();
    await importJitenVocabulary(makeReq({ body: {} }), badJiten.res);
    expect(badJiten.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'replaceSourceVocabulary').mockResolvedValueOnce(mergedStub);
    const okJiten = makeRes();
    await importJitenVocabulary(makeReq({ body: [{ wordId: 1001, state: 1 }] }), okJiten.res);
    expect(okJiten.state.statusCode).toBe(200);

    const badAnki = makeRes();
    await importAnkiChunk(makeReq({ body: { items: [] } }), badAnki.res);
    expect(badAnki.state.statusCode).toBe(400);

    vi.spyOn(AppDataSource, 'query').mockResolvedValueOnce([]);
    const unmRes = makeRes();
    await listUnmatchedItems(makeReq({ query: { limit: '10', offset: '0', reason: 'no_match' } }), unmRes.res);
    expect(unmRes.state.statusCode).toBe(200);

    const badAlias = makeRes();
    await upsertVocabularyAlias(makeReq({ body: { raw: '' } }), badAlias.res);
    expect(badAlias.state.statusCode).toBe(400);

    vi.spyOn(AppDataSource, 'query').mockResolvedValue([]);
    vi.spyOn(repoSvc, 'setManualMark').mockResolvedValueOnce(mergedStub);
    const okAlias = makeRes();
    await upsertVocabularyAlias(makeReq({ body: { raw: 'ねこ', wordId: 1001 } }), okAlias.res);
    expect(okAlias.state.statusCode).toBe(200);

    vi.spyOn(repoSvc, 'recomputeUserVocabulary').mockResolvedValueOnce(mergedStub);
    const resetRes = makeRes();
    await resetUserVocabulary(makeReq(), resetRes.res);
    expect(resetRes.state.statusCode).toBe(200);

    const emptySearch = makeRes();
    await searchUserVocabulary(makeReq({ query: { q: '' } }), emptySearch.res);
    expect(emptySearch.state.body).toEqual({ words: [] });

    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValueOnce({
      userId: 7,
      revision: 2,
      knownIds: [10],
      ignoredIds: [],
      coveredIds: [],
      knownSet: new Set([10]),
      ignoredSet: new Set(),
      packedKnown: { bits: '', minId: 0, maxId: -1, overflow: [10] },
      packedIgnored: { bits: '', minId: 0, maxId: -1, overflow: [] },
    });
    vi.spyOn(AppDataSource, 'query').mockResolvedValueOnce([
      { word_id: 10, headword: '猫', reading: 'ねこ', gloss: 'cat', rank: 100 },
    ]);
    const searchRes = makeRes();
    await searchUserVocabulary(makeReq({ query: { q: '猫' } }), searchRes.res);
    expect(searchRes.state.statusCode).toBe(200);
  });

  it('stages chunked Anki uploads with 202, reports their status, and keeps the one-request upload working', async () => {
    const staged = {
      importId: 41,
      status: 'reading' as const,
      chunkTotal: 3,
      chunksReceived: 1,
      totalItems: 1,
      matched: 0,
      ambiguous: 0,
      unmatched: 0,
      skipped: 0,
      durationMs: null,
      error: null,
    };
    const stage = vi.spyOn(ankiImportSvc, 'stageAnkiChunk').mockResolvedValueOnce(staged);
    const chunk = makeRes();
    await importAnkiChunk(
      makeReq({
        body: {
          chunkIndex: 0,
          chunkTotal: 3,
          items: [{ noteId: 1, rawWord: '猫', intervalDays: 0, reps: 0, extra: 'dropped' }],
          config: { decksQuery: 'deck:Mining', matureIntervalDays: 21 },
        },
      }),
      chunk.res,
    );
    expect(chunk.state.statusCode).toBe(202);
    expect(chunk.state.body).toEqual(staged);
    expect(stage).toHaveBeenCalledWith(expect.anything(), 7, {
      importId: undefined,
      chunkIndex: 0,
      chunkTotal: 3,
      items: [expect.not.objectContaining({ extra: expect.anything() })],
      config: expect.objectContaining({ decksQuery: 'deck:Mining', matureIntervalDays: 21 }),
      replace: true,
    });

    vi.spyOn(ankiImportSvc, 'stageAnkiChunk').mockRejectedValueOnce(
      new ankiImportSvc.AnkiImportError(409, 'IMPORT_CLOSED', 'Import is failed.'),
    );
    const closed = makeRes();
    await importAnkiChunk(
      makeReq({ body: { importId: 41, chunkIndex: 1, chunkTotal: 3, items: [{ noteId: 2, rawWord: '犬' }] } }),
      closed.res,
    );
    expect(closed.state.statusCode).toBe(409);

    const tooBig = makeRes();
    await importAnkiChunk(
      makeReq({
        body: {
          chunkIndex: 0,
          chunkTotal: 1,
          items: Array.from({ length: ankiImportSvc.MAX_ANKI_CHUNK_ITEMS + 1 }, (_, i) => ({
            noteId: i,
            rawWord: 'x',
          })),
        },
      }),
      tooBig.res,
    );
    expect(tooBig.state.statusCode).toBe(400);

    vi.spyOn(ankiImportSvc, 'getAnkiImportStatus').mockResolvedValueOnce(null);
    const missing = makeRes();
    await getAnkiImport(makeReq({ params: { importId: '41' } }), missing.res);
    expect(missing.state.statusCode).toBe(404);
    vi.spyOn(ankiImportSvc, 'getAnkiImportStatus').mockResolvedValueOnce({ ...staged, status: 'applied' });
    const found = makeRes();
    await getAnkiImport(makeReq({ params: { importId: '41' } }), found.res);
    expect(found.state.body).toMatchObject({ importId: 41, status: 'applied' });

    // Older browsers send one chunk without `chunkTotal` and wait for the result.
    const apply = vi.spyOn(ankiImportSvc, 'applyAnkiImport').mockResolvedValueOnce({
      result: { matched: [], ambiguous: [], unmatched: [], skipped: 0 },
      merged: { ...mergedStub, revision: 4 },
    });
    const legacy = makeRes();
    await importAnkiChunk(makeReq({ body: { items: [{ noteId: 1, rawWord: '猫' }], replace: false } }), legacy.res);
    expect(legacy.state.statusCode).toBe(200);
    expect(legacy.state.body).toMatchObject({ source: 'anki', revision: 4, counts: { new: 0 } });
    expect(apply).toHaveBeenCalledWith(
      expect.anything(),
      7,
      expect.any(Array),
      expect.objectContaining({ replace: false }),
    );
  });

  it('marks a mined word `new` only when the reader has no state for it', async () => {
    const setMark = vi.spyOn(repoSvc, 'setManualMark').mockResolvedValue({ ...mergedStub, revision: 9 });
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue({
      userId: 7,
      revision: 2,
      knownIds: [],
      ignoredIds: [],
      coveredIds: [12],
      knownSet: new Set([12]),
      ignoredSet: new Set(),
      packedKnown: { bits: '', minId: 0, maxId: -1, overflow: [12] },
      packedIgnored: { bits: '', minId: 0, maxId: -1, overflow: [] },
    });
    vi.spyOn(repoSvc, 'loadUserEffectiveVocabulary').mockResolvedValue(
      new Map([[10, { state: VOCAB_STATE.LEARNING, source: 'anki', observedAtMs: 1, priority: 2 }]]) as Awaited<
        ReturnType<typeof repoSvc.loadUserEffectiveVocabulary>
      >,
    );

    const learning = makeRes();
    await upsertManualMark(
      makeReq({ params: { wordId: '10' }, body: { state: 'new', onlyIfUnknown: true } }),
      learning.res,
    );
    expect(learning.state.body).toMatchObject({ wordId: 10, state: 'learning', applied: false });

    const covered = makeRes();
    await upsertManualMark(
      makeReq({ params: { wordId: '12' }, body: { state: 'new', onlyIfUnknown: true } }),
      covered.res,
    );
    expect(covered.state.body).toMatchObject({ state: 'covered', applied: false });
    expect(setMark).not.toHaveBeenCalled();

    const fresh = makeRes();
    await upsertManualMark(
      makeReq({ params: { wordId: '11' }, body: { state: 'new', onlyIfUnknown: true } }),
      fresh.res,
    );
    expect(fresh.state.body).toMatchObject({ wordId: 11, state: 'new', applied: true, revision: 9 });
    expect(setMark).toHaveBeenCalledWith(expect.anything(), 7, 11, VOCAB_STATE.NEW);
  });

  it('lists and exports user vocabulary words with state, leech, source, and format filters', async () => {
    const detailedMap = new Map([
      [
        10,
        {
          state: 1 as const,
          source: 'anki',
          observedAtMs: 1000,
          priority: 1,
          lapses: 6,
          isLeech: true,
          cardCount: 2,
          suspendedCount: 1,
          wordSetName: null,
          contributors: [
            { source: 'anki', state: 'known' as const },
            { source: 'word_set', state: 'known' as const, wordSetSlug: 'jlpt-n5' },
          ],
        },
      ],
      [
        11,
        {
          state: 2 as const,
          source: 'manual',
          observedAtMs: 2000,
          priority: 1,
          lapses: 0,
          wordSetName: null,
          contributors: [{ source: 'manual', state: 'learning' as const }],
        },
      ],
    ]);
    vi.spyOn(repoSvc, 'loadUserDetailedVocabulary').mockResolvedValue(detailedMap as never);
    vi.spyOn(AppDataSource, 'query').mockResolvedValue([
      { word_id: 10, headword: '猫', reading: 'ねこ', gloss: 'cat', rank: 100, jlpt: 5, total_count: 1 },
    ]);

    const leechesRes = makeRes();
    await listUserVocabularyWords(
      makeReq({ query: { state: 'leeches', source: 'word_set:jlpt-n5', q: '猫', sort: 'default' } }),
      leechesRes.res,
    );
    expect(leechesRes.state.statusCode).toBe(200);
    expect((leechesRes.state.body as { total: number }).total).toBe(1);

    const emptyRes = makeRes();
    await listUserVocabularyWords(makeReq({ query: { state: 'ignored', source: 'jpdb' } }), emptyRes.res);
    expect(emptyRes.state.body).toEqual({ total: 0, words: [] });

    const effectiveMap = new Map([
      [10, { state: 1 as const, source: 'anki', observedAtMs: 1000, priority: 1 }],
      [11, { state: 2 as const, source: 'manual', observedAtMs: 2000, priority: 1 }],
    ]);
    vi.spyOn(repoSvc, 'loadUserEffectiveVocabulary').mockResolvedValue(effectiveMap as never);

    const jsonExport = makeRes();
    await exportUserVocabulary(makeReq({ query: { format: 'json', state: 'known' } }), jsonExport.res);
    expect(jsonExport.state.statusCode).toBe(200);
    expect((jsonExport.state.body as { words: unknown[] }).words).toHaveLength(1);

    vi.spyOn(AppDataSource, 'query').mockResolvedValueOnce([{ headword: '猫' }, { headword: '犬' }]);
    const txtExport = makeRes();
    await exportUserVocabulary(makeReq({ query: { format: 'txt', state: 'all' } }), txtExport.res);
    expect(txtExport.state.body).toBe('猫\n犬');
  });

  it('imports text, JPDB, and WaniKani vocabulary and dismisses non-word unmatched items', async () => {
    const lookup = {
      ...EMPTY_WORD_ATTRIBUTION_LOOKUP,
      bySurface: new Map([
        ['猫', [10]],
        ['犬', [11]],
      ]),
    };
    vi.spyOn(wordAttributionLookup, 'loadWordAttributionLookup').mockResolvedValue(lookup);
    vi.spyOn(repoSvc, 'replaceSourceVocabulary').mockResolvedValue(mergedStub);

    // importTextVocabulary validation + merge with existing
    const badText = makeRes();
    await importTextVocabulary(makeReq({ body: { text: '   ' } }), badText.res);
    expect(badText.state.statusCode).toBe(400);

    vi.spyOn(AppDataSource, 'query')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ word_ids: [11], states: [1], observed_at: ['1000'] }]);
    const okText = makeRes();
    await importTextVocabulary(makeReq({ body: { text: '猫\n', state: 'known', replace: false } }), okText.res);
    expect(okText.state.statusCode).toBe(200);

    // importJpdbVocabulary validation + API + reviewsJson merge
    const badJpdb = makeRes();
    await importJpdbVocabulary(makeReq({ body: {} }), badJpdb.res);
    expect(badJpdb.state.statusCode).toBe(400);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('list-user-decks')) {
        return { ok: true, status: 200, json: async () => ({ decks: [[1]] }) } as unknown as globalThis.Response;
      }
      if (url.includes('deck/list-vocabulary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ vocabulary: [[100, 1]] }),
        } as unknown as globalThis.Response;
      }
      if (url.includes('lookup-vocabulary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ vocabulary_info: [['猫', 'ねこ', ['known']]] }),
        } as unknown as globalThis.Response;
      }
      if (url.includes('wanikani.com/v2/assignments')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            pages: { next_url: null },
            data: [{ data: { subject_id: 50, srs_stage: 6, passed_at: '2026-01-01T00:00:00Z' } }],
          }),
        } as unknown as globalThis.Response;
      }
      if (url.includes('wanikani.com/v2/subjects')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: 50, data: { characters: '犬', readings: [{ reading: 'いぬ', primary: true }] } }],
          }),
        } as unknown as globalThis.Response;
      }
      return { ok: false, status: 500, json: async () => ({}) } as unknown as globalThis.Response;
    });

    vi.spyOn(AppDataSource, 'query').mockResolvedValueOnce([]);
    const okJpdb = makeRes();
    await importJpdbVocabulary(
      makeReq({ body: { apiKey: 'jpdb-key', reviewsJson: { cards_vocabulary_jp_en: [] } } }),
      okJpdb.res,
    );
    expect(okJpdb.state.statusCode).toBe(200);

    // importWaniKaniVocabulary validation + success
    const badWk = makeRes();
    await importWaniKaniVocabulary(makeReq({ body: { apiKey: '' } }), badWk.res);
    expect(badWk.state.statusCode).toBe(400);

    vi.spyOn(AppDataSource, 'query').mockResolvedValueOnce([]);
    const okWk = makeRes();
    await importWaniKaniVocabulary(makeReq({ body: { apiKey: 'wk-key', minKnownStage: 5 } }), okWk.res);
    expect(okWk.state.statusCode).toBe(200);
    fetchSpy.mockRestore();

    // dismissNonWordUnmatched
    vi.spyOn(AppDataSource, 'query')
      .mockResolvedValueOnce([{ raw: '123' }, { raw: '???' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const dismissRes = makeRes();
    await dismissNonWordUnmatched(makeReq(), dismissRes.res);
    expect(dismissRes.state.body).toEqual({ dismissed: 2 });

    // bulkUpsertManualMarks (validation + success)
    const badBulk = makeRes();
    await bulkUpsertManualMarks(makeReq({ body: { wordIds: [], state: 'known' } }), badBulk.res);
    expect(badBulk.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'setManualMarksBulk').mockResolvedValueOnce(mergedStub);
    const okBulk = makeRes();
    await bulkUpsertManualMarks(makeReq({ body: { wordIds: [10, 11], state: 'known' } }), okBulk.res);
    expect(okBulk.state.statusCode).toBe(200);

    // deleteVocabularySource (validation + success)
    const badDel = makeRes();
    await deleteVocabularySource(makeReq({ params: { source: 'invalid' } }), badDel.res);
    expect(badDel.state.statusCode).toBe(400);

    vi.spyOn(repoSvc, 'deleteSourceVocabulary').mockResolvedValueOnce(mergedStub);
    const okDel = makeRes();
    await deleteVocabularySource(makeReq({ params: { source: 'jpdb' } }), okDel.res);
    expect(okDel.state.statusCode).toBe(200);

    // JPDB & WaniKani upstream 401/500 error branches
    const errFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) } as unknown as globalThis.Response)
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) } as unknown as globalThis.Response);

    const jpdbErr = makeRes();
    await importJpdbVocabulary(makeReq({ body: { apiKey: 'bad-key' } }), jpdbErr.res);
    expect(jpdbErr.state.statusCode).toBe(400);

    const wkErr = makeRes();
    await importWaniKaniVocabulary(makeReq({ body: { apiKey: 'bad-key' } }), wkErr.res);
    expect(wkErr.state.statusCode).toBe(502);
    errFetch.mockRestore();
  });
});

describe('getVocabularyWordStates', () => {
  it('returns each word state, covered words and whether a manual mark decides it', async () => {
    vi.spyOn(repoSvc, 'loadUserDetailedVocabulary').mockResolvedValue(
      new Map([
        [1, { state: 1, contributors: [{ source: 'anki' }] }],
        [2, { state: 2, contributors: [{ source: 'manual' }, { source: 'anki' }] }],
      ]) as never,
    );
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue({ coveredIds: [3] } as never);

    const { state, res } = makeRes();
    await getVocabularyWordStates(makeReq({ query: { ids: '1,2,3,4' } as never }), res);
    expect(state.statusCode).toBe(200);
    expect(state.body).toEqual({
      states: {
        1: { state: 'known', manual: false },
        2: { state: 'learning', manual: true },
        3: { state: 'covered', manual: false },
        4: { state: 'unknown', manual: false },
      },
    });
  });

  it.each(['', 'abc', '0', Array.from({ length: 51 }, (_, i) => i + 1).join(',')])('rejects ids %#', async (ids) => {
    const { state, res } = makeRes();
    await getVocabularyWordStates(makeReq({ query: { ids } as never }), res);
    expect(state.statusCode).toBe(400);
  });
});

describe('lookupVocabularyWordStates', () => {
  it('splits words into known (covered ones too), ignored and on an Anki card, leaving the rest out', async () => {
    vi.spyOn(repoSvc, 'loadUserDetailedVocabulary').mockResolvedValue(
      new Map([
        [3, { state: VOCAB_STATE.LEARNING, contributors: [{ source: 'anki' }] }],
        [4, { state: VOCAB_STATE.NEW, contributors: [{ source: 'anki' }] }],
        [5, { state: VOCAB_STATE.UNKNOWN, contributors: [{ source: 'manual' }] }],
      ]) as never,
    );
    vi.spyOn(repoSvc, 'getCachedUserVocabulary').mockResolvedValue({
      revision: 9,
      knownSet: new Set([1, 6]),
      ignoredSet: new Set([2]),
    } as never);

    const { state, res } = makeRes();
    await lookupVocabularyWordStates(makeReq({ body: { ids: [1, 2, 3, 4, 5, 6, 7, 1] } }), res);
    expect(state.statusCode).toBe(200);
    expect(state.body).toEqual({ known: [1, 6], ignored: [2], learning: [3, 4], revision: 9 });
  });

  it.each([undefined, [], ['1'], [0], [1.5], Array.from({ length: 5001 }, (_, i) => i + 1)])(
    'rejects ids %#',
    async (ids) => {
      const { state, res } = makeRes();
      await lookupVocabularyWordStates(makeReq({ body: { ids } }), res);
      expect(state.statusCode).toBe(400);
    },
  );

  it('asks for a session', async () => {
    const { state, res } = makeRes();
    await lookupVocabularyWordStates(makeReq({ user: undefined, body: { ids: [1] } }), res);
    expect(state.statusCode).toBe(401);
  });
});
