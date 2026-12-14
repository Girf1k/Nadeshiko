/** Compact numeric vocabulary states stored in Postgres `smallint` / `smallint[]`. */
export const VOCAB_STATE = {
  KNOWN: 1,
  LEARNING: 2,
  UNKNOWN: 3,
  IGNORED: 4,
  /** On an Anki card the reader has not reviewed yet (mined or added, never studied). Counts as unknown in i+N. */
  NEW: 5,
} as const;

export type VocabStateCode = (typeof VOCAB_STATE)[keyof typeof VOCAB_STATE];
export type VocabStateName = 'known' | 'learning' | 'unknown' | 'ignored' | 'new';

export const VOCAB_STATE_TO_NAME: Readonly<Record<VocabStateCode, VocabStateName>> = {
  [VOCAB_STATE.KNOWN]: 'known',
  [VOCAB_STATE.LEARNING]: 'learning',
  [VOCAB_STATE.UNKNOWN]: 'unknown',
  [VOCAB_STATE.IGNORED]: 'ignored',
  [VOCAB_STATE.NEW]: 'new',
};

export const NAME_TO_VOCAB_STATE: Readonly<Record<VocabStateName, VocabStateCode>> = {
  known: VOCAB_STATE.KNOWN,
  learning: VOCAB_STATE.LEARNING,
  unknown: VOCAB_STATE.UNKNOWN,
  ignored: VOCAB_STATE.IGNORED,
  new: VOCAB_STATE.NEW,
};

export type VocabSourceName =
  | 'manual'
  | 'word_set'
  | 'frequency'
  | 'anki'
  | 'jiten'
  | 'jpdb'
  | 'wanikani'
  | 'text'
  | 'export';

export type WordSetStateCode = typeof VOCAB_STATE.KNOWN | typeof VOCAB_STATE.IGNORED;

export interface PackedSourceEntries {
  source: Exclude<VocabSourceName, 'manual' | 'word_set' | 'frequency'>;
  wordIds: readonly number[];
  states: readonly VocabStateCode[];
  /** Unix epoch milliseconds per word (0 when unknown). */
  observedAt: readonly number[];
  /** Optional per-word Anki lapse counts (0 when unknown). */
  lapses?: readonly number[];
  /** Optional per-word Anki `leech` tag flag (true when tagged `leech` in Anki). */
  isLeech?: readonly boolean[];
  /** Optional per-word total Anki card count across the note's cards. */
  cardCount?: readonly number[];
  /** Optional per-word suspended Anki card count (`queue === -1`). */
  suspendedCount?: readonly number[];
  /** Optional per-word representative Anki note ID (0 when unknown). */
  noteIds?: readonly number[];
}

export interface ManualMarkEntry {
  wordId: number;
  state: VocabStateCode;
  updatedAtMs: number;
}

export interface SubscribedWordSetInput {
  setId: number;
  slug: string;
  name?: string;
  state: WordSetStateCode;
  wordIds: readonly number[];
}

export interface WordSourceContributor {
  source: VocabSourceName;
  state: VocabStateName;
  label?: string;
  wordSetSlug?: string;
}

export interface MergedVocabularyProfile {
  /** Distinct sorted JMdict word ids confirmed known. */
  knownIds: number[];
  /** Distinct sorted JMdict word ids explicitly ignored (excluded from sentence counts). */
  ignoredIds: number[];
  /** Distinct sorted ids of words with no state of their own that the reader knows through their base (お約束
   * through 約束). Searches count them as known; counts and lists do not. */
  coveredIds: number[];
  /** Distinct words currently in `learning` state (counted as unknown in i+N, shown distinctly on the card). */
  learningCount: number;
  /** Distinct words in `new` state (on an unreviewed Anki card); unknown for i+N. */
  newCount: number;
  knownCount: number;
  ignoredCount: number;
}

export interface ResolvedWordExplanation {
  wordId: number;
  state: VocabStateName;
  source: VocabSourceName;
  observedAtMs?: number;
  wordSetSlug?: string;
}

import type { PackedWordIdSet } from '@app/services/search/segmentDocument/comprehensionFilter';

export interface CachedUserVocabulary {
  userId: number;
  revision: number;
  knownIds: readonly number[];
  ignoredIds: readonly number[];
  /** Words known through their base (`MergedVocabularyProfile.coveredIds`); in `knownSet` and `packedKnown`. */
  coveredIds: readonly number[];
  /** Known and covered words: what i+N counts as known. */
  knownSet: ReadonlySet<number>;
  ignoredSet: ReadonlySet<number>;
  /** `knownSet` and `ignoredIds` pre-encoded as O(1) bitsets, reused across every ES query for this `(userId, revision)`. */
  packedKnown: PackedWordIdSet;
  packedIgnored: PackedWordIdSet;
}
