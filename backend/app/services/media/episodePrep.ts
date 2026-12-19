import type { estypes } from '@elastic/elasticsearch';
import type { DataSource } from 'typeorm';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { packWordIdSet, type PackedWordIdSet } from '@app/services/search/segmentDocument/comprehensionFilter';
import { wordSummaries, type WordSummary } from '@app/services/dictionary/vocabulary';
import type { SegmentStorage } from '@app/models/Segment';
import { getSegmentImageUrl } from '@lib/utils/storage';

/**
 * Preparing an episode before watching it (task 72): figures for every episode of a title, and one episode's words
 * with where they are said. Both are the same for every reader, so the frontend server caches them; what a reader
 * knows comes apart, as word ids. Segments are counted like the reader's coverage (`mediaEpisodeComprehensionStats`):
 * active ones, recurring repeats (openings, endings) left out, each word once per segment.
 */

/** "I know about N words": the reader's guess when they have no vocabulary, as our corpus's N most frequent words. */
export const ESTIMATE_LEVELS = [1000, 3000, 5000, 10000] as const;
export type EstimateLevel = (typeof ESTIMATE_LEVELS)[number];

/** An episode's difficulty for a reader with no vocabulary, from its estimated coverage at 5,000 words. First guess,
 * to be set on real titles before release. */
const DIFFICULTY_LEVEL: EstimateLevel = 5000;
const EASY_FROM_PCT = 90;
const MEDIUM_FROM_PCT = 82;

/** Segments read for one episode; a feature film has about 2,000. */
const MAX_EPISODE_SEGMENTS = 10_000;
/** Sentences kept per word for its clips. */
const SEGMENTS_PER_WORD = 3;
/** Sentence length (characters) that reads best as a card: short enough to take in, long enough to give context. */
const IDEAL_CARD_CHARS = 18;
/** An episode's thumbnail is its first safe segment after this point, past the cold open and the opening. */
const THUMBNAIL_FROM_MS = 4 * 60_000;

export type EpisodeDifficulty = 'easy' | 'medium' | 'hard';

export interface EpisodeOverview {
  episode: number;
  segments: number;
  /** End of the last segment, so roughly the episode's length. */
  durationMs: number;
  /** How long its segments last, so roughly how long people speak. */
  speechMs: number;
  /** Word occurrences, each word once per segment. */
  words: number;
  /** Distinct words, approximate above a few thousand. */
  uniqueWords: number;
  /** Japanese characters per minute of speech. */
  charsPerMinute: number;
  /** Average characters per segment. */
  averageSegmentChars: number;
  /** Coverage, as `knownWordPct`, of a reader who knows our N most frequent words. */
  estimates: Record<`k${EstimateLevel}`, number>;
  difficulty: EpisodeDifficulty;
  /** Image of a safe segment, or null when the episode has none. */
  thumbnailUrl: string | null;
}

export interface EpisodeWord extends WordSummary {
  /** Written in kana only. */
  kana: boolean;
  /** Segments of the episode it is in. */
  count: number;
  /** Start of each of those segments, in order. */
  times: number[];
  /** Public ids of the segments that show it best, in order. */
  segments: string[];
  /** First episode of the title it is said in. */
  firstEpisode: number;
  /** Episodes of the title it is said in. */
  seriesEpisodes: number;
}

export interface EpisodeWords {
  /** All non-symbol parser units, including grammar and repeats. Null if any segment is unparsed. */
  tokenCount: number | null;
  episode: number;
  segments: number;
  durationMs: number;
  words: EpisodeWord[];
  /** Words the dictionary no longer lists (inactive). They still count in coverage, so they come as id and count. */
  unlisted: Array<{ id: number; count: number }>;
}

const activeSegments = (mediaId: number, extra: estypes.QueryDslQueryContainer[] = []) => ({
  bool: {
    filter: [{ term: { status: 'ACTIVE' } }, { term: { mediaId } }, ...extra],
    must_not: [{ term: { recurringRepeat: true } }],
  },
});

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

