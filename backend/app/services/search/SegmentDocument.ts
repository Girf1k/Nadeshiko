import { createHash } from 'node:crypto';
import type { estypes } from '@elastic/elasticsearch';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { Media, SegmentStatus } from '@app/models';
import { InvalidRequestError } from '@app/errors';
import { logger } from '@config/log';
import { Cache, createCacheNamespace } from '@lib/cache';
import { decodeKeysetCursor } from '@lib/cursor';
import { excludedSearchLanguages } from '@lib/searchLanguages';
import type {
  SearchResponseOutput,
  SearchMultipleResponseOutput,
  SearchStatsResponseOutput,
} from 'generated/outputTypes';

import { getUnhandledReports } from '@app/services/reports/reportedContent';
import { SegmentQuery, type MatchMode, type QueryParserMode } from './segmentDocument/SegmentQuery';
import { SegmentResponse } from './segmentDocument/SegmentResponse';
import { isQuerySyntaxError, isSuccessfulMsearchItem, withSafeQueryFallback } from './segmentDocument/errors';
import {
  buildRound,
  decodeVarietyCursor,
  encodeRestCursor,
  encodeRoundsCursor,
  indexAfterCursor,
  shouldDiversify,
  VARIETY_MAX_GROUPS,
  type RoundEntry,
  type VarietyBlock,
  type VarietyCursor,
} from './segmentDocument/variety';
import {
  resolveSearchFilters,
  type ResolvedFilters,
  type SearchRequestInput,
  type SearchStatsRequestInput,
} from './segmentDocument/searchInputs';
import {
  buildComprehensionCountsAgg,
  buildMediaComprehensionAgg,
  type PackedWordIdSet,
} from './segmentDocument/comprehensionFilter';
import { loadSegmentGrammarSpans, mergeHighlightSpans } from './segmentDocument/grammarLookup';
import type { SlimToken } from '@app/models/Segment';

/** One episode's comprehension for a reader: `% known words` and the i+0 / i+1 / i+2 sentence counts. */
export interface EpisodeComprehensionStats {
  knownWordPct: number;
  i0Count: number;
  i1Count: number;
  i2Count: number;
  totalRated: number;
  /** Distinct words the episode says, ignored ones left out, and how many of them the reader knows. */
  uniqueWords: number;
  uniqueKnown: number;
}

export interface SegmentDocumentShape {
  uuid: string;
  publicId: string;
  position: number;
  status: string;
  startTimeMs: number;
  endTimeMs: number;
  durationMs: number;
  textJa: string;
  characterCount: number;
  textEs: string;
  textEsMt: boolean;
  textEn: string;
  textEnMt: boolean;
  contentRating: string;
  storage: string;
  hashedId: string;
  category: string;
  episode: number;
  externalVideoId?: string | null;
  mediaId: number;
  storageBasePath: string;
  tokens?: SlimToken[];
  /** A later copy of a recurring opening/ending/recap line; search leaves these out. See `recurringLines.ts`. */
  recurringRepeat?: boolean;
  /** Estimated vocabulary and grammar difficulty, 0–4030; absent when the segment has no content word. See `difficulty.ts`. */
  difficulty?: number;
  /** 0 for a full sentence of ordinary length, 1 for a very short, very long or stuttered one, 2 for a fragment
   * (one word, or cut off mid-sentence); absent without tokens. The first key of the difficulty sorts. A number so
   * its sort value and the keyset cursor stay plain integers. See `sentenceQuality` in `difficulty.ts`. */
  quality?: 0 | 1 | 2;
  /** Distinct sorted JMdict word ids of the segment's countable tokens (`doc_values` only, unindexed). Absent when
   * the segment has no tokens or no countable JMdict words. See `wordAttribution.ts`. */
  wordIds?: number[];
  /** Distinct sorted slugs of searchable grammar points matching this segment. Indexed as `keyword` so search can
   * filter by one or more grammar points with AND semantics. */
  grammarPoints?: string[];
  /** Grammar occurrence bound to its lexical host, encoded as slug:dictionary-form. */
  grammarWordKeys?: string[];
}

export interface ReindexMediaItem {
  mediaId: number;
  episodes?: number[];
}

type SearchStatisticsOutput = Pick<SearchStatsResponseOutput, 'media' | 'categories' | 'includes'>;

/** Split large id lists into clauses within Elasticsearch limits but keep one search, preserving global ordering and
 * pagination. */
const SEARCH_IN_IDS_CHUNK_SIZE = 1000;

/**
 * Leaves out later copies of recurring opening/ending/recap lines (see `recurringLines.ts`), from the flag the
 * indexer copies into each document -- one cached filter clause, no Postgres lookup and no re-query.
 *
 * Applied only to the reader view: ACTIVE segments only, and no episode-level scope, where a reader looking at one
 * episode should see its opening too.
 */
const HIDE_RECURRING_REPEATS: estypes.QueryDslQueryContainer = { term: { recurringRepeat: true } };

function hidesRecurringRepeats(filters: ResolvedFilters): boolean {
  return (
    filters.status?.length === 1 &&
    filters.status[0] === SegmentStatus.ACTIVE &&
    !filters.media?.include?.some((item) => item.episodes && item.episodes.length > 0)
  );
}

/**
 * What the reader view leaves out beyond the request's filters: reported sentences and recurring repeats. Shared by
 * the search and the word-alert counts. Kept apart from the hidden-media `must_not`, whose length other code reads.
 */
async function readerViewExclusions(filters: ResolvedFilters): Promise<estypes.QueryDslQueryContainer[]> {
  // Reports change the query; the result is cached, so normal requests pay only a lookup.
  const reports = await getUnhandledReports();
  return [
    ...(reports.segmentIds.size > 0 ? [buildIdsFilter([...reports.segmentIds])] : []),
    ...(hidesRecurringRepeats(filters) ? [HIDE_RECURRING_REPEATS] : []),
  ];
}

