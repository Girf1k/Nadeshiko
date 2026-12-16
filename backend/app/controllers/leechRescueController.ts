import type { estypes } from '@elastic/elasticsearch';
import type { Request, Response } from 'express';
import {
  CARD_HEALTH_RESCUE_WORD_BATCH_SIZE,
  isSmartSearchFilterAllowed,
} from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { readBoundedInt, readPositiveInt } from '@app/controllers/readRequestInt';
import { toSearchResponseDTO } from '@app/controllers/mappers/searchMapper';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { DEFAULT_FILTERS } from '@app/services/search/segmentDocument/searchInputs';
import {
  buildComprehensionFilterClause,
  smartSearchSemaphore,
} from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  computeComprehension,
  isCountableToken,
  tokenAttributionCacheKey,
  type AttributableToken,
} from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';
import { getCachedUserVocabulary, loadUserDetailedVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE, VOCAB_STATE_TO_NAME } from '@app/services/vocabulary/types';

type LeechFilterMode = 'all' | 'leech_tag' | 'high_lapses';

export interface LeechClipItem {
  result: {
    segment: Record<string, unknown>;
    media: Record<string, unknown>;
  };
  watchedMatch: boolean;
  matchTier: 'i1' | 'fallback';
}

export interface LeechWordItem {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
  jlpt: string | null;
  state: string;
  lapses: number;
  isLeech: boolean;
  cardCount: number;
  suspendedCount: number;
  ankiNoteId: number | null;
  clips: LeechClipItem[];
  samples?: Array<{ publicId: string; textJa: string }>;
  busy: boolean;
}

export interface LeechRescueResponse {
  total: number;
  hasAnkiSource: boolean;
  hasWatchedMedia: boolean;
  spoilerGuardEnabled: boolean;
  busy: boolean;
  items: LeechWordItem[];
}

interface WatchedMediaContext {
  watchedMediaIds: Set<number>;
  watchedInclude: Array<{ mediaId: number; mediaPublicId: string; maxEpisode?: number }>;
  spoilerMustNot: estypes.QueryDslQueryContainer[];
  spoilerGuardEnabled: boolean;
  signature: string;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 200;
const leechPageCache = new Map<string, { payload: LeechRescueResponse; expiresAt: number }>();

export function clearLeechRescueCache(): void {
  leechPageCache.clear();
}

function getCachedLeechPage(key: string): LeechRescueResponse | null {
  const hit = leechPageCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    leechPageCache.delete(key);
    return null;
  }
  leechPageCache.delete(key);
  leechPageCache.set(key, hit);
  return hit.payload;
}

function setCachedLeechPage(key: string, payload: LeechRescueResponse): void {
  leechPageCache.delete(key);
  leechPageCache.set(key, { payload, expiresAt: Date.now() + CACHE_TTL_MS });
  if (leechPageCache.size > CACHE_MAX) {
    const oldest = leechPageCache.keys().next().value;
    if (oldest !== undefined) leechPageCache.delete(oldest);
  }
}