export function difficultyOf(estimatePct: number): EpisodeDifficulty {
  if (estimatePct >= EASY_FROM_PCT) return 'easy';
  if (estimatePct >= MEDIUM_FROM_PCT) return 'medium';
  return 'hard';
}

const TOP_WORDS_TTL_MS = 60 * 60 * 1000;
let topWords: { at: number; byLevel: Map<EstimateLevel, number[]>; packed: PackedWordIdSet[] } | null = null;

/**
 * One pass over an episode's segments for every estimate level at once: [word occurrences, known at 1k, 3k, 5k, 10k].
 * The levels nest (the 1k words are among the 3k ones), so a word outside the widest set is unknown at every level
 * and costs one lookup. Plain counts, no sets: the estimate needs nothing else.
 */
const LEVEL_ESTIMATE_MAP_SCRIPT = `
  boolean has(String bits, int min, int max, List ov, int id) {
    if (bits.length() > 0 && id >= min && id <= max) {
      int off = id - min;
      int idx = off / 15;
      return (((int) bits.charAt(idx) - 256) & (1 << (off - idx * 15))) != 0;
    }
    int lo = 0;
    int hi = ov.size() - 1;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1;
      int v = (int) ov.get(mid);
      if (v == id) return true;
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return false;
  }
  int len = doc['wordIds'].size();
  if (len == 0) return;
  long[] a = state.acc;
  int n = params.levels;
  for (int i = 0; i < len; i++) {
    int id = (int) doc['wordIds'][i];
    a[0] += 1L;
    for (int l = n - 1; l >= 0; l--) {
      if (!has((String) params.bits[l], (int) params.min[l], (int) params.max[l], (List) params.ov[l], id)) break;
      a[l + 1] += 1L;
    }
  }
`;

export function levelEstimateAgg(packed: readonly PackedWordIdSet[]): estypes.AggregationsAggregationContainer {
  return {
    scripted_metric: {
      init_script: { source: `state.acc = new long[${packed.length + 1}];` },
      map_script: { source: LEVEL_ESTIMATE_MAP_SCRIPT },
      combine_script: { source: 'return state.acc;' },
      reduce_script: {
        source: `long[] t = new long[${packed.length + 1}];
          for (s in states) { if (s == null) continue; for (int i = 0; i < t.length; i++) t[i] += ((Number) s[i]).longValue(); }
          return t;`,
      },
      params: {
        levels: packed.length,
        bits: packed.map((set) => set.bits),
        min: packed.map((set) => set.minId),
        max: packed.map((set) => set.maxId),
        ov: packed.map((set) => set.overflow),
      },
    },
  };
}

/** Our corpus's most frequent word ids per estimate level, sorted, refreshed hourly. */
async function topWordIds(
  dataSource: DataSource,
): Promise<{ byLevel: Map<EstimateLevel, number[]>; packed: PackedWordIdSet[] }> {
  if (topWords && Date.now() - topWords.at < TOP_WORDS_TTL_MS) return topWords;
  const max = ESTIMATE_LEVELS[ESTIMATE_LEVELS.length - 1];
  const rows: Array<{ word_id: number; rank: number }> = await dataSource.query(
    `SELECT word_id, rank FROM dict.frequency WHERE rank <= $1`,
    [max],
  );
  const byLevel = new Map<EstimateLevel, number[]>();
  for (const level of ESTIMATE_LEVELS) {
    byLevel.set(
      level,
      rows
        .filter((row) => Number(row.rank) <= level)
        .map((row) => Number(row.word_id))
        .sort((a, b) => a - b),
    );
  }
  const packed = ESTIMATE_LEVELS.map((level) => packWordIdSet(byLevel.get(level) ?? []));
  topWords = { at: Date.now(), byLevel, packed };
  return topWords;
}