export class SegmentDocument {
  /** Cap this unbounded, large stats cache to bound heap use; the frontend should avoid making crawler requests for
   * a panel they cannot render. */
  static readonly SEARCH_STATS_CACHE = createCacheNamespace('searchStats', 250);

  /** Round lists per query (see `loadRounds`), so every page of one search reads the same list. Shared by every
   * reader, since stars do not change the list. An entry is at most `2 * VARIETY_MAX_GROUPS` small objects, and most
   * are a few dozen. */
  static readonly VARIETY_ROUNDS_CACHE = createCacheNamespace('searchVarietyRounds', 256);

  static async search(
    request: SearchRequestInput,
    parserMode: QueryParserMode = 'strict',
    preferredMediaIds?: ReadonlySet<number>,
  ): Promise<SearchResponseOutput> {
    return SegmentDocument.executeSearch(request, parserMode, [], preferredMediaIds);
  }

  /** Internal site search with extra filter clauses (e.g. Smart Search comprehension script filter).
   * Bypasses the shared variety rounds cache so per-user queries are never shared across accounts. */
  static async searchWithFilters(
    request: SearchRequestInput,
    extraFilters: estypes.QueryDslQueryContainer[],
    parserMode: QueryParserMode = 'strict',
    preferredMediaIds?: ReadonlySet<number>,
  ): Promise<SearchResponseOutput> {
    return SegmentDocument.executeSearch(request, parserMode, extraFilters, preferredMediaIds);
  }

  /** Sample alternatives for a page in one multi-search. Only the open editor and its next card
   * need ranked, highlighted clips, vocabulary attribution and media URLs. */
  static async rescueExamples(
    words: string[],
    filters: ResolvedFilters,
    spoilerMustNot: estypes.QueryDslQueryContainer[],
  ): Promise<Array<Array<{ publicId: string; textJa: string }> | null>> {
    if (!words.length) return [];
    const exclusions = [...(await readerViewExclusions(filters)), ...spoilerMustNot];
    const [response, media] = await Promise.all([
      client.msearch({
        index: INDEX_NAME,
        searches: words.flatMap((word) => [
          {},
          {
            size: 4,
            track_total_hits: false,
            sort: ['_doc'],
            _source: ['publicId', 'textJa', 'mediaId'],
            query: wordMatchQuery(word, 'WORD', filters, 'strict', [], exclusions),
          },
        ]),
      }),
      Media.getMediaInfoMap(),
    ]);
    return words.map((_, i) => {
      const item = response.responses[i];
      if (!isSuccessfulMsearchItem(item) || item.timed_out || item._shards?.failed) return null;
      return item.hits.hits.flatMap((hit) => {
        const source = hit._source as Pick<SegmentDocumentShape, 'publicId' | 'textJa' | 'mediaId'> | undefined;
        if (!source?.publicId || !source.textJa || !media.results.has(source.mediaId)) return [];
        return [{ publicId: source.publicId, textJa: source.textJa }];
      });
    });
  }

  /** The indexed `wordIds` of the given segments: the same ids the comprehension script reads, so a badge built from
   * them always agrees with the filter. A segment indexed without `wordIds` is left out of the map. */
  static async getIndexedWordIds(segmentIds: readonly number[]): Promise<Map<number, number[]>> {
    const result = new Map<number, number[]>();
    if (segmentIds.length === 0) return result;
    const response = await client.search<{ wordIds?: number[] }>({
      index: INDEX_NAME,
      size: segmentIds.length,
      query: { ids: { values: segmentIds.map(String) } },
      _source: ['wordIds'],
    });
    for (const hit of response.hits.hits) {
      const wordIds = hit._source?.wordIds;
      if (Array.isArray(wordIds) && wordIds.length > 0) result.set(Number(hit._id), wordIds);
    }
    return result;
  }

