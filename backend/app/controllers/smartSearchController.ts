import type { Request, Response } from 'express';
import type { z } from 'zod/v4';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { s_SearchRequest } from 'generated/schemas';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { Media } from '@app/models';
import {
  computeEpisodeImpact,
  getFirstRatedEpisodeNumber,
  loadEpisodeSentenceProfiles,
} from '@app/services/media/episodeImpact';
import { type EpisodeComprehensionStats, SegmentDocument } from '@app/services/search/SegmentDocument';
import {
  buildComprehensionFilterClause,
  smartSearchSemaphore,
  type ComprehensionLevel,
  type ComprehensionMode,
} from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  computeComprehension,
  isCountableToken,
  tokenAttributionCacheKey,
  type AttributableToken,
} from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import {
  buildSmartSearchHash,
  checkSmartSearchQuota,
  consumeSmartSearchQuota,
  isComprehensionLevelAllowed,
  resolveUserSmartSearchAccess,
  type QuotaCheckResult,
} from '@app/services/vocabulary/quota';
import { toSearchResponseDTO } from './mappers/searchMapper';
import {
  clampSegmentStatus,
  isGrammarAccessLimited,
  resolveGrammarFilterSlugs,
  resolveMediaFilterIds,
  resolvePreferredMediaIds,
} from './searchFilters';

/**
 * The comprehension routes are outside the OpenAPI validator, so they parse the search part of the body with the
 * same schema as `/v1/search`: the same caps (`take` up to 50, cursor length, `preferMedia` size) and defaults.
 */
function parseSearchBody(
  raw: Record<string, unknown>,
): { success: true; data: z.infer<typeof s_SearchRequest> } | { success: false; detail: string } {
  const { comprehension: _comprehension, ...searchPart } = raw;
  const result = s_SearchRequest.safeParse(searchPart);
  if (result.success) return { success: true, data: result.data };
  const issue = result.error.issues[0];
  return { success: false, detail: issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request.' };
}

/** JSON with object keys sorted, so the same query or filters always give the same quota key. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Per-user LRU cache for `/v1/search/comprehension/counts` (never shared across users, invalidated by revision). */
const COUNTS_CACHE_MAX = 500;
const COUNTS_CACHE_TTL_MS = 60 * 1000;
const comprehensionCountsCache = new Map<
  string,
  { counts: { 0: number; 1: number; 2: number; 3: number }; expiresAt: number }
>();

function getCachedCounts(key: string): { 0: number; 1: number; 2: number; 3: number } | null {
  const hit = comprehensionCountsCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    comprehensionCountsCache.delete(key);
    return null;
  }
  comprehensionCountsCache.delete(key);
  comprehensionCountsCache.set(key, hit);
  return hit.counts;
}

function setCachedCounts(key: string, counts: { 0: number; 1: number; 2: number; 3: number }): void {
  comprehensionCountsCache.delete(key);
  comprehensionCountsCache.set(key, { counts, expiresAt: Date.now() + COUNTS_CACHE_TTL_MS });
  if (comprehensionCountsCache.size > COUNTS_CACHE_MAX) {
    const oldest = comprehensionCountsCache.keys().next().value;
    if (oldest !== undefined) comprehensionCountsCache.delete(oldest);
  }
}

/**
 * Short-lived per-user LRU response cache for switching between `Off / i+0 / i+1 / i+2 / i+3` tabs.
 * Keyed strictly by `userId:revision:...` (never shared across users, invalidated immediately on any vocab edit).
 */
const SEARCH_CACHE_MAX = 150;
const SEARCH_CACHE_TTL_MS = 30 * 1000;
const smartSearchResponseCache = new Map<string, { payload: unknown; expiresAt: number }>();

function getCachedSearchPayload(key: string): unknown | null {
  const hit = smartSearchResponseCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    smartSearchResponseCache.delete(key);
    return null;
  }
  smartSearchResponseCache.delete(key);
  smartSearchResponseCache.set(key, hit);
  return hit.payload;
}

