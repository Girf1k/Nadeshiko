import { client, INDEX_NAME } from '@config/elasticsearch';

export interface EpisodeSentenceInput {
  publicId: string;
  wordIds: readonly number[];
}

export interface SentenceBuckets {
  i0: number;
  i1: number;
  i2: number;
  i3Plus: number;
}

export interface EpisodeImpactStep {
  wordId: number;
  /** Sentences that immediately become i+0 when this word is learned in greedy order. */
  unlocked: number;
  /** Running total of readable (i+0) sentences after learning this word. */
  readableAfter: number;
  /** Sentence i+N breakdown after learning this word. */
  buckets: SentenceBuckets;
  /** One clean sentence (SAFE and near ideal card length when available) unlocked by this word. */
  sampleSegmentId: string | null;
}

export interface EpisodeImpactProjectionPoint {
  words: number;
  greedy: number;
  byFrequency: number;
}

export interface EpisodeImpactMilestone {
  percent: number;
  words: number | null;
}

export interface EpisodeImpactResult {
  totalRated: number;
  readable: number;
  buckets: SentenceBuckets;
  unknownWords: number;
  learnNext: EpisodeImpactStep[];
  projection: EpisodeImpactProjectionPoint[];
  milestones: EpisodeImpactMilestone[];
}

const PROJECTION_CHECKPOINTS = [0, 5, 10, 15, 20, 30, 50, 75, 100, 150, 200] as const;
const MILESTONE_PERCENTS = [50, 60, 70, 80, 90] as const;
const IDEAL_CARD_CHARS = 18;
const MAX_EPISODE_SEGMENTS = 10_000;
const PROFILE_CACHE_MAX = 400;
const PROFILE_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Computes the greedy sentence-unlock order for one episode (pick the unknown word that flips the most sentences to
 * i+0, breaking ties by total occurrences in remaining sentences, then lowest wordId), alongside a frequency-order
 * baseline curve and milestone word counts for 50–90% readability.
 */