  /** Single-pass i+0..i+3 counts aggregation for the Smart Search chip (on demand, capped). */
  static async comprehensionCounts(
    request: SearchRequestInput,
    knownIds: readonly number[],
    ignoredIds: readonly number[] = [],
    parserMode: QueryParserMode = 'strict',
    packedKnown?: PackedWordIdSet,
    packedIgnored?: PackedWordIdSet,
  ): Promise<{ 0: number; 1: number; 2: number; 3: number }> {
    const filters = resolveSearchFilters(request.filters);
    const excludedLanguages = excludedSearchLanguages(filters.languages);
    const { must } = SegmentQuery.buildSearchMust({ query: request.query, filters }, parserMode, excludedLanguages);
    const { filter, must_not } = SegmentQuery.buildCommonFilters(filters);
    const coreQuery: estypes.QueryDslQueryContainer = {
      bool: {
        filter,
        must,
        must_not: [...must_not, ...(await readerViewExclusions(filters))],
      },
    };

    const res = await client.search({
      index: INDEX_NAME,
      size: 0,
      track_total_hits: false,
      // Counts are displayed capped at 1,000 per class (`1k+`); bounding shard evaluation keeps even
      // empty/high-frequency queries sub-15 ms on 1.6M+ segments.
      terminate_after: 20_000,
      query: coreQuery,
      aggs: {
        classes: buildComprehensionCountsAgg(knownIds, ignoredIds, packedKnown, packedIgnored),
      },
    });

    const buckets = ((res.aggregations?.classes as { buckets?: Array<{ key: number | string; doc_count: number }> })
      ?.buckets ?? []) as Array<{ key: number | string; doc_count: number }>;
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0 };
    for (const b of buckets) {
      const k = Number(b.key);
      if (k === 0 || k === 1 || k === 2 || k === 3) {
        counts[k] = Math.min(1000, b.doc_count);
      }
    }
    return counts;
  }

  /**
   * Single-pass per-title comprehension & volume stats (`% known words`, `% unique known`, `% i+0`, `% i+1`,
   * `wordCount`, `uniqueWordCount`, `characterCount`, `avgSentenceLength`, `avgDifficulty`) for a batch of media IDs.
   */
  static async mediaComprehensionStats(
    mediaIds: readonly number[],
    knownIds: readonly number[],
    ignoredIds: readonly number[] = [],
    packedKnown?: PackedWordIdSet,
    packedIgnored?: PackedWordIdSet,
  ): Promise<
    Map<
      number,
      {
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
    >
  > {
    const out = new Map<
      number,
      {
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
    >();
    if (mediaIds.length === 0) return out;

    const res = await client.search({
      index: INDEX_NAME,
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [{ term: { status: 'ACTIVE' } }, { terms: { mediaId: [...mediaIds] } }],
          must_not: [HIDE_RECURRING_REPEATS],
        },
      },
      aggs: {
        by_media: {
          terms: { field: 'mediaId', size: mediaIds.length },
          aggs: {
            stats: buildMediaComprehensionAgg(knownIds, ignoredIds, packedKnown, packedIgnored),
            char_sum: { sum: { field: 'characterCount' } },
            char_avg: { avg: { field: 'characterCount' } },
            diff_avg: { avg: { field: 'difficulty' } },
          },
        },
      },
    });

    const buckets = ((
      res.aggregations?.by_media as {
        buckets?: Array<{
          key: number | string;
          stats?: { value?: number[] };
          char_sum?: { value?: number | null };
          char_avg?: { value?: number | null };
          diff_avg?: { value?: number | null };
        }>;
      }
    )?.buckets ?? []) as Array<{
      key: number | string;
      stats?: { value?: number[] };
      char_sum?: { value?: number | null };
      char_avg?: { value?: number | null };
      diff_avg?: { value?: number | null };
    }>;

    for (const b of buckets) {
      const mid = Number(b.key);
      const v = b.stats?.value;
      if (!Array.isArray(v) || v.length < 5) continue;
      const i0Count = Number(v[0] ?? 0);
      const i1Count = Number(v[1] ?? 0);
      const totalRated = Number(v[2] ?? 0);
      const knownWords = Number(v[3] ?? 0);
      const totalWords = Number(v[4] ?? 0);
      const i2Count = Number(v[5] ?? 0);
      const uniqueKnownCount = Number(v[6] ?? 0);
      const uniqueWordCount = Number(v[7] ?? 0);
      const charSum = Number(b.char_sum?.value ?? 0);
      const charAvg = Number(b.char_avg?.value ?? 0);
      const diffAvg = typeof b.diff_avg?.value === 'number' ? Math.round(b.diff_avg.value) : null;
      out.set(mid, {
        knownWordPct: totalWords > 0 ? Math.round((knownWords / totalWords) * 1000) / 10 : 0,
        uniqueWordPct: uniqueWordCount > 0 ? Math.round((uniqueKnownCount / uniqueWordCount) * 1000) / 10 : 0,
        knownSentencePct: totalRated > 0 ? Math.round((i0Count / totalRated) * 100) : 0,
        i1SentencePct: totalRated > 0 ? Math.round((i1Count / totalRated) * 100) : 0,
        i2SentencePct: totalRated > 0 ? Math.round((i2Count / totalRated) * 100) : 0,
        i0Count,
        i1Count,
        i2Count,
        totalRated,
        wordCount: totalWords,
        uniqueWordCount,
        uniqueKnownCount,
        characterCount: Math.round(charSum),
        avgSentenceLength: Math.round(charAvg * 10) / 10,
        avgDifficulty: diffAvg,
      });
    }
    return out;
  }

  /**
   * Per-episode comprehension (`% known words`, i+0 / i+1 / i+2 counts) for one title, in one ES pass. Same filters and
   * repeats rule as {@link mediaComprehensionStats}, so the episodes add up to the title.
   */
  static async mediaEpisodeComprehensionStats(
    mediaId: number,
    knownIds: readonly number[],
    ignoredIds: readonly number[] = [],
    packedKnown?: PackedWordIdSet,
    packedIgnored?: PackedWordIdSet,
  ): Promise<Map<number, EpisodeComprehensionStats>> {
    const out = new Map<number, EpisodeComprehensionStats>();

    const res = await client.search({
      index: INDEX_NAME,
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [{ term: { status: 'ACTIVE' } }, { term: { mediaId } }],
          must_not: [HIDE_RECURRING_REPEATS],
        },
      },
      aggs: {
        by_episode: {
          terms: { field: 'episode', size: 5000 },
          aggs: { stats: buildMediaComprehensionAgg(knownIds, ignoredIds, packedKnown, packedIgnored) },
        },
      },
    });

    const buckets = ((res.aggregations?.by_episode as { buckets?: unknown[] } | undefined)?.buckets ?? []) as Array<{
      key: number | string;
      stats?: { value?: number[] };
    }>;

    for (const b of buckets) {
      const v = b.stats?.value;
      if (!Array.isArray(v) || v.length < 5) continue;
      const totalRated = Number(v[2] ?? 0);
      if (totalRated <= 0) continue;
      const knownWords = Number(v[3] ?? 0);
      const totalWords = Number(v[4] ?? 0);
      out.set(Number(b.key), {
        knownWordPct: totalWords > 0 ? Math.round((knownWords / totalWords) * 1000) / 10 : 0,
        i0Count: Number(v[0] ?? 0),
        i1Count: Number(v[1] ?? 0),
        i2Count: Number(v[5] ?? 0),
        totalRated,
        uniqueWords: Number(v[7] ?? 0),
        uniqueKnown: Number(v[6] ?? 0),
      });
    }
    return out;
  }

  static async searchInIds(
    segmentIds: number[],
    request: SearchRequestInput,
    parserMode: QueryParserMode = 'strict',
  ): Promise<SearchResponseOutput> {
    if (segmentIds.length === 0) {
      return {
        segments: [],
        includes: { media: {} },
        pagination: {
          hasMore: false,
          estimatedTotalHits: 0,
          estimatedTotalHitsRelation: 'EXACT',
          cursor: null,
        },
      };
    }

    return SegmentDocument.executeSearch(request, parserMode, [buildIdsFilter(segmentIds)]);
  }

  private static async executeSearch(
    request: SearchRequestInput,
    parserMode: QueryParserMode,
    extraFilters: estypes.QueryDslQueryContainer[] = [],
    preferredMediaIds?: ReadonlySet<number>,
  ): Promise<SearchResponseOutput> {
    const filters = resolveSearchFilters(request.filters);

    const excludedLanguages = excludedSearchLanguages(filters.languages);
    const { must, isMatchAll, hasQuery } = SegmentQuery.buildSearchMust(
      { query: request.query, filters },
      parserMode,
      excludedLanguages,
    );

    const { filter, must_not } = SegmentQuery.buildCommonFilters(filters);
    const { sort, randomScoreQuery } = SegmentQuery.buildSortAndRandomScore(request, filters, isMatchAll);
    // Rounds by title for the default order -- see ./segmentDocument/variety. Only on the public search (not
    // `searchInIds`, which pages a collection), and not for a keyset cursor issued before rounds existed, which
    // keeps paging in the order it started in.
    const sortLength = (Array.isArray(sort) ? sort : [sort]).length;
    const varietyCursor =
      extraFilters.length === 0 && shouldDiversify(request, filters, hasQuery)
        ? decodeVarietyCursor(request.cursor, sortLength)
        : 'keyset';
    const searchAfter =
      varietyCursor === 'keyset' ? decodeKeysetCursor<estypes.FieldValue[]>(request.cursor) : undefined;

    if (searchAfter && searchAfter.length > 0) {
      const sortArray = Array.isArray(sort) ? sort : [sort];
      if (searchAfter.length !== sortArray.length) {
        throw new InvalidRequestError(
          `Cursor length mismatch: expected ${sortArray.length} values but got ${searchAfter.length}. ` +
            `The cursor must match the current sort configuration.`,
        );
      }
    }

    if (
      randomScoreQuery?.function_score &&
      !Array.isArray(randomScoreQuery.function_score) &&
      (isMatchAll || hasQuery)
    ) {
      const lastQuery = must.pop();
      if (lastQuery) {
        randomScoreQuery.function_score.query = lastQuery;
        must.push(randomScoreQuery);
      }
    }

    // `number_of_fragments: 0` returns the whole field. A fragment of a long sentence can start mid-text, and the
    // site maps `<em>` offsets onto the tokens, so a trimmed start shifted the mark onto another word.
    const highlightFields: Record<string, estypes.SearchHighlightField> = {
      textJa: {
        matched_fields: ['textJa', 'textJa.kana', 'textJa.baseform', 'textJa.normalized'],
        type: 'fvh',
        number_of_fragments: 0,
      },
    };
    if (!excludedLanguages.includes('EN')) {
      highlightFields.textEn = { matched_fields: ['textEn', 'textEn.exact'], type: 'fvh', number_of_fragments: 0 };
    }
    if (!excludedLanguages.includes('ES')) {
      highlightFields.textEs = { matched_fields: ['textEs', 'textEs.exact'], type: 'fvh', number_of_fragments: 0 };
    }

    // Reports exclude sentences (in `readerViewExclusions`) and demote titles (below); both read the same cached list.
    const reports = await getUnhandledReports();
    const coreQuery: estypes.QueryDslQueryContainer = {
      bool: {
        filter: [...filter, ...extraFilters],
        must,
        must_not: [...must_not, ...(await readerViewExclusions(filters))],
      },
    };
    // Plain order: reports demote titles and the reader's stars give a small boost.
    const baseQuery = SegmentQuery.applyMediaScoreWeights(coreQuery, {
      demoted: reports.mediaWeights,
      preferred: preferredMediaIds,
    });
    // Rounds: stars decide the block a title falls in, not its score, so the
    // query (and the cached round list) is the same for every reader.
    const sharedQuery = SegmentQuery.applyMediaScoreWeights(coreQuery, { demoted: reports.mediaWeights });

    const mediaInfo = Media.getMediaInfoMap();

    return withSafeQueryFallback(
      async () => {
        /** One keyset page in plain sort order, narrowed by `restrict`. Recurring repeats are already out of `query`. */
        const keysetPage = async (
          query: estypes.QueryDslQueryContainer,
          size: number,
          after: estypes.FieldValue[] | undefined,
          restrict: KeysetRestriction = {},
        ) => {
          const exclusions = restrict.excludedIds ?? [];
          const mustNot = [...(restrict.mustNot ?? []), ...(exclusions.length > 0 ? [buildIdsFilter(exclusions)] : [])];
          const narrowing = restrict.filter ?? [];
          return client.search({
            size,
            sort,
            index: INDEX_NAME,
            highlight: { fields: highlightFields },
            query:
              mustNot.length === 0 && narrowing.length === 0
                ? query
                : { bool: { must: [query], filter: narrowing, must_not: mustNot } },
            search_after: after,
          });
        };

        /**
         * Mark the matched grammar on sentences the query did not already mark -- a grammar-only search. Where the
         * query matched, its word stays the only highlight: the first `<em>` is what the Anki note lookup reads as
         * "the word", and a grammar span next to it would fuse into one (`<em>食べてもいい</em>`).
         */
        const attachGrammarHighlights = async (response: SearchResponseOutput): Promise<SearchResponseOutput> => {
          const grammarSlugs = filters.grammar;
          if (!grammarSlugs || grammarSlugs.length === 0) return response;
          const unmarked = response.segments.filter((seg) => !seg.textJa.highlight);
          if (unmarked.length === 0) return response;

          const spansByPublicId = await loadSegmentGrammarSpans(
            unmarked.map((seg) => seg.publicId),
            grammarSlugs,
          );
          if (spansByPublicId.size === 0) return response;

          return {
            ...response,
            segments: response.segments.map((seg) => {
              const spans = seg.textJa.highlight ? undefined : spansByPublicId.get(seg.publicId);
              if (!spans || spans.length === 0) return seg;
              return {
                ...seg,
                textJa: {
                  ...seg.textJa,
                  highlight: mergeHighlightSpans(seg.textJa.content, null, spans),
                },
              };
            }),
          };
        };

        const plainPage = async () => {
          const [finalResponse, mediaResult] = await Promise.all([
            keysetPage(baseQuery, request.take, searchAfter),
            mediaInfo,
          ]);
          return attachGrammarHighlights(
            SegmentResponse.buildSearch(finalResponse as estypes.SearchResponse, mediaResult),
          );
        };

        if (varietyCursor === 'keyset') return plainPage();

        return attachGrammarHighlights(
          await varietyPage({
            take: request.take,
            cursor: varietyCursor,
            query: sharedQuery,
            favorites: preferredMediaIds ?? new Set(),
            sort,
            highlightFields,
            keysetPage: (size, after, restrict) => keysetPage(sharedQuery, size, after, restrict),
            plainPage,
            mediaInfo,
          }),
        );
      },
      () => SegmentDocument.executeSearch(request, 'safe', extraFilters, preferredMediaIds),
      {
        parserMode,
        hasQuery,
        warnContext: { search: request.query?.search },
        warnMessage: 'Invalid query syntax; retrying search with safe query parser',
      },
    );
  }

  static async searchStats(
    request: SearchStatsRequestInput,
    parserMode: QueryParserMode = 'strict',
  ): Promise<SearchStatsResponseOutput> {
    const filters = resolveSearchFilters(request.filters);

    const { must, hasQuery } = SegmentQuery.buildSearchMust(
      { query: request.query, filters },
      parserMode,
      excludedSearchLanguages(filters.languages),
    );
    const mediaInfo = Media.getMediaInfoMap();

    return withSafeQueryFallback(
      () => querySearchStatisticsWithMustQueries({ ...request, filters }, must, mediaInfo, parserMode),
      () => SegmentDocument.searchStats(request, 'safe'),
      {
        parserMode,
        hasQuery,
        warnContext: { search: request.query?.search },
        warnMessage: 'Invalid query syntax; retrying search stats with safe query parser',
      },
    );
  }

  static async wordsMatched(
    words: string[],
    matchMode: MatchMode,
    filters?: ResolvedFilters,
    parserMode: QueryParserMode = 'strict',
  ): Promise<SearchMultipleResponseOutput> {
    const { filter, must_not } = filters
      ? SegmentQuery.buildCommonFilters(filters)
      : { filter: [] as estypes.QueryDslQueryContainer[], must_not: [] as estypes.QueryDslQueryContainer[] };

    const hasHiddenMediaExclusion = must_not.length > 0;

    const searches: estypes.MsearchRequestItem[] = words.flatMap((word) => {
      const baseQuery = SegmentQuery.buildTermQuery(
        word,
        matchMode,
        parserMode,
        excludedSearchLanguages(filters?.languages),
      );
      const filteredBody: estypes.MsearchRequestItem = {
        size: 0,
        track_total_hits: true,
        query: { bool: { must: [baseQuery], filter, must_not } },
        aggs: { group_by_media_id: { terms: { field: 'mediaId' } } },
      };
      if (!hasHiddenMediaExclusion) {
        return [{}, filteredBody];
      }
      const unfilteredBody: estypes.MsearchRequestItem = {
        size: 0,
        track_total_hits: true,
        query: { bool: { must: [baseQuery], filter } },
      };
      return [{}, filteredBody, {}, unfilteredBody];
    });

    return withSafeQueryFallback(
      async () => {
        const esResponse = await client.msearch({ index: INDEX_NAME, searches });
        const mediaMapData = await Media.getMediaInfoMap();
        return SegmentResponse.buildWordsMatched(words, esResponse, mediaMapData, hasHiddenMediaExclusion);
      },
      () => SegmentDocument.wordsMatched(words, matchMode, filters, 'safe'),
      {
        parserMode,
        warnContext: { wordsCount: words.length },
        warnMessage: 'Invalid query syntax in word match; retrying with safe query parser',
      },
    );
  }

  static async wordsCoverageCount(
    words: string[],
    filters?: ResolvedFilters,
    parserMode: QueryParserMode = 'strict',
  ): Promise<Map<string, number>> {
    const { filter, must_not } = filters
      ? SegmentQuery.buildCommonFilters(filters)
      : { filter: [] as estypes.QueryDslQueryContainer[], must_not: [] as estypes.QueryDslQueryContainer[] };

    const searches: estypes.MsearchRequestItem[] = words.flatMap((word) => {
      const baseQuery = SegmentQuery.buildMultiLanguage(
        word,
        false,
        parserMode,
        excludedSearchLanguages(filters?.languages),
      );
      return [
        {},
        {
          size: 0,
          track_total_hits: true,
          query: { bool: { must: [baseQuery], filter, must_not } },
        },
      ];
    });

    return withSafeQueryFallback(
      async () => {
        const esResponse = await client.msearch({ index: INDEX_NAME, searches });
        const result = new Map<string, number>();
        for (const [i, word] of words.entries()) {
          const response = esResponse.responses[i] as estypes.SearchResponseBody;
          const total = response.hits?.total as estypes.SearchTotalHits | undefined;
          result.set(word, total?.value ?? 0);
        }
        return result;
      },
      () => SegmentDocument.wordsCoverageCount(words, filters, 'safe'),
      {
        parserMode,
        warnContext: { wordsCount: words.length },
        warnMessage: 'Invalid query syntax in coverage count; retrying with safe query parser',
      },
    );
  }

  /**
   * The bool query a word search runs, without scoring or sorting: the request's filters plus the reader-view
   * exclusions `executeSearch` applies. Word alerts (task 52) count and sample with it, so "the word appeared" means
   * "the reader's search now returns something".
   */
  static async buildWordMatchQuery(
    word: string,
    matchMode: MatchMode,
    filters: ResolvedFilters,
    parserMode: QueryParserMode = 'strict',
    extraFilters: estypes.QueryDslQueryContainer[] = [],
  ): Promise<estypes.QueryDslQueryContainer> {
    return wordMatchQuery(word, matchMode, filters, parserMode, extraFilters, await readerViewExclusions(filters));
  }

  /**
   * How many sentences a word search returns, for several words under one filter set, in one `_msearch`. A word the
   * strict parser cannot read is counted again with the safe one; null where neither could count it.
   */
  static async countWordMatches(
    words: ReadonlyArray<{ query: string; matchMode: MatchMode }>,
    filters: ResolvedFilters,
    parserMode: QueryParserMode = 'strict',
  ): Promise<Array<number | null>> {
    if (words.length === 0) return [];
    // Built once for the batch: the reported-id list is the same for every word.
    const exclusions = await readerViewExclusions(filters);
    const response = await client.msearch({
      index: INDEX_NAME,
      searches: words.flatMap((word) => [
        {},
        {
          size: 0,
          track_total_hits: true,
          query: wordMatchQuery(word.query, word.matchMode, filters, parserMode, [], exclusions),
        },
      ]),
    });
    const counts = response.responses.map((item) => {
      if (!isSuccessfulMsearchItem(item)) return null;
      const total = item.hits?.total;
      return typeof total === 'number' ? total : (total?.value ?? 0);
    });
    if (parserMode === 'safe' || counts.every((count) => count !== null)) return counts;

    const retry = words.filter((_, i) => counts[i] === null);
    const retried = await SegmentDocument.countWordMatches(retry, filters, 'safe');
    let next = 0;
    return counts.map((count) => (count === null ? (retried[next++] ?? null) : count));
  }
}