function setCachedSearchPayload(key: string, payload: unknown): void {
  smartSearchResponseCache.delete(key);
  smartSearchResponseCache.set(key, { payload, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
  if (smartSearchResponseCache.size > SEARCH_CACHE_MAX) {
    const oldest = smartSearchResponseCache.keys().next().value;
    if (oldest !== undefined) smartSearchResponseCache.delete(oldest);
  }
}

/**
 * Internal site-only Smart Search endpoint (`POST /v1/search/comprehension`).
 * Protected by `requireSessionAuth` + `noCache` — never exposed in the public API or SDKs.
 */
export async function searchWithComprehension(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }

  const rawBody = req.body ?? {};
  const parsed = parseSearchBody(rawBody);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: parsed.detail });
    return;
  }
  // Typed like `req.body`, as before: the validated values feed the same filter helpers as the regular search.
  const body: typeof rawBody = parsed.data;
  const compReq = rawBody.comprehension as { level?: number; mode?: ComprehensionMode } | undefined;
  const hasFilter = compReq !== undefined && compReq.level !== undefined;

  const level = hasFilter ? (Number(compReq.level) as ComprehensionLevel) : undefined;
  const mode: ComprehensionMode = compReq?.mode === 'at_most' ? 'at_most' : 'exact';
  if (hasFilter && level !== 0 && level !== 1 && level !== 2 && level !== 3) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'comprehension.level must be 0, 1, 2, or 3.' });
    return;
  }

  const [access, vocab] = await Promise.all([
    resolveUserSmartSearchAccess(user),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
  ]);

  // Who skips the daily samples lives in resolveUserSmartSearchAccess (active Patreon
  // membership, an admin-assigned tier with smart-search, or an admin). Everyone else gets
  // FREE_DAILY_SMART_SEARCH_LIMIT i+N searches per UTC day.
  let sampleHash: string | null = null;
  if (hasFilter && level !== undefined && !isComprehensionLevelAllowed(access, level)) {
    sampleHash = buildSmartSearchHash({
      userId: user.id,
      queryKey: stableStringify(body.query ?? {}),
      level,
      mode,
      filtersKey: stableStringify(body.filters ?? {}),
    });
    const quota = await checkSmartSearchQuota(AppDataSource, user.id, sampleHash);
    if (!quota.allowed) {
      res.status(429).json({
        code: 'SMART_SEARCH_QUOTA_EXCEEDED',
        detail: 'Daily free i+N searches are used up. An active Patreon membership removes the limit.',
        quota,
        access,
      });
      return;
    }
  }

  const rawFilters = {
    ...(body.filters ?? {}),
    status: Array.isArray(body.filters?.status) && body.filters.status.length > 0 ? body.filters.status : ['ACTIVE'],
  };
  const filters = await resolveMediaFilterIds(
    await resolveGrammarFilterSlugs(clampSegmentStatus(rawFilters, req), req),
  );
  if (isGrammarAccessLimited(req)) {
    res.json(
      toSearchResponseDTO(
        {
          segments: [],
          includes: { media: {} },
          pagination: { hasMore: false, estimatedTotalHits: 0, estimatedTotalHitsRelation: 'EXACT', cursor: null },
        },
        body.include,
      ),
    );
    return;
  }
  // When i+N filtering is active and the reader left Sort on default Relevance, prefer complete, well-formed
  // sentences (`DIFFICULTY_ASC` puts `quality = GOOD` before fragments) so the top i+1 clips are real sentences.
  const effectiveSort =
    hasFilter && (!body.sort || body.sort.mode === 'RELEVANCE') ? { mode: 'DIFFICULTY_ASC' as const } : body.sort;
  const isCacheable = effectiveSort?.mode !== 'RANDOM';
  const responseCacheKey = isCacheable
    ? `${user.id}:${vocab.revision}:${JSON.stringify({
        q: body.query ?? null,
        f: filters,
        c: hasFilter ? { level, mode } : null,
        s: effectiveSort ?? null,
        cur: body.cursor ?? null,
        take: body.take ?? null,
        pm: body.preferMedia ?? null,
        inc: body.include ?? null,
      })}`
    : null;

  if (responseCacheKey) {
    const cachedPayload = getCachedSearchPayload(responseCacheKey);
    if (cachedPayload) {
      if (!sampleHash) {
        res.json(cachedPayload);
        return;
      }
      const quota = await checkSmartSearchQuota(AppDataSource, user.id, sampleHash);
      const cached = cachedPayload as { smartSearch?: Record<string, unknown> };
      res.json({ ...cached, smartSearch: { ...cached.smartSearch, quota } });
      return;
    }
  }

  const preferredMediaIds = await resolvePreferredMediaIds(effectiveSort, body.preferMedia);

  let smartSearchBusy = false;
  let searchResults: Awaited<ReturnType<typeof SegmentDocument.search>>;

  if (hasFilter && level !== undefined) {
    const clause = buildComprehensionFilterClause({
      knownIds: vocab.knownIds,
      ignoredIds: vocab.ignoredIds,
      packedKnown: vocab.packedKnown,
      packedIgnored: vocab.packedIgnored,
      level,
      mode,
    });
    const slot = await smartSearchSemaphore.run(() =>
      SegmentDocument.searchWithFilters(
        { ...body, sort: effectiveSort, filters },
        [clause],
        'strict',
        preferredMediaIds,
      ),
    );
    if (slot.busy) {
      smartSearchBusy = true;
      // Same sort as the filtered search, so a cursor from an earlier filtered page still fits.
      searchResults = await SegmentDocument.search(
        { ...body, sort: effectiveSort, filters },
        'strict',
        preferredMediaIds,
      );
    } else {
      searchResults = slot.value;
    }
  } else {
    searchResults = await SegmentDocument.search({ ...body, filters }, 'strict', preferredMediaIds);
  }

  // A search that finds nothing is not charged: the reader got nothing for it.
  const foundSomething = searchResults.segments.length > 0;
  let quota: QuotaCheckResult | null = null;
  if (sampleHash && !smartSearchBusy && foundSomething) {
    quota = await consumeSmartSearchQuota(AppDataSource, user.id, sampleHash);
    if (!quota.allowed) {
      res.status(429).json({
        code: 'SMART_SEARCH_QUOTA_EXCEEDED',
        detail: 'Daily free i+N searches are used up. An active Patreon membership removes the limit.',
        quota,
        access,
      });
      return;
    }
  }

  const dto = toSearchResponseDTO(searchResults, body.include);
  type TokenizedSegment = (typeof dto.segments)[number] & {
    id?: number;
    textJa?: { tokens?: AttributableToken[] };
    tokens?: AttributableToken[];
  };
  const dtoSegments = dto.segments as TokenizedSegment[];
  const pageTokens: AttributableToken[] = [];
  for (const seg of dtoSegments) {
    const tokens = seg.textJa?.tokens ?? seg.tokens;
    if (Array.isArray(tokens)) {
      for (const token of tokens) {
        pageTokens.push(token);
      }
    }
  }
  const segmentIds = dtoSegments.map((seg) => Number(seg.id)).filter((id) => Number.isFinite(id));
  const [attributedTokens, indexedWordIds] = await Promise.all([
    attributeTokensOnDemand(pageTokens),
    SegmentDocument.getIndexedWordIds(segmentIds).catch((error: unknown) => {
      logger.warn({ err: error }, 'Smart Search: indexed wordIds lookup failed, rating from live attribution');
      return null;
    }),
  ]);

  const annotatedSegments = dtoSegments.map((seg) => {
    const tokens = seg.textJa?.tokens ?? seg.tokens;
    // The count comes from the indexed `wordIds`, the ids the filter script reads, so the badge and the filter
    // agree even after a dictionary update changed live attribution. Live attribution only places the underlines.
    const indexedIds = indexedWordIds ? (indexedWordIds.get(Number(seg.id)) ?? null) : undefined;
    const indexedIdSet = indexedIds ? new Set(indexedIds) : null;
    const wordIdSet = new Set<number>();
    const unknownTokenIndices: number[] = [];
    const unknownTokens: Array<{ idx: number; wordId: number; word: string }> = [];
    const unknownWords: string[] = [];
    const seenUnknown = new Set<number>();
    if (Array.isArray(tokens)) {
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (!tok) continue;
        const wid = isCountableToken(tok) ? (attributedTokens.get(tokenAttributionCacheKey(tok)) ?? null) : null;
        if (wid !== null && (indexedIds === undefined || indexedIdSet?.has(wid))) {
          wordIdSet.add(wid);
          if (!vocab.ignoredSet.has(wid) && !vocab.knownSet.has(wid)) {
            const label = tok.d || tok.s;
            unknownTokenIndices.push(i);
            unknownTokens.push({ idx: i, wordId: wid, word: label });
            if (!seenUnknown.has(wid)) {
              seenUnknown.add(wid);
              unknownWords.push(label);
            }
          }
        }
      }
    }
    // `indexedIds === null`: indexed without `wordIds`, so the filter never returns it; it is not rated here either.
    // `undefined`: the lookup failed, so fall back to the live ids.
    const wordIds =
      indexedIds !== undefined
        ? (indexedIds ?? undefined)
        : wordIdSet.size > 0
          ? [...wordIdSet].sort((a, b) => a - b)
          : undefined;
    const baseComp = computeComprehension(wordIds, vocab.knownSet, vocab.ignoredSet);
    const comprehension = baseComp ? { ...baseComp, unknownTokenIndices, unknownTokens, unknownWords } : null;
    return { ...seg, comprehension };
  });

  const payload = {
    ...dto,
    segments: annotatedSegments,
    smartSearch: {
      busy: smartSearchBusy,
      revision: vocab.revision,
      knownCount: vocab.knownIds.length,
      access,
      ...(quota ? { quota } : {}),
    },
  };

  if (responseCacheKey && !smartSearchBusy) {
    setCachedSearchPayload(responseCacheKey, payload);
  }

  res.json(payload);
}