/** Figures for every episode of a title, in episode order. */
export async function episodeOverviews(dataSource: DataSource, mediaId: number): Promise<EpisodeOverview[]> {
  const top = await topWordIds(dataSource);

  const res = await client.search({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    query: activeSegments(mediaId),
    aggs: {
      by_episode: {
        terms: { field: 'episode', size: 5000, order: { _key: 'asc' } },
        aggs: {
          words: { cardinality: { field: 'wordIds', precision_threshold: 4000 } },
          chars: { sum: { field: 'characterCount' } },
          spoken: { sum: { field: 'durationMs' } },
          end: { max: { field: 'endTimeMs' } },
          thumbnail: {
            filter: { term: { contentRating: 'SAFE' } },
            aggs: {
              // Past the opening when the episode has a segment there, else the first safe one.
              pick: {
                top_hits: {
                  size: 1,
                  sort: [
                    {
                      _script: {
                        type: 'number',
                        order: 'asc',
                        script: {
                          source: `long t = doc['startTimeMs'].value; return t >= params.from ? t : t + 100000000L;`,
                          params: { from: THUMBNAIL_FROM_MS },
                        },
                      },
                    },
                  ],
                  _source: ['episode', 'storage', 'hashedId', 'storageBasePath', 'externalVideoId'],
                },
              },
            },
          },
          estimates: levelEstimateAgg(top.packed),
        },
      },
    },
  });

  type Bucket = {
    key: number | string;
    doc_count: number;
    words?: { value?: number };
    chars?: { value?: number };
    spoken?: { value?: number };
    end?: { value?: number | null };
    thumbnail?: { pick?: { hits?: { hits?: Array<{ _source?: ThumbnailSource }> } } };
    estimates?: { value?: number[] };
  };
  const buckets = ((res.aggregations?.by_episode as { buckets?: unknown[] } | undefined)?.buckets ?? []) as Bucket[];

  return buckets.map((b) => {
    const chars = Number(b.chars?.value ?? 0);
    const spokenMs = Number(b.spoken?.value ?? 0);
    const counts = b.estimates?.value ?? [];
    const occurrences = Number(counts[0] ?? 0);
    const estimates = Object.fromEntries(
      ESTIMATE_LEVELS.map((level, index) => [`k${level}`, pct(Number(counts[index + 1] ?? 0), occurrences)]),
    ) as EpisodeOverview['estimates'];
    return {
      episode: Number(b.key),
      segments: b.doc_count,
      durationMs: Math.round(Number(b.end?.value ?? 0)),
      speechMs: Math.round(spokenMs),
      words: occurrences,
      uniqueWords: Math.round(Number(b.words?.value ?? 0)),
      charsPerMinute: spokenMs > 0 ? Math.round(chars / (spokenMs / 60_000)) : 0,
      averageSegmentChars: b.doc_count > 0 ? Math.round((chars / b.doc_count) * 10) / 10 : 0,
      estimates,
      difficulty: difficultyOf(estimates[`k${DIFFICULTY_LEVEL}`]),
      thumbnailUrl: thumbnailOf(b.thumbnail?.pick?.hits?.hits?.[0]?._source),
    };
  });
}

interface ThumbnailSource {
  episode: number;
  storage: SegmentStorage;
  hashedId: string;
  storageBasePath: string;
  externalVideoId?: string | null;
}

function thumbnailOf(source: ThumbnailSource | undefined): string | null {
  return source?.hashedId && source.storageBasePath ? getSegmentImageUrl(source) : null;
}

interface SegmentHit {
  publicId: string;
  startTimeMs: number;
  endTimeMs: number;
  characterCount: number;
  contentRating: string;
  wordIds?: number[];
}

/** The segments that show a word best: safe ones first, then those closest to a card's ideal length, then earliest;
 * returned in the order they are said. */
export function pickSegments(hits: readonly SegmentHit[], limit = SEGMENTS_PER_WORD): string[] {
  return [...hits]
    .sort(
      (a, b) =>
        Number(b.contentRating === 'SAFE') - Number(a.contentRating === 'SAFE') ||
        Math.abs(a.characterCount - IDEAL_CARD_CHARS) - Math.abs(b.characterCount - IDEAL_CARD_CHARS) ||
        a.startTimeMs - b.startTimeMs,
    )
    .slice(0, limit)
    .sort((a, b) => a.startTimeMs - b.startTimeMs)
    .map((hit) => hit.publicId);
}

const HAS_KANJI = /[㐀-鿿豈-﫿]/;