function wordMatchQuery(
  word: string,
  matchMode: MatchMode,
  filters: ResolvedFilters,
  parserMode: QueryParserMode,
  extraFilters: estypes.QueryDslQueryContainer[],
  exclusions: estypes.QueryDslQueryContainer[],
): estypes.QueryDslQueryContainer {
  const { filter, must_not } = SegmentQuery.buildCommonFilters(filters);
  return {
    bool: {
      must: [SegmentQuery.buildTermQuery(word, matchMode, parserMode, excludedSearchLanguages(filters.languages))],
      filter: [...filter, ...extraFilters],
      must_not: [...must_not, ...exclusions],
    },
  };
}

const VARIETY_ROUNDS_TTL_MS = 10 * 60 * 1000;

type RoundList = { entries: RoundEntry[]; total: estypes.SearchHitsMetadata['total'] };

/** Narrowing for one keyset page: sentences to leave out, and the block's title filter. */
type KeysetRestriction = {
  excludedIds?: Array<number | string>;
  filter?: estypes.QueryDslQueryContainer[];
  mustNot?: estypes.QueryDslQueryContainer[];
};

/** Concurrent requests for the same round share one computation instead of each running the collapse. */
const roundsInFlight = new Map<string, Promise<RoundList>>();

/**
 * One round: the best sentence of every title not already placed by an earlier round, from a single collapse query.
 *
 * No inner hits. A collapse keeps each title's top hit in the same single pass as an ordinary search, where inner
 * hits run one sub-search per title -- hundreds for a common word, which made the first page of a word like 私
 * seconds slower on staging. Round 2 is the same query with round 1's sentences excluded, and is only computed when a
 * reader pages that far: for a word in two hundred titles, round 1 alone is several pages.
 *
 * Recurring opening/ending lines are already out of `query` (the `recurringRepeat` flag), so every round, like every
 * page, is answered by Elasticsearch alone.
 */