/** On-demand single-pass counts per class (`i+0..i+3`, capped at 1,000) for the Smart Search chip. */
export async function getComprehensionCounts(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  const rawBody = req.body ?? {};
  const parsed = parseSearchBody(rawBody);
  if (!parsed.success) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: parsed.detail });
    return;
  }
  const body: typeof rawBody = parsed.data;
  const rawFilters = {
    ...(body.filters ?? {}),
    status: Array.isArray(body.filters?.status) && body.filters.status.length > 0 ? body.filters.status : ['ACTIVE'],
  };
  const [vocab, filters] = await Promise.all([
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
    resolveGrammarFilterSlugs(clampSegmentStatus(rawFilters, req), req).then((resolved) =>
      resolveMediaFilterIds(resolved),
    ),
  ]);

  const cacheKey = `${user.id}:${vocab.revision}:${JSON.stringify({ q: body.query ?? null, f: filters })}`;
  const cachedCounts = getCachedCounts(cacheKey);
  if (cachedCounts) {
    res.json({
      counts: cachedCounts,
      cappedAt: 1000,
      revision: vocab.revision,
    });
    return;
  }

  const slot = await smartSearchSemaphore.run(() =>
    SegmentDocument.comprehensionCounts(
      { ...body, filters },
      vocab.knownIds,
      vocab.ignoredIds,
      'strict',
      vocab.packedKnown,
      vocab.packedIgnored,
    ),
  );
  if (slot.busy) {
    res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
    return;
  }

  setCachedCounts(cacheKey, slot.value);

  res.json({
    counts: slot.value,
    cappedAt: 1000,
    revision: vocab.revision,
  });
}