async function loadWatchedMediaContext(userId: number): Promise<WatchedMediaContext> {
  const [progressRows, connRows] = await Promise.all([
    AppDataSource.query(
      `SELECT media_id, status, progress
         FROM "UserMediaProgress"
        WHERE user_id = $1
          AND media_id IS NOT NULL
          AND status IN ('COMPLETED', 'WATCHING', 'PAUSED', 'DROPPED')`,
      [userId],
    ) as Promise<Array<{ media_id: number; status: string; progress: number }>>,
    AppDataSource.query(`SELECT spoiler_guard_enabled FROM "TrackerConnection" WHERE user_id = $1`, [
      userId,
    ]) as Promise<Array<{ spoiler_guard_enabled: boolean }>>,
  ]);

  const spoilerGuardEnabled = connRows.some((r) => r.spoiler_guard_enabled === true);
  const watchedMediaIds = new Set<number>();
  const watchedInclude: Array<{ mediaId: number; mediaPublicId: string; maxEpisode?: number }> = [];
  const spoilerMustNot: estypes.QueryDslQueryContainer[] = [];
  const sigParts: string[] = [spoilerGuardEnabled ? 'sg1' : 'sg0'];

  // Deduplicate by media_id, preferring COMPLETED or highest progress when a user linked both AniList and MAL.
  const bestByMedia = new Map<number, { status: string; progress: number }>();
  for (const row of progressRows) {
    const mediaId = Number(row.media_id);
    if (!Number.isFinite(mediaId) || mediaId <= 0) continue;
    const progress = Math.max(0, Number(row.progress ?? 0));
    const prev = bestByMedia.get(mediaId);
    if (!prev || row.status === 'COMPLETED' || (prev.status !== 'COMPLETED' && progress > prev.progress)) {
      bestByMedia.set(mediaId, { status: row.status, progress });
    }
  }

  for (const [mediaId, info] of [...bestByMedia.entries()].sort((a, b) => a[0] - b[0])) {
    watchedMediaIds.add(mediaId);
    if (spoilerGuardEnabled && info.status === 'WATCHING') {
      if (info.progress > 0) {
        watchedInclude.push({ mediaId, mediaPublicId: String(mediaId), maxEpisode: info.progress });
        spoilerMustNot.push({
          bool: {
            must: [{ term: { mediaId } }, { range: { episode: { gt: info.progress } } }],
          },
        });
      } else {
        // 0 episodes watched: exclude the entire title from spoilers.
        spoilerMustNot.push({ term: { mediaId } });
      }
      sigParts.push(`${mediaId}:w${info.progress}`);
    } else {
      watchedInclude.push({ mediaId, mediaPublicId: String(mediaId) });
      sigParts.push(`${mediaId}:c`);
    }
  }

  return {
    watchedMediaIds,
    watchedInclude,
    spoilerMustNot,
    spoilerGuardEnabled,
    signature: sigParts.join(','),
  };
}

interface SearchHydrationCtx {
  vocab: Awaited<ReturnType<typeof getCachedUserVocabulary>>;
  watched: WatchedMediaContext;
  unlimited: boolean;
}