async function loadRound(
  query: estypes.QueryDslQueryContainer,
  sort: estypes.Sort,
  round: 1 | 2,
  placed: RoundEntry[] = [],
): Promise<RoundList> {
  const roundQuery: estypes.QueryDslQueryContainer =
    placed.length > 0
      ? { bool: { must: [query], must_not: [buildIdsFilter(placed.map((entry) => entry.id))] } }
      : query;
  const cacheKey = createHash('sha1').update(JSON.stringify({ roundQuery, sort, round })).digest('hex');
  const cached = Cache.get<RoundList>(SegmentDocument.VARIETY_ROUNDS_CACHE, cacheKey);
  if (cached) return cached;
  const pending = roundsInFlight.get(cacheKey);
  if (pending) return pending;

  const computation = (async () => {
    const collapsed = await client.search({
      index: INDEX_NAME,
      size: VARIETY_MAX_GROUPS,
      sort,
      query: roundQuery,
      collapse: { field: 'mediaId' },
      // Doc values, not `_source`: a round needs only the title, and reading two thousand sources would be the
      // slowest part of an otherwise cheap query.
      docvalue_fields: ['mediaId'],
      _source: false,
      // Only round 1's total is reported.
      track_total_hits: round === 1 ? undefined : false,
    });

    const result: RoundList = { entries: buildRound(collapsed, round), total: collapsed.hits.total };
    Cache.set(SegmentDocument.VARIETY_ROUNDS_CACHE, cacheKey, result, VARIETY_ROUNDS_TTL_MS);
    return result;
  })();

  roundsInFlight.set(cacheKey, computation);
  try {
    return await computation;
  } finally {
    roundsInFlight.delete(cacheKey);
  }
}