/** One episode's words with where they are said, the most frequent in the episode first; null when the episode has
 * no segments. */
export async function episodeWords(
  dataSource: DataSource,
  mediaId: number,
  episode: number,
  locale: 'en' | 'es',
): Promise<EpisodeWords | null> {
  const res = await client.search<SegmentHit>({
    index: INDEX_NAME,
    size: MAX_EPISODE_SEGMENTS,
    track_total_hits: false,
    query: activeSegments(mediaId, [{ term: { episode } }]),
    sort: [{ startTimeMs: 'asc' }],
    _source: ['publicId', 'startTimeMs', 'endTimeMs', 'characterCount', 'contentRating', 'wordIds'],
  });
  const hits = res.hits.hits.flatMap((hit) => (hit._source ? [hit._source] : []));
  if (hits.length === 0) return null;

  const byWord = new Map<number, SegmentHit[]>();
  for (const hit of hits) {
    for (const id of new Set(hit.wordIds ?? [])) {
      const list = byWord.get(id);
      if (list) list.push(hit);
      else byWord.set(id, [hit]);
    }
  }
  const ids = [...byWord.keys()].sort((a, b) => a - b);

  // Use the same segments as the index (including its size cap). Never change the
  // deduplicated wordIds used by i+N just to display a broader linguistic count.
  const [summaries, series, [tokens]] = await Promise.all([
    wordSummaries(dataSource, ids, locale),
    seriesSpread(mediaId, ids),
    dataSource.query<Array<{ parsed: number; total: number }>>(
      `SELECT count(tokens)::int AS parsed,
              coalesce(sum(jsonb_array_length(jsonb_path_query_array(tokens, '$[*] ? (@.kind != "symbol")'))), 0)::int AS total
         FROM "Segment"
        WHERE media_id = $1 AND episode = $2 AND public_id = ANY($3::varchar[])`,
      [mediaId, episode, hits.map((hit) => hit.publicId)],
    ),
  ]);

  const words: EpisodeWord[] = summaries.map((summary) => {
    const said = byWord.get(summary.id) ?? [];
    const spread = series.get(summary.id);
    return {
      ...summary,
      kana: !HAS_KANJI.test(summary.headword),
      count: said.length,
      times: said.map((hit) => hit.startTimeMs),
      segments: pickSegments(said),
      firstEpisode: spread?.first ?? episode,
      seriesEpisodes: spread?.episodes ?? 1,
    };
  });
  words.sort((a, b) => b.count - a.count || (a.frequency ?? Infinity) - (b.frequency ?? Infinity) || a.id - b.id);

  const listed = new Set(words.map((word) => word.id));
  return {
    episode,
    tokenCount: tokens?.parsed === hits.length ? tokens.total : null,
    segments: hits.length,
    durationMs: Math.max(...hits.map((hit) => hit.endTimeMs)),
    words,
    unlisted: ids.filter((id) => !listed.has(id)).map((id) => ({ id, count: byWord.get(id)?.length ?? 0 })),
  };
}

/** For each word, the first episode of the title it is said in and how many episodes say it. */
async function seriesSpread(
  mediaId: number,
  ids: readonly number[],
): Promise<Map<number, { first: number; episodes: number }>> {
  const out = new Map<number, { first: number; episodes: number }>();
  if (ids.length === 0) return out;
  const res = await client.search({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    query: activeSegments(mediaId, [{ terms: { wordIds: [...ids] } }]),
    aggs: {
      by_word: {
        terms: { field: 'wordIds', include: ids.map(String), size: ids.length },
        aggs: {
          first: { min: { field: 'episode' } },
          episodes: { cardinality: { field: 'episode' } },
        },
      },
    },
  });
  const buckets = ((res.aggregations?.by_word as { buckets?: unknown[] } | undefined)?.buckets ?? []) as Array<{
    key: number | string;
    first?: { value?: number | null };
    episodes?: { value?: number };
  }>;
  for (const b of buckets) {
    out.set(Number(b.key), { first: Number(b.first?.value ?? 0), episodes: Number(b.episodes?.value ?? 1) });
  }
  return out;
}