interface MediaCompEntry {
  mediaPublicId: string;
  knownWordPct: number;
  uniqueWordPct: number;
  knownSentencePct: number;
  i1SentencePct: number;
  i2SentencePct: number;
  i0Count: number;
  i1Count: number;
  i2Count: number;
  totalRated: number;
  wordCount: number;
  uniqueWordCount: number;
  uniqueKnownCount: number;
  characterCount: number;
  avgSentenceLength: number;
  avgDifficulty: number | null;
}

/** Per-user, per-title comprehension LRU cache (invalidated automatically when `vocabularyRevision` bumps). */
const MEDIA_COMP_CACHE_MAX = 2_000;
const MEDIA_COMP_CACHE_TTL_MS = 10 * 60 * 1000;
const mediaCompCache = new Map<string, { value: MediaCompEntry; expiresAt: number }>();

function getCachedMediaComp(key: string): MediaCompEntry | null {
  const hit = mediaCompCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    mediaCompCache.delete(key);
    return null;
  }
  mediaCompCache.delete(key);
  mediaCompCache.set(key, hit);
  return hit.value;
}

function setCachedMediaComp(key: string, value: MediaCompEntry): void {
  mediaCompCache.delete(key);
  mediaCompCache.set(key, { value, expiresAt: Date.now() + MEDIA_COMP_CACHE_TTL_MS });
  if (mediaCompCache.size > MEDIA_COMP_CACHE_MAX) {
    const oldest = mediaCompCache.keys().next().value;
    if (oldest !== undefined) mediaCompCache.delete(oldest);
  }
}

/**
 * Per-title comprehension stats (`% known words`, `% i+0`, `% i+1`, `i+1` count) for `/media` and title headers.
 * Accepts up to 60 `mediaPublicIds` per call; serves cached titles in 0 ms and computes only uncached ones in one ES pass.
 */