/**
 * One page of a relevance search served in rounds by title (see ./segmentDocument/variety).
 *
 * The page walks a fixed sequence of stages -- for the starred block, round 1, round 2, then the rest of its
 * sentences; then the same three for every other title -- picking up where the cursor left off and crossing into the
 * next stage mid-page when one runs out. Rest stages are the ordinary keyset search with every round sentence
 * excluded, so nothing is shown twice.
 */
async function varietyPage(args: {
  take: number;
  cursor: VarietyCursor | undefined;
  query: estypes.QueryDslQueryContainer;
  favorites: ReadonlySet<number>;
  sort: estypes.Sort;
  highlightFields: Record<string, estypes.SearchHighlightField>;
  keysetPage: (
    size: number,
    after: estypes.FieldValue[] | undefined,
    restrict?: KeysetRestriction,
  ) => Promise<estypes.SearchResponse<unknown>>;
  /** The plain order, for a first page whose rounds could not be computed. */
  plainPage: () => Promise<SearchResponseOutput>;
  mediaInfo: ReturnType<typeof Media.getMediaInfoMap>;
}): Promise<SearchResponseOutput> {
  const { take, cursor, query, favorites, sort, highlightFields, keysetPage, mediaInfo } = args;

  let round1: RoundList;
  try {
    round1 = await loadRound(query, sort, 1);
  } catch (error) {
    // Rounds are an enhancement. If Elasticsearch cannot compute them (a timeout, a breaker), a first page falls back
    // to the plain order -- its keyset cursor keeps the rest of that search plain too. Mid-scroll there is no plain
    // page to fall back to without repeating what was shown, and a query syntax error must reach the safe-parser retry.
    if (cursor || isQuerySyntaxError(error)) throw error;
    logger.warn({ error }, 'Search rounds failed; serving the plain relevance order');
    return args.plainPage();
  }
  let round2: RoundList | undefined;
  const loadRound2 = async () => {
    // Every title with a match has a round-1 entry, so an empty round 1 means there is nothing left for round 2.
    round2 ??=
      round1.entries.length === 0
        ? { entries: [], total: round1.total }
        : await loadRound(query, sort, 2, round1.entries);
    return round2;
  };

  const favoriteIds = [...favorites];
  const blocks: VarietyBlock[] = favoriteIds.length > 0 ? ['fav', 'all'] : ['all'];
  type Stage = { block: VarietyBlock; phase: 'rounds'; round: 1 | 2 } | { block: VarietyBlock; phase: 'rest' };
  const stages: Stage[] = blocks.flatMap((block): Stage[] => [
    { block, phase: 'rounds', round: 1 },
    { block, phase: 'rounds', round: 2 },
    { block, phase: 'rest' },
  ]);
  const inBlock = (block: VarietyBlock, mediaId: number) =>
    block === 'fav' ? favorites.has(mediaId) : !favorites.has(mediaId);
  const restrictFor = (block: VarietyBlock): KeysetRestriction => {
    if (block === 'fav') return { filter: [{ terms: { mediaId: favoriteIds } }] };
    return favoriteIds.length > 0 ? { mustNot: [{ terms: { mediaId: favoriteIds } }] } : {};
  };

  // Resume at the cursor's stage. A starred-block cursor from a reader who has since unstarred everything resumes at
  // the start of the shared block rather than failing.
  const matchesCursor = (stage: Stage, c: VarietyCursor) =>
    stage.block === c.block &&
    stage.phase === c.phase &&
    (stage.phase === 'rest' || (c.phase === 'rounds' && stage.round === c.round));
  let stageIndex = cursor ? stages.findIndex((stage) => matchesCursor(stage, cursor)) : 0;
  let stageCursor: VarietyCursor | undefined = cursor;
  if (stageIndex === -1) {
    stageIndex = stages.findIndex((stage) => stage.block === 'all');
    stageCursor = undefined;
  }

  type Piece = { entry: RoundEntry } | { hit: estypes.SearchHit<unknown> };
  const pieces: Piece[] = [];
  let remaining = take;
  let nextCursor: string | undefined;

  while (remaining > 0 && stageIndex < stages.length) {
    const stage = stages[stageIndex];
    if (!stage) break;

    if (stage.phase === 'rounds') {
      const list = stage.round === 1 ? round1 : await loadRound2();
      const entries = list.entries.filter((entry) => inBlock(stage.block, entry.mediaId));
      const start = stageCursor?.phase === 'rounds' ? indexAfterCursor(entries, stageCursor, sort) : 0;
      const slice = entries.slice(start, start + remaining);
      for (const entry of slice) pieces.push({ entry });
      remaining -= slice.length;
      const last = slice.at(-1);
      if (remaining === 0 && last) {
        nextCursor = encodeRoundsCursor(stage.block, last);
        break;
      }
    } else {
      const placed = [...round1.entries, ...(await loadRound2()).entries].map((entry) => entry.id);
      const after = stageCursor?.phase === 'rest' ? (stageCursor.after ?? undefined) : undefined;
      const response = await keysetPage(remaining, after, { ...restrictFor(stage.block), excludedIds: placed });
      const hits = response.hits.hits;
      for (const hit of hits) pieces.push({ hit });
      const last = hits.at(-1);
      // A full page may have more behind it in this stage; a short one means the stage is done.
      if (hits.length === remaining && last?.sort) {
        nextCursor = encodeRestCursor(stage.block, last.sort as estypes.FieldValue[]);
        remaining = 0;
        break;
      }
      remaining -= hits.length;
    }

    stageIndex++;
    stageCursor = undefined;
  }

  const roundEntries = pieces.flatMap((piece) => ('entry' in piece ? [piece.entry] : []));
  const [roundsResponse, mediaResult] = await Promise.all([
    roundEntries.length > 0
      ? client.search({
          index: INDEX_NAME,
          size: roundEntries.length,
          sort,
          highlight: { fields: highlightFields },
          query: { bool: { must: [query], filter: [buildIdsFilter(roundEntries.map((entry) => entry.id))] } },
        })
      : null,
    mediaInfo,
  ]);
  const roundHitsById = new Map((roundsResponse?.hits.hits ?? []).map((hit) => [hit._id, hit]));
  const hits = pieces.flatMap((piece) => {
    if ('hit' in piece) return [piece.hit];
    const hit = roundHitsById.get(piece.entry.id);
    return hit ? [hit] : [];
  });

  const combined = { hits: { total: round1.total, hits } } as estypes.SearchResponse;
  const { segments, mediaMap } = SegmentResponse.buildSearchResultSegments(combined, mediaResult);
  return {
    segments,
    includes: { media: mediaMap },
    pagination: SegmentResponse.buildPagination(combined, nextCursor),
  };
}