async function hydrateClips(
  searchResults: Awaited<ReturnType<typeof SegmentDocument.search>>,
  ctx: SearchHydrationCtx,
  matchTier: 'i1' | 'fallback',
): Promise<LeechClipItem[]> {
  if (searchResults.segments.length === 0) return [];
  const dto = toSearchResponseDTO(searchResults, ['media']);
  const mediaByPublicId = dto.includes?.media ?? {};

  type TokenizedSegment = (typeof dto.segments)[number] & {
    id?: number;
    mediaId?: number;
    textJa?: { tokens?: AttributableToken[] };
    tokens?: AttributableToken[];
  };

  const dtoSegments = dto.segments as TokenizedSegment[];
  const personalized = isSmartSearchFilterAllowed(ctx, 1);
  const pageTokens: AttributableToken[] = [];
  for (const seg of personalized ? dtoSegments : []) {
    const tokens = seg.textJa?.tokens ?? seg.tokens;
    if (Array.isArray(tokens)) {
      for (const token of tokens) pageTokens.push(token);
    }
  }

  const segmentIds = dtoSegments.map((seg) => Number(seg.id)).filter((id) => Number.isFinite(id));
  const [attributedTokens, indexedWordIds] = personalized
    ? await Promise.all([
        attributeTokensOnDemand(pageTokens),
        SegmentDocument.getIndexedWordIds(segmentIds).catch((error: unknown) => {
          logger.warn({ err: error }, 'Leech rescue: indexed wordIds lookup failed');
          return null;
        }),
      ])
    : ([new Map<string, number>(), null] as const);

  const items: LeechClipItem[] = [];
  for (const seg of dtoSegments) {
    const media = mediaByPublicId[seg.mediaPublicId];
    if (!media) continue;

    const tokens = seg.textJa?.tokens ?? seg.tokens;
    const indexedIds = indexedWordIds ? (indexedWordIds.get(Number(seg.id)) ?? null) : undefined;
    const indexedIdSet = indexedIds ? new Set(indexedIds) : null;
    const wordIdSet = new Set<number>();
    const unknownTokenIndices: number[] = [];
    const unknownTokens: Array<{ idx: number; wordId: number; word: string }> = [];
    const unknownWords: string[] = [];
    const seenUnknown = new Set<number>();

    if (personalized && Array.isArray(tokens)) {
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (!tok) continue;
        const wid = isCountableToken(tok) ? (attributedTokens.get(tokenAttributionCacheKey(tok)) ?? null) : null;
        if (wid !== null && (indexedIds === undefined || indexedIdSet?.has(wid))) {
          wordIdSet.add(wid);
          if (!ctx.vocab.ignoredSet.has(wid) && !ctx.vocab.knownSet.has(wid)) {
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

    const wordIds =
      indexedIds !== undefined
        ? (indexedIds ?? undefined)
        : wordIdSet.size > 0
          ? [...wordIdSet].sort((a, b) => a - b)
          : undefined;
    const baseComp = personalized ? computeComprehension(wordIds, ctx.vocab.knownSet, ctx.vocab.ignoredSet) : null;
    const comprehension = baseComp ? { ...baseComp, unknownTokenIndices, unknownTokens, unknownWords } : null;

    const rawMediaId = Number(seg.mediaId ?? 0);
    const watchedMatch = rawMediaId > 0 && ctx.watched.watchedMediaIds.has(rawMediaId);

    const segmentWithComp = { ...seg, comprehension } as unknown as Record<string, unknown>;
    items.push({
      result: { segment: segmentWithComp, media: media as unknown as Record<string, unknown> },
      watchedMatch,
      matchTier,
    });
  }

  return items;
}

async function fetchReplacementClipsForWord(
  headword: string,
  ctx: SearchHydrationCtx,
  options: { watchedOnly: boolean; limit: number; excludeSegmentIds?: ReadonlySet<string> },
): Promise<{ clips: LeechClipItem[]; busy: boolean }> {
  if (!headword.trim()) return { clips: [], busy: false };

  const collected: LeechClipItem[] = [];
  const seen = new Set<string>(options.excludeSegmentIds ?? []);
  // publicId is stored but not indexed. Filter by document ID before ranking so
  // later batches can reach beyond the first page of easy examples.
  const excluded: Array<{ id: number }> = seen.size
    ? await AppDataSource.query('SELECT id FROM "Segment" WHERE public_id = ANY($1)', [[...seen]])
    : [];
  const exclusions: estypes.QueryDslQueryContainer[] = excluded.length
    ? [{ bool: { must_not: [{ ids: { values: excluded.map(({ id }) => String(id)) } }] } }]
    : [];
  let busy = false;

  const pushUnique = (items: LeechClipItem[]) => {
    for (const item of items) {
      const pid = typeof item.result.segment.publicId === 'string' ? item.result.segment.publicId : '';
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      collected.push(item);
      if (collected.length >= options.limit) break;
    }
  };

  const spoilerExtra: estypes.QueryDslQueryContainer[] =
    ctx.watched.spoilerMustNot.length > 0 ? [{ bool: { must_not: ctx.watched.spoilerMustNot } }] : [];

  const runPass = async (
    extraFilters: estypes.QueryDslQueryContainer[],
    watchedPass: boolean,
    matchTier: 'i1' | 'fallback',
    useSemaphore: boolean,
  ): Promise<void> => {
    if (collected.length >= options.limit) return;
    if (watchedPass && ctx.watched.watchedInclude.length === 0) return;

    const remaining = options.limit - collected.length;
    const take = Math.min(20, Math.max(remaining * 2, remaining + collected.length));
    const request = {
      query: { search: headword, exactMatch: false },
      sort: { mode: 'DIFFICULTY_ASC' as const },
      take,
      filters: {
        ...DEFAULT_FILTERS,
        ...(watchedPass ? { media: { include: ctx.watched.watchedInclude } } : {}),
      },
      include: ['media' as const],
    };

    const exec = () =>
      SegmentDocument.searchWithFilters(
        request,
        [...extraFilters, ...exclusions],
        'strict',
        watchedPass ? undefined : ctx.watched.watchedMediaIds,
      );

    if (useSemaphore) {
      const slot = await smartSearchSemaphore.run(exec);
      if (slot.busy) {
        busy = true;
        return;
      }
      pushUnique(await hydrateClips(slot.value, ctx, matchTier));
    } else {
      pushUnique(await hydrateClips(await exec(), ctx, matchTier));
    }
  };

  if (isSmartSearchFilterAllowed(ctx, 1)) {
    const compClause = buildComprehensionFilterClause({
      knownIds: ctx.vocab.knownIds,
      ignoredIds: ctx.vocab.ignoredIds,
      packedKnown: ctx.vocab.packedKnown,
      packedIgnored: ctx.vocab.packedIgnored,
      level: 1,
      mode: 'at_most',
    });

    // Pass 1: Watched anime + i+0/i+1 comprehension filter (best possible replacement clip).
    await runPass([compClause], true, 'i1', true);

    // Pass 2: Corpus-wide i+0/i+1 (respecting spoiler guard) unless the user requested watched-only.
    if (!options.watchedOnly && !busy) {
      await runPass([compClause, ...spoilerExtra], false, 'i1', true);
    }
  }

  // Pass 3: Fallback without comprehension script filter so the reader still gets real examples.
  await runPass([], true, 'fallback', false);
  if (!options.watchedOnly) {
    await runPass(spoilerExtra, false, 'fallback', false);
  }

  return { clips: collected, busy };
}

/**
 * `GET /v1/user/vocabulary/leeches`
 * Lists Anki leech / high-lapse words sorted by severity, each paired with fresh i+0/i+1 replacement clips
 * prioritized from watched anime (honoring spoiler guard).
 */
export async function listLeechRescue(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }

  const rawFilter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
  const filter: LeechFilterMode = rawFilter === 'leech_tag' || rawFilter === 'high_lapses' ? rawFilter : 'all';
  const minLapses = readBoundedInt(req.query.minLapses, { fallback: 4, min: 1, max: 50 }) ?? 4;
  const watchedOnly = req.query.watchedOnly === 'true';
  const availabilityOnly = !watchedOnly && req.query.availabilityOnly === 'true';
  const limit = readBoundedInt(req.query.limit, { fallback: 10, min: 1, max: 20 }) ?? 10;
  const offset = readBoundedInt(req.query.offset, { fallback: 0, min: 0, max: 5000 }) ?? 0;
  const clipsPerWord = readBoundedInt(req.query.clipsPerWord, { fallback: 4, min: 1, max: 8 }) ?? 4;

  const [detailed, vocab, watched, { unlimited }] = await Promise.all([
    loadUserDetailedVocabulary(AppDataSource, user.id),
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
    loadWatchedMediaContext(user.id),
    resolveUserSmartSearchAccess(user),
  ]);

  const cacheKey = `${user.id}:${vocab.revision}:${filter}:${minLapses}:${watchedOnly ? 1 : 0}:${limit}:${offset}:${availabilityOnly ? 'samples' : clipsPerWord}:${unlimited}:${watched.signature}`;
  const cached = getCachedLeechPage(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  let hasAnkiSource = false;
  const matchingIds: number[] = [];

  for (const [wordId, entry] of detailed.entries()) {
    if (entry.contributors.some((c) => c.source === 'anki')) {
      hasAnkiSource = true;
    }
    if (entry.state === VOCAB_STATE.UNKNOWN || entry.state === VOCAB_STATE.IGNORED) continue;

    const matches =
      filter === 'leech_tag'
        ? entry.isLeech
        : filter === 'high_lapses'
          ? entry.lapses >= minLapses
          : entry.isLeech || entry.lapses >= minLapses;

    if (matches) matchingIds.push(wordId);
  }

  if (matchingIds.length === 0) {
    const emptyPayload: LeechRescueResponse = {
      total: 0,
      hasAnkiSource,
      hasWatchedMedia: watched.watchedMediaIds.size > 0,
      spoilerGuardEnabled: watched.spoilerGuardEnabled,
      busy: false,
      items: [],
    };
    setCachedLeechPage(cacheKey, emptyPayload);
    res.json(emptyPayload);
    return;
  }

  matchingIds.sort((a, b) => {
    const ea = detailed.get(a);
    const eb = detailed.get(b);
    const leechDiff = Number(Boolean(eb?.isLeech)) - Number(Boolean(ea?.isLeech));
    if (leechDiff !== 0) return leechDiff;
    const lapseDiff = (eb?.lapses ?? 0) - (ea?.lapses ?? 0);
    if (lapseDiff !== 0) return lapseDiff;
    return a - b;
  });

  const total = matchingIds.length;
  const pageIds = matchingIds.slice(offset, offset + limit);

  if (pageIds.length === 0) {
    res.json({
      total,
      hasAnkiSource,
      hasWatchedMedia: watched.watchedMediaIds.size > 0,
      spoilerGuardEnabled: watched.spoilerGuardEnabled,
      busy: false,
      items: [],
    } satisfies LeechRescueResponse);
    return;
  }

  const rows: Array<{
    word_id: number;
    headword: string | null;
    reading: string | null;
    gloss: string | null;
    rank: number | null;
    jlpt: number | null;
  }> = await AppDataSource.query(
    `SELECT w.id AS word_id,
            COALESCE(
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true ORDER BY f.idx LIMIT 1)
            ) AS headword,
            (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
            (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
            fr.rank,
            j.level AS jlpt
       FROM dict.word w
       LEFT JOIN dict.frequency fr ON fr.word_id = w.id
       LEFT JOIN dict.jlpt j ON j.word_id = w.id
      WHERE w.id = ANY($1::int[])
      ORDER BY array_position($1::int[], w.id) ASC`,
    [pageIds],
  );

  // Card Health only needs samples until a note is opened. Keep the ranked response for other callers.
  const words = [...new Set(rows.flatMap((row) => (row.headword ? [row.headword] : [])))];
  const samples = new Map<string, NonNullable<LeechWordItem['samples']> | null>();
  if (availabilityOnly) {
    const matches = await SegmentDocument.rescueExamples(words, DEFAULT_FILTERS, watched.spoilerMustNot);
    words.forEach((word, i) => {
      samples.set(word, matches[i] ?? null);
    });
  }
  const ctx: SearchHydrationCtx = { vocab, watched, unlimited };
  const items: LeechWordItem[] = new Array(rows.length);
  let anyBusy = false;
  let nextIdx = 0;

  const worker = async () => {
    while (nextIdx < rows.length) {
      const idx = nextIdx++;
      const row = rows[idx];
      if (!row) continue;
      const entry = detailed.get(row.word_id);
      const headword = row.headword ?? '';
      const { clips, busy } = availabilityOnly
        ? { clips: [], busy: samples.get(headword) === null }
        : await fetchReplacementClipsForWord(headword, ctx, { watchedOnly, limit: clipsPerWord });
      if (busy) anyBusy = true;

      items[idx] = {
        wordId: row.word_id,
        headword,
        reading: row.reading ?? null,
        gloss: row.gloss ?? '',
        rank: row.rank ?? null,
        jlpt: row.jlpt ? `N${row.jlpt}` : null,
        state: entry ? VOCAB_STATE_TO_NAME[entry.state] : 'unknown',
        lapses: entry?.lapses ?? 0,
        isLeech: entry?.isLeech ?? false,
        cardCount: entry?.cardCount ?? 0,
        suspendedCount: entry?.suspendedCount ?? 0,
        ankiNoteId: entry?.ankiNoteId ?? null,
        clips,
        ...(availabilityOnly ? { samples: samples.get(headword) ?? [] } : {}),
        busy,
      };
    }
  };

  await Promise.all([worker(), worker()]);

  const payload: LeechRescueResponse = {
    total,
    hasAnkiSource,
    hasWatchedMedia: watched.watchedMediaIds.size > 0,
    spoilerGuardEnabled: watched.spoilerGuardEnabled,
    busy: anyBusy,
    items,
  };

  if (!anyBusy) {
    setCachedLeechPage(cacheKey, payload);
  }

  res.json(payload);
}

/**
 * `POST /v1/user/vocabulary/leeches/clips`
 * Fetches additional replacement clips for a single leech word (excluding clips already shown).
 */
export async function getLeechClips(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return;
  }

  const body = (req.body ?? {}) as {
    wordId?: unknown;
    headword?: unknown;
    headwords?: unknown;
    watchedOnly?: unknown;
    limit?: unknown;
    excludeSegmentIds?: unknown;
  };

  // The rescue list sends only headwords. The browser compares examples to private Anki fields.
  if (body.headwords !== undefined) {
    if (
      !Array.isArray(body.headwords) ||
      !body.headwords.length ||
      body.headwords.length > CARD_HEALTH_RESCUE_WORD_BATCH_SIZE ||
      body.headwords.some((word) => typeof word !== 'string' || !word.trim() || word.length > 64)
    ) {
      res.status(400).json({
        code: 'INVALID_REQUEST',
        detail: `Expected 1 to ${CARD_HEALTH_RESCUE_WORD_BATCH_SIZE} headwords.`,
      });
      return;
    }
    const words = [...new Set<string>(body.headwords)];
    const { spoilerMustNot } = await loadWatchedMediaContext(user.id);
    const matches = await SegmentDocument.rescueExamples(words, DEFAULT_FILTERS, spoilerMustNot);
    const results = words.map((word, i) => ({ word, samples: matches[i] ?? [], busy: matches[i] == null }));
    res.json({ results });
    return;
  }

  const wordId = readPositiveInt(body.wordId);
  let headword = typeof body.headword === 'string' ? body.headword.trim().slice(0, 64) : '';

  if (!headword && wordId) {
    const rows = (await AppDataSource.query(
      `SELECT COALESCE(
         (SELECT f.text FROM dict.form f WHERE f.word_id = $1 AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
         (SELECT f.text FROM dict.form f WHERE f.word_id = $1 AND f.active = true ORDER BY f.idx LIMIT 1)
       ) AS headword`,
      [wordId],
    )) as Array<{ headword: string | null }>;
    headword = rows[0]?.headword ?? '';
  }

  if (!headword) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'headword or wordId is required.' });
    return;
  }

  const watchedOnly = body.watchedOnly === true;
  const limit = readBoundedInt(body.limit, { fallback: 6, min: 1, max: 12 }) ?? 6;
  const excludeSegmentIds = new Set<string>(
    Array.isArray(body.excludeSegmentIds)
      ? body.excludeSegmentIds
          .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64)
          .slice(0, 1000)
      : [],
  );

  const [vocab, watched, { unlimited }] = await Promise.all([
    getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0),
    loadWatchedMediaContext(user.id),
    resolveUserSmartSearchAccess(user),
  ]);

  const { clips, busy } = await fetchReplacementClipsForWord(
    headword,
    { vocab, watched, unlimited },
    { watchedOnly, limit, excludeSegmentIds },
  );

  res.json({ clips, busy });
}