export async function getMediaComprehension(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  const rawIds = Array.isArray(req.body?.mediaPublicIds) ? (req.body.mediaPublicIds as unknown[]) : [];
  const publicIds = [...new Set(rawIds.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, 60);
  if (publicIds.length === 0) {
    res.json({ media: {}, revision: user.vocabularyRevision ?? 0 });
    return;
  }

  const vocab = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
  const result: Record<string, MediaCompEntry> = {};
  const missingPublicIds: string[] = [];

  for (const pid of publicIds) {
    const cached = getCachedMediaComp(`${user.id}:${vocab.revision}:${pid}`);
    if (cached) result[pid] = cached;
    else missingPublicIds.push(pid);
  }

  if (missingPublicIds.length > 0) {
    const mediaRows = await Media.createQueryBuilder('m')
      .select(['m.id', 'm.publicId'])
      .where('m.publicId IN (:...pids)', { pids: missingPublicIds })
      .getMany();

    const idToPublic = new Map<number, string>();
    for (const m of mediaRows) idToPublic.set(m.id, m.publicId);

    if (idToPublic.size > 0) {
      const slot = await smartSearchSemaphore.run(() =>
        SegmentDocument.mediaComprehensionStats(
          [...idToPublic.keys()],
          vocab.knownIds,
          vocab.ignoredIds,
          vocab.packedKnown,
          vocab.packedIgnored,
        ),
      );
      if (slot.busy) {
        res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
        return;
      }

      for (const [mid, pid] of idToPublic.entries()) {
        const stats = slot.value.get(mid) ?? {
          knownWordPct: 0,
          uniqueWordPct: 0,
          knownSentencePct: 0,
          i1SentencePct: 0,
          i2SentencePct: 0,
          i0Count: 0,
          i1Count: 0,
          i2Count: 0,
          totalRated: 0,
          wordCount: 0,
          uniqueWordCount: 0,
          uniqueKnownCount: 0,
          characterCount: 0,
          avgSentenceLength: 0,
          avgDifficulty: null,
        };
        const entry: MediaCompEntry = { mediaPublicId: pid, ...stats };
        result[pid] = entry;
        setCachedMediaComp(`${user.id}:${vocab.revision}:${pid}`, entry);
      }
    }
  }

  res.json({ media: result, revision: vocab.revision });
}

interface EpisodeComprehensionTotals {
  totalRated: number;
  i0Count: number;
  i1Count: number;
  i2Count: number;
}

type EpisodeComprehensionPayload =
  | EpisodeComprehensionStats
  | (Omit<EpisodeComprehensionStats, 'i0Count' | 'i1Count' | 'i2Count'> & {
      i0Count: null;
      i1Count: null;
      i2Count: null;
      locked: true;
    });

const EMPTY_EPISODE_TOTALS: EpisodeComprehensionTotals = { totalRated: 0, i0Count: 0, i1Count: 0, i2Count: 0 };

/**
 * Whole-title totals and the first rated episode stay free so readers can check title fit and try i+N on episode 1.
 * Later episodes keep `knownWordPct` and word counts for the episode table while redacting i+N counts until Plus.
 */
function buildEpisodeComprehensionPayload(
  episodes: Record<string, EpisodeComprehensionStats>,
  unlimited: boolean,
): { episodes: Record<string, EpisodeComprehensionPayload>; totals: EpisodeComprehensionTotals } {
  const totals: EpisodeComprehensionTotals = { totalRated: 0, i0Count: 0, i1Count: 0, i2Count: 0 };
  let firstRatedKey: string | null = null;
  let firstRatedNum = Number.POSITIVE_INFINITY;
  for (const [key, stats] of Object.entries(episodes)) {
    totals.totalRated += stats.totalRated;
    totals.i0Count += stats.i0Count;
    totals.i1Count += stats.i1Count;
    totals.i2Count += stats.i2Count;
    if (stats.totalRated > 0) {
      const num = Number(key);
      if (Number.isFinite(num) && num < firstRatedNum) {
        firstRatedNum = num;
        firstRatedKey = key;
      }
    }
  }
  if (unlimited) return { episodes, totals };
  const masked: Record<string, EpisodeComprehensionPayload> = {};
  for (const [key, stats] of Object.entries(episodes)) {
    if (stats.totalRated === 0 || key === firstRatedKey) {
      masked[key] = stats;
    } else {
      const { i0Count: _i0, i1Count: _i1, i2Count: _i2, ...rest } = stats;
      masked[key] = { ...rest, i0Count: null, i1Count: null, i2Count: null, locked: true };
    }
  }
  return { episodes: masked, totals };
}

const episodeCompCache = new Map<string, { value: Record<string, EpisodeComprehensionStats>; expiresAt: number }>();

/**
 * Per-episode comprehension for one title (`% known words`, i+0 / i+1 / i+2 counts), keyed by episode number, plus
 * whole-title totals. Cached unmasked per `(user, revision, title)` and filtered against Plus access on every read.
 */
export async function getMediaEpisodeComprehension(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  const publicId = typeof req.body?.mediaPublicId === 'string' ? req.body.mediaPublicId : '';
  if (!publicId) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'mediaPublicId is required.' });
    return;
  }

  const [access, vocab] = await Promise.all([
    resolveUserSmartSearchAccess(user),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
  ]);
  const unlimited = isSmartSearchFilterAllowed(access);
  const cacheKey = `${user.id}:${vocab.revision}:${publicId}`;
  const hit = episodeCompCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    res.json({ ...buildEpisodeComprehensionPayload(hit.value, unlimited), revision: vocab.revision });
    return;
  }

  const media = await Media.createQueryBuilder('m')
    .select(['m.id', 'm.publicId'])
    .where('m.publicId = :pid', { pid: publicId })
    .getOne();
  if (!media) {
    res.json({ episodes: {}, totals: EMPTY_EPISODE_TOTALS, revision: vocab.revision });
    return;
  }

  const slot = await smartSearchSemaphore.run(() =>
    SegmentDocument.mediaEpisodeComprehensionStats(
      media.id,
      vocab.knownIds,
      vocab.ignoredIds,
      vocab.packedKnown,
      vocab.packedIgnored,
    ),
  );
  if (slot.busy) {
    res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
    return;
  }

  const episodes: Record<string, EpisodeComprehensionStats> = {};
  for (const [episode, stats] of slot.value.entries()) episodes[String(episode)] = stats;

  episodeCompCache.delete(cacheKey);
  episodeCompCache.set(cacheKey, { value: episodes, expiresAt: Date.now() + MEDIA_COMP_CACHE_TTL_MS });
  if (episodeCompCache.size > MEDIA_COMP_CACHE_MAX) {
    const oldest = episodeCompCache.keys().next().value;
    if (oldest !== undefined) episodeCompCache.delete(oldest);
  }

  res.json({ ...buildEpisodeComprehensionPayload(episodes, unlimited), revision: vocab.revision });
}