export function computeEpisodeImpact(
  sentences: readonly EpisodeSentenceInput[],
  knownIds: ReadonlySet<number>,
  ignoredIds: ReadonlySet<number>,
  options: { maxSteps?: number; learnNextLimit?: number } = {},
): EpisodeImpactResult {
  const maxSteps = options.maxSteps ?? 200;
  const learnNextLimit = options.learnNextLimit ?? 50;

  let totalRated = 0;
  let initialReadable = 0;
  let initialI1 = 0;
  let initialI2 = 0;
  let initialI3Plus = 0;

  // Compact representation of unfinished sentences (at least 1 unknown, non-ignored word).
  const pendingPublicIds: string[] = [];
  const pendingWords: number[][] = [];
  const occurrences = new Map<number, number>();
  const initialUnlocks = new Map<number, number>();
  const inverse = new Map<number, number[]>();

  for (const sentence of sentences) {
    if (!sentence.wordIds.length) continue;
    const seen = new Set<number>();
    let countable = 0;
    const unknown: number[] = [];
    for (const id of sentence.wordIds) {
      if (seen.has(id) || ignoredIds.has(id)) continue;
      seen.add(id);
      countable += 1;
      if (!knownIds.has(id)) unknown.push(id);
    }
    if (countable === 0) continue;
    totalRated += 1;
    if (unknown.length === 0) {
      initialReadable += 1;
      continue;
    }
    if (unknown.length === 1) initialI1 += 1;
    else if (unknown.length === 2) initialI2 += 1;
    else initialI3Plus += 1;
    const idx = pendingWords.length;
    pendingPublicIds.push(sentence.publicId);
    pendingWords.push(unknown);
    for (const id of unknown) {
      occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
      const list = inverse.get(id);
      if (list) list.push(idx);
      else inverse.set(id, [idx]);
    }
    if (unknown.length === 1) {
      const only = unknown[0]!;
      initialUnlocks.set(only, (initialUnlocks.get(only) ?? 0) + 1);
    }
  }

  const allUnknown = [...occurrences.keys()];
  const stepCap = Math.min(maxSteps, allUnknown.length);

  // ── Greedy curve ───────────────────────────────────────────────────────────────────────────────────────────────
  const remaining = new Int32Array(pendingWords.length);
  for (let i = 0; i < pendingWords.length; i++) remaining[i] = pendingWords[i]!.length;

  const unlocks = new Map<number, number>(initialUnlocks);
  const learned = new Set<number>();
  const greedyCurve: number[] = [initialReadable];
  const learnNext: EpisodeImpactStep[] = [];
  let greedyReadable = initialReadable;
  let curI1 = initialI1;
  let curI2 = initialI2;
  let curI3Plus = initialI3Plus;

  for (let step = 0; step < stepCap; step++) {
    let bestWord = -1;
    let bestUnlocks = -1;
    let bestOcc = -1;
    for (const wordId of allUnknown) {
      if (learned.has(wordId)) continue;
      const u = unlocks.get(wordId) ?? 0;
      const o = occurrences.get(wordId) ?? 0;
      if (
        u > bestUnlocks ||
        (u === bestUnlocks && o > bestOcc) ||
        (u === bestUnlocks && o === bestOcc && (bestWord === -1 || wordId < bestWord))
      ) {
        bestWord = wordId;
        bestUnlocks = u;
        bestOcc = o;
      }
    }
    if (bestWord === -1) break;

    learned.add(bestWord);
    let unlockedNow = 0;
    let sampleSegmentId: string | null = null;
    for (const sIdx of inverse.get(bestWord) ?? []) {
      const prevRem = remaining[sIdx] ?? 0;
      const nextRem = prevRem - 1;
      remaining[sIdx] = nextRem;
      if (prevRem === 1 && nextRem === 0) curI1 -= 1;
      else if (prevRem === 2 && nextRem === 1) {
        curI2 -= 1;
        curI1 += 1;
      } else if (prevRem === 3 && nextRem === 2) {
        curI3Plus -= 1;
        curI2 += 1;
      }
      if (nextRem === 0) {
        unlockedNow += 1;
        if (sampleSegmentId === null) sampleSegmentId = pendingPublicIds[sIdx] ?? null;
      } else if (nextRem === 1) {
        // Find the single remaining unknown word in this sentence and credit its pending unlock.
        for (const other of pendingWords[sIdx]!) {
          if (!learned.has(other)) {
            unlocks.set(other, (unlocks.get(other) ?? 0) + 1);
            break;
          }
        }
      }
    }
    if (sampleSegmentId === null) {
      const firstIdx = inverse.get(bestWord)?.[0];
      if (firstIdx !== undefined) sampleSegmentId = pendingPublicIds[firstIdx] ?? null;
    }

    greedyReadable += unlockedNow;
    greedyCurve.push(greedyReadable);
    if (learnNext.length < learnNextLimit) {
      learnNext.push({
        wordId: bestWord,
        unlocked: unlockedNow,
        readableAfter: greedyReadable,
        buckets: { i0: greedyReadable, i1: curI1, i2: curI2, i3Plus: curI3Plus },
        sampleSegmentId,
      });
    }
  }

  // ── Frequency-order baseline curve ─────────────────────────────────────────────────────────────────────────────
  const freqOrder = [...allUnknown].sort((a, b) => (occurrences.get(b) ?? 0) - (occurrences.get(a) ?? 0) || a - b);
  const freqRemaining = new Int32Array(pendingWords.length);
  for (let i = 0; i < pendingWords.length; i++) freqRemaining[i] = pendingWords[i]!.length;
  const freqCurve: number[] = [initialReadable];
  let freqReadable = initialReadable;
  for (let step = 0; step < stepCap; step++) {
    const wordId = freqOrder[step]!;
    for (const sIdx of inverse.get(wordId) ?? []) {
      const nextRem = (freqRemaining[sIdx] ?? 0) - 1;
      freqRemaining[sIdx] = nextRem;
      if (nextRem === 0) freqReadable += 1;
    }
    freqCurve.push(freqReadable);
  }

  // ── Projection checkpoints ─────────────────────────────────────────────────────────────────────────────────────
  const projection: EpisodeImpactProjectionPoint[] = [];
  for (const cp of PROJECTION_CHECKPOINTS) {
    if (cp > stepCap) break;
    projection.push({
      words: cp,
      greedy: greedyCurve[cp] ?? greedyReadable,
      byFrequency: freqCurve[cp] ?? freqReadable,
    });
  }
  if (stepCap > 0 && projection[projection.length - 1]?.words !== stepCap) {
    projection.push({
      words: stepCap,
      greedy: greedyCurve[stepCap] ?? greedyReadable,
      byFrequency: freqCurve[stepCap] ?? freqReadable,
    });
  }

  // ── Milestones ─────────────────────────────────────────────────────────────────────────────────────────────────
  const milestones: EpisodeImpactMilestone[] = MILESTONE_PERCENTS.map((percent) => {
    if (totalRated === 0) return { percent, words: null };
    const threshold = Math.ceil((percent * totalRated) / 100);
    const idx = greedyCurve.findIndex((r) => r >= threshold);
    return { percent, words: idx >= 0 ? idx : null };
  });

  return {
    totalRated,
    readable: initialReadable,
    buckets: { i0: initialReadable, i1: initialI1, i2: initialI2, i3Plus: initialI3Plus },
    unknownWords: allUnknown.length,
    learnNext,
    projection,
    milestones,
  };
}