function buildIdsFilter(segmentIds: Array<number | string>): estypes.QueryDslQueryContainer {
  const values = segmentIds.map(String);
  if (values.length <= SEARCH_IN_IDS_CHUNK_SIZE) {
    return { ids: { values } };
  }

  const should: estypes.QueryDslQueryContainer[] = [];
  for (let offset = 0; offset < values.length; offset += SEARCH_IN_IDS_CHUNK_SIZE) {
    should.push({ ids: { values: values.slice(offset, offset + SEARCH_IN_IDS_CHUNK_SIZE) } });
  }

  // `minimum_should_match` is 1 by default for a bool with no other clause, but this sits
  // inside a `filter` array where the default has moved before; say it outright.
  return { bool: { should, minimum_should_match: 1 } };
}

async function querySearchStatisticsWithMustQueries(
  request: { query?: SearchStatsRequestInput['query']; filters: ResolvedFilters },
  mustQueries: estypes.QueryDslQueryContainer[],
  mediaInfoPromise: Promise<Awaited<ReturnType<typeof Media.getMediaInfoMap>>>,
  parserMode: QueryParserMode,
): Promise<SearchStatisticsOutput> {
  const cacheKey = SegmentQuery.buildSearchStatsCacheKey(request, parserMode);
  const cached = Cache.get<SearchStatisticsOutput>(SegmentDocument.SEARCH_STATS_CACHE, cacheKey);
  if (cached) {
    return cached;
  }

  const { filter: filterForMediaStatistics, must_not } = SegmentQuery.buildCommonFilters(request.filters);
  const { filter: filterForCategoryStats } = SegmentQuery.buildCommonFilters({
    ...request.filters,
    // Category counts power the All escape hatch: retain hidden-media exclusions but lift the selected title/category,
    // even when it has no matches.
    category: [],
    media: request.filters.media?.exclude ? { exclude: request.filters.media.exclude } : undefined,
  });

  // When hidden media is excluded, add one category-only sub-search for `realCount`; a visible media needs no redundant
  // unfiltered sub-search.
  const hasHiddenMediaExclusion = must_not.length > 0;
  // Counted the way search returns them: recurring opening/ending repeats are left out of the counts too, so a
  // title's count matches what filtering to it shows. Kept apart from `must_not`, whose length means hidden media.
  const recurringRepeats = hidesRecurringRepeats(request.filters) ? [HIDE_RECURRING_REPEATS] : [];

  const searches: estypes.MsearchRequestItem[] = [
    {},
    {
      size: 0,
      query: {
        bool: {
          filter: filterForMediaStatistics,
          must: [...mustQueries],
          must_not: [...must_not, ...recurringRepeats],
        },
      },
      aggs: {
        group_by_media_id: {
          terms: { field: 'mediaId', size: 10000 },
          aggs: { group_by_episode: { terms: { field: 'episode', size: 10000 } } },
        },
      },
    },
    {},
    {
      size: 0,
      query: {
        bool: { filter: filterForCategoryStats, must: [...mustQueries], must_not: [...must_not, ...recurringRepeats] },
      },
      aggs: { group_by_category: { terms: { field: 'category', size: 10 } } },
    },
  ];

  if (hasHiddenMediaExclusion) {
    searches.push(
      {},
      {
        size: 0,
        query: { bool: { filter: filterForCategoryStats, must: [...mustQueries], must_not: recurringRepeats } },
        aggs: { group_by_category: { terms: { field: 'category', size: 10 } } },
      },
    );
  }

  const [esResponse, mediaInfoResponse] = await Promise.all([
    client.msearch({ index: INDEX_NAME, searches }),
    mediaInfoPromise,
  ]);

  const esMediaStatsResult = esResponse.responses[0] as estypes.SearchResponseBody;
  const esCategoryResult = esResponse.responses[1] as estypes.SearchResponseBody;
  const esCategoryStatsRealResult = hasHiddenMediaExclusion
    ? (esResponse.responses[2] as estypes.SearchResponseBody)
    : null;

  const { stats, mediaMap } = SegmentResponse.buildStatistics(esMediaStatsResult, mediaInfoResponse);

  const result = {
    media: stats,
    categories: SegmentResponse.buildCategoryStatistics(esCategoryResult, esCategoryStatsRealResult),
    includes: { media: mediaMap },
  };
  Cache.set(SegmentDocument.SEARCH_STATS_CACHE, cacheKey, result, 24 * 60 * 60 * 1000);

  return result;
}