/**
 * Greedy sentence-unlock order, projection curve (greedy vs frequency), and milestones for one episode.
 * Follows the same Opción A rule as `getMediaEpisodeComprehension`: the first rated episode is a free sample,
 * later episodes return `{ locked: true }` for free readers without loading or leaking sentence profiles.
 */
export async function getMediaEpisodeImpact(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }
  const body = req.body as { mediaPublicId?: unknown; episode?: unknown } | undefined;
  const publicId = typeof body?.mediaPublicId === 'string' ? body.mediaPublicId.trim() : '';
  const episode = typeof body?.episode === 'number' ? body.episode : Number(body?.episode);
  if (!publicId || !Number.isInteger(episode) || episode < 0) {
    res
      .status(400)
      .json({ code: 'INVALID_REQUEST', detail: 'mediaPublicId and non-negative integer episode are required.' });
    return;
  }

  const [access, vocab, media] = await Promise.all([
    resolveUserSmartSearchAccess(user),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
    Media.createQueryBuilder('m').select(['m.id', 'm.publicId']).where('m.publicId = :pid', { pid: publicId }).getOne(),
  ]);

  if (!media) {
    res.json({
      locked: false,
      isSample: false,
      totalRated: 0,
      readable: 0,
      unknownWords: 0,
      learnNext: [],
      projection: [],
      milestones: [],
      revision: vocab.revision,
    });
    return;
  }

  const unlimited = isSmartSearchFilterAllowed(access);
  let isSample = false;
  if (!unlimited) {
    const firstEpisode = await getFirstRatedEpisodeNumber(media.id);
    if (firstEpisode === null || episode !== firstEpisode) {
      res.json({ locked: true, isSample: false, revision: vocab.revision });
      return;
    }
    isSample = true;
  }

  const slot = await smartSearchSemaphore.run(() => loadEpisodeSentenceProfiles(media.id, episode));
  if (slot.busy) {
    res.status(503).json({ code: 'SMART_SEARCH_BUSY', detail: 'Smart Search is busy; try again shortly.' });
    return;
  }

  const impact = computeEpisodeImpact(slot.value, vocab.knownSet, new Set(vocab.ignoredIds));
  res.json({ locked: false, isSample, ...impact, revision: vocab.revision });
}
