import type { Assessment } from './cardHealth';
import type { ExampleAnalysis } from './cardHealthCache';

/** The reader's vocabulary as Card Health counts it: known (with derived forms) and ignored word ids. */
export interface VocabularySets {
  revision: number;
  known: ReadonlySet<number>;
  ignored: ReadonlySet<number>;
}

export interface CardHealthVocabulary {
  /** The server's analysis version: names which cached analyses are still valid. */
  analysis: string;
  /** Null for readers without Smart Search: their analyses carry no words to count. */
  sets: VocabularySets | null;
}

interface VocabularyResponse {
  analysis: string;
  revision: number;
  known?: number[];
  ignored?: number[];
}

/** Inverse of the backend's `encodeIdDeltas`: `[3, 4, 1]` → `[3, 7, 8]`. */
export function decodeIdDeltas(gaps: readonly number[]): Set<number> {
  const ids = new Set<number>();
  let id = 0;
  for (const gap of gaps) {
    id += gap;
    ids.add(id);
  }
  return ids;
}

/** The words of an analysis the reader neither knows nor ignores. Mirrors `unknownWords` in the backend. */
export function unknownWords(analysis: ExampleAnalysis, sets: VocabularySets): string[] {
  return (analysis.tokens ?? []).filter(([id]) => !sets.known.has(id) && !sets.ignored.has(id)).map(([, form]) => form);
}

/** What the audit reads from an analysis. Without words or sets there is nothing to count: no unknown words. */
export function assessAnalysis(analysis: ExampleAnalysis, sets: VocabularySets | null): NonNullable<Assessment> {
  return { present: analysis.present, unknown: analysis.tokens && sets ? unknownWords(analysis, sets) : [] };
}

let held: VocabularySets | null = null;

/**
 * The analysis version and the reader's vocabulary. The sets are fetched once per vocabulary revision and kept for
 * the tab: a visit with an unchanged vocabulary sends only `?revision=` and gets the version back.
 */
export async function loadCardHealthVocabulary(signal: AbortSignal): Promise<CardHealthVocabulary> {
  const response = await $fetch<VocabularyResponse>('/v1/user/vocabulary/card-health/vocabulary', {
    query: held ? { revision: held.revision } : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    retry: 0,
  });
  signal.throwIfAborted();
  if (Array.isArray(response.known) && Array.isArray(response.ignored)) {
    held = {
      revision: response.revision,
      known: decodeIdDeltas(response.known),
      ignored: decodeIdDeltas(response.ignored),
    };
    return { analysis: response.analysis, sets: held };
  }
  return { analysis: response.analysis, sets: held?.revision === response.revision ? held : null };
}

export function forgetCardHealthVocabularyForTests(): void {
  held = null;
}
