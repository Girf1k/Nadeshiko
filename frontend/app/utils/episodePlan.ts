import { coverageOf, occurrenceTotal, sortWords, type EpisodeWordList, type WordStatus } from './episodePrep';

export interface SentenceBuckets {
  i0: number;
  i1: number;
  i2: number;
  i3Plus: number;
}
export interface ImpactStep {
  wordId: number;
  unlocked?: number;
  readableAfter: number;
  buckets?: SentenceBuckets;
  sampleSegmentId: string | null;
}
export interface ImpactMilestone {
  percent: number;
  words: number | null;
}
export type EpisodeImpact =
  | { locked: true }
  | {
      locked: false;
      isSample: boolean;
      totalRated: number;
      readable: number;
      buckets?: SentenceBuckets;
      learnNext: ImpactStep[];
      milestones?: ImpactMilestone[];
    };

/** Rough preview breakdown of i+0 / i+1 / i+2 / i+3+ sentences from word coverage when no user profile is loaded. */
export function estimateSentenceBuckets(coveragePct: number): SentenceBuckets {
  const unknownRate = Math.max(0, Math.min(1, 1 - coveragePct / 100));
  const lambda = 3.5 * unknownRate;
  const e = Math.exp(-lambda);
  const i0 = e * 100;
  const i1 = lambda * e * 100;
  const i2 = ((lambda * lambda) / 2) * e * 100;
  const i3Plus = Math.max(0, 100 - i0 - i1 - i2);
  return { i0, i1, i2, i3Plus };
}

/** The public preview ranks by episode frequency (up to 50 words). Only the server supplies personalized sentence-unlock steps. */
export function episodePlan(
  list: EpisodeWordList,
  states: ReadonlyMap<number, WordStatus>,
  impact: EpisodeImpact | null,
) {
  if (impact?.locked) return [];
  const status = (word: { id: number }) => states.get(word.id) ?? 'unknown';
  const eligible = list.words.filter((w) => status(w) === 'unknown' && (impact || !w.name));
  const byId = new Map(eligible.map((w) => [w.id, w]));
  const steps: ImpactStep[] = impact
    ? impact.learnNext
    : sortWords(eligible, 'episode', list.episode)
        .slice(0, 50)
        .map((w) => ({ wordId: w.id, sampleSegmentId: null, readableAfter: 0 }));
  const base = coverageOf(list, status, new Set()).withAnki;
  const total = occurrenceTotal(list);
  let added = 0;
  let exact = !!impact;
  return steps.flatMap((step) => {
    const word = byId.get(step.wordId);
    // A missing dictionary entry cannot be studied. Don't claim its sentence gains.
    if (!word) {
      exact = false;
      return [];
    }
    byId.delete(word.id);
    added += word.count;
    return [
      {
        word,
        clip: step.sampleSegmentId ?? word.segments[0],
        coverage: Math.min(100, base + (100 * added) / Math.max(total, 1)),
        readable: exact ? step.readableAfter : null,
        unlocked: exact ? (step.unlocked ?? null) : null,
        buckets: exact ? (step.buckets ?? null) : null,
      },
    ];
  });
}