interface SegmentProfileHit {
  publicId: string;
  wordIds?: number[];
  characterCount?: number;
  contentRating?: string;
  startTimeMs?: number;
}

const profileCache = new Map<string, { value: EpisodeSentenceInput[]; expiresAt: number }>();
const firstEpisodeCache = new Map<number, { value: number | null; expiresAt: number }>();

/**
 * Loads an episode's active, non-recurring-repeat sentences ordered with SAFE, card-sized segments first so the
 * greedy calculator's `sampleSegmentId` is a crisp example. Cached per `(mediaId, episode)`.
 */
export async function loadEpisodeSentenceProfiles(mediaId: number, episode: number): Promise<EpisodeSentenceInput[]> {
  const key = `${mediaId}:${episode}`;
  const hit = profileCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    profileCache.delete(key);
    profileCache.set(key, hit);
    return hit.value;
  }

  const res = await client.search<SegmentProfileHit>({
    index: INDEX_NAME,
    size: MAX_EPISODE_SEGMENTS,
    track_total_hits: false,
    query: {
      bool: {
        filter: [{ term: { status: 'ACTIVE' } }, { term: { mediaId } }, { term: { episode } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
    _source: ['publicId', 'wordIds', 'characterCount', 'contentRating', 'startTimeMs'],
  });

  const raw = res.hits.hits.flatMap((h) => (h._source ? [h._source] : []));
  raw.sort(
    (a, b) =>
      Number(b.contentRating === 'SAFE') - Number(a.contentRating === 'SAFE') ||
      Math.abs((a.characterCount ?? IDEAL_CARD_CHARS) - IDEAL_CARD_CHARS) -
        Math.abs((b.characterCount ?? IDEAL_CARD_CHARS) - IDEAL_CARD_CHARS) ||
      (a.startTimeMs ?? 0) - (b.startTimeMs ?? 0),
  );

  const value: EpisodeSentenceInput[] = raw.map((h) => ({
    publicId: h.publicId,
    wordIds: h.wordIds ?? [],
  }));

  profileCache.delete(key);
  profileCache.set(key, { value, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
  if (profileCache.size > PROFILE_CACHE_MAX) {
    const oldest = profileCache.keys().next().value;
    if (oldest !== undefined) profileCache.delete(oldest);
  }
  return value;
}

/** Returns the smallest episode number with at least one active, non-recurring-repeat segment carrying wordIds. */
export async function getFirstRatedEpisodeNumber(mediaId: number): Promise<number | null> {
  const hit = firstEpisodeCache.get(mediaId);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const res = await client.search({
    index: INDEX_NAME,
    size: 0,
    track_total_hits: false,
    query: {
      bool: {
        filter: [{ term: { status: 'ACTIVE' } }, { term: { mediaId } }, { exists: { field: 'wordIds' } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
    aggs: {
      min_episode: { min: { field: 'episode' } },
    },
  });

  const raw = (res.aggregations?.min_episode as { value?: number | null } | undefined)?.value;
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  firstEpisodeCache.set(mediaId, { value, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
  return value;
}
