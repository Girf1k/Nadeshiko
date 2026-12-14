/**
 * Pure vocabulary merge engine (task 56).
 *
 * Precedence for any JMdict `wordId`:
 * 1. Manual mark (`UserVocabularyMark`): always wins; re-importing never overwrites it.
 * 2. Most recent observation among imported/synced sources (`anki`, `jiten`, `export`, `text`, ...):
 *    a fresher Anki lapse (`learning`) beats an older Jiten `known`.
 * 3. Subscribed Word Sets (`UserWordSet`): `known` beats `ignored` when multiple sets contain the word.
 * 4. Frequency bootstrap (`rank <= R` -> `known`).
 * 5. Unconfirmed (absent -> counts as unknown).
 */

import {
  VOCAB_STATE,
  VOCAB_STATE_TO_NAME,
  type ManualMarkEntry,
  type MergedVocabularyProfile,
  type PackedSourceEntries,
  type ResolvedWordExplanation,
  type SubscribedWordSetInput,
  type VocabSourceName,
  type VocabStateCode,
  type WordSourceContributor,
} from './types';

export interface DetailedEffectiveEntry extends EffectiveEntry {
  wordSetName?: string;
  lapses: number;
  isLeech: boolean;
  cardCount: number;
  suspendedCount: number;
  ankiNoteId: number | null;
  contributors: WordSourceContributor[];
}

export interface MergeVocabularyInput {
  marks: readonly ManualMarkEntry[];
  sources: readonly PackedSourceEntries[];
  wordSets: readonly SubscribedWordSetInput[];
  /** Distinct JMdict word ids covered by `User.frequency_bootstrap_rank` (empty when unset). */
  bootstrapWordIds: readonly number[];
  /** Base word id → words derived from it (`dict.word_derivation`); omitted, no word is covered. */
  derivations?: ReadonlyMap<number, ReadonlyArray<{ derivedId: number; category: number }>>;
  /** Rule categories the reader has on; omitted, every link counts. */
  derivationCategories?: ReadonlySet<number>;
}

interface EffectiveEntry {
  state: VocabStateCode;
  source: VocabSourceName;
  observedAtMs: number;
  wordSetSlug?: string;
  priority: 1 | 2 | 3 | 4;
}

/**
 * Whether a source observation replaces the entry already chosen for a word (levels 2-4).
 *
 * `new` (an unreviewed Anki card) is the weakest observation: it never replaces a studied state from another
 * source (`known`/`learning`/`ignored`), whatever its date, nor a `known` from a word set or the frequency
 * bootstrap. Any studied observation replaces a `new` one. Otherwise the most recent observation wins.
 */
function newObservationWins(prev: EffectiveEntry, state: VocabStateCode, observedAtMs: number): boolean {
  if (prev.priority > 2) {
    return !(state === VOCAB_STATE.NEW && prev.state === VOCAB_STATE.KNOWN);
  }
  const prevIsNew = prev.state === VOCAB_STATE.NEW;
  const nextIsNew = state === VOCAB_STATE.NEW;
  if (nextIsNew && !prevIsNew && prev.state !== VOCAB_STATE.UNKNOWN) return false;
  if (prevIsNew && !nextIsNew) return true;
  return prev.observedAtMs <= observedAtMs;
}

/**
 * Computes the effective per-word map obeying the 5-level merge rule.
 * Used both to produce the packed `UserVocabulary` snapshot and to explain any word's state in `/user/vocabulary`.
 */
export function resolveEffectiveVocabulary(input: MergeVocabularyInput): Map<number, EffectiveEntry> {
  const effective = new Map<number, EffectiveEntry>();

  // Level 4: Frequency bootstrap (lowest explicit priority)
  for (const wordId of input.bootstrapWordIds) {
    effective.set(wordId, {
      state: VOCAB_STATE.KNOWN,
      source: 'frequency',
      observedAtMs: 0,
      priority: 4,
    });
  }

  // Level 3: Subscribed Word Sets (`known` beats `ignored` when overlapping)
  for (const ws of input.wordSets) {
    for (const wordId of ws.wordIds) {
      const prev = effective.get(wordId);
      if (prev && prev.priority < 3) continue;
      if (prev && prev.priority === 3 && prev.state === VOCAB_STATE.KNOWN && ws.state === VOCAB_STATE.IGNORED) {
        continue;
      }
      effective.set(wordId, {
        state: ws.state,
        source: 'word_set',
        observedAtMs: 0,
        wordSetSlug: ws.slug,
        priority: 3,
      });
    }
  }

  // Level 2: Imported/synced sources (most recent observation wins)
  for (const src of input.sources) {
    const len = Math.min(src.wordIds.length, src.states.length);
    for (let i = 0; i < len; i++) {
      const wordId = src.wordIds[i]!;
      const state = src.states[i]!;
      const observedAtMs = src.observedAt[i] ?? 0;
      const prev = effective.get(wordId);
      if (prev && prev.priority < 2) continue;
      if (prev && !newObservationWins(prev, state, observedAtMs)) continue;
      effective.set(wordId, {
        state,
        source: src.source,
        observedAtMs,
        priority: 2,
      });
    }
  }

  // Level 1: Manual marks (always win), except a provisional `new` mark (set when a word is mined) that a later
  // Anki/other source observation of a studied state replaces: the reader's sync says how the card is going.
  for (const mark of input.marks) {
    const prev = effective.get(mark.wordId);
    if (
      mark.state === VOCAB_STATE.NEW &&
      prev?.priority === 2 &&
      prev.state !== VOCAB_STATE.NEW &&
      prev.state !== VOCAB_STATE.UNKNOWN &&
      prev.observedAtMs >= mark.updatedAtMs
    ) {
      continue;
    }
    effective.set(mark.wordId, {
      state: mark.state,
      source: 'manual',
      observedAtMs: mark.updatedAtMs,
      priority: 1,
    });
  }

  return effective;
}

/**
 * Computes the effective per-word map WITH all contributing sources (winning source first).
 * Used by `/v1/user/vocabulary/words` so the UI can show e.g. `Manual +3`, `Anki +1`, `JLPT N5 +1`.
 */
export function resolveEffectiveVocabularyDetailed(input: MergeVocabularyInput): Map<number, DetailedEffectiveEntry> {
  const base = resolveEffectiveVocabulary(input);
  const detailed = new Map<number, DetailedEffectiveEntry>();
  const wordSetNameBySlug = new Map<string, string>();
  for (const ws of input.wordSets) {
    if (ws.name) wordSetNameBySlug.set(ws.slug, ws.name);
  }

  for (const [wordId, entry] of base) {
    const wordSetName = entry.wordSetSlug ? wordSetNameBySlug.get(entry.wordSetSlug) : undefined;
    const primary: WordSourceContributor = {
      source: entry.source,
      state: VOCAB_STATE_TO_NAME[entry.state],
      ...(wordSetName ? { label: wordSetName } : {}),
      ...(entry.wordSetSlug ? { wordSetSlug: entry.wordSetSlug } : {}),
    };
    detailed.set(wordId, {
      ...entry,
      ...(wordSetName ? { wordSetName } : {}),
      lapses: 0,
      isLeech: false,
      cardCount: 0,
      suspendedCount: 0,
      ankiNoteId: null,
      contributors: [primary],
    });
  }

  const pushContributor = (wordId: number, item: WordSourceContributor) => {
    const entry = detailed.get(wordId);
    if (!entry) return;
    const exists = entry.contributors.some(
      (c) => c.source === item.source && (c.wordSetSlug ?? null) === (item.wordSetSlug ?? null),
    );
    if (!exists) entry.contributors.push(item);
  };

  // Add remaining contributors in priority order (Manual -> Imported Sources -> Word Sets -> Frequency)
  for (const mark of input.marks) {
    pushContributor(mark.wordId, {
      source: 'manual',
      state: VOCAB_STATE_TO_NAME[mark.state],
    });
  }

  for (const src of input.sources) {
    const len = Math.min(src.wordIds.length, src.states.length);
    for (let i = 0; i < len; i++) {
      const wordId = src.wordIds[i]!;
      pushContributor(wordId, {
        source: src.source,
        state: VOCAB_STATE_TO_NAME[src.states[i]!],
      });
      const lapseVal = src.lapses?.[i] ?? 0;
      const leechVal = Boolean(src.isLeech?.[i]);
      const cardCountVal = src.cardCount?.[i] ?? 0;
      const suspendedCountVal = src.suspendedCount?.[i] ?? 0;
      const noteIdVal = src.source === 'anki' ? (src.noteIds?.[i] ?? 0) : 0;
      if (lapseVal > 0 || leechVal || cardCountVal > 0 || suspendedCountVal > 0 || noteIdVal > 0) {
        const entry = detailed.get(wordId);
        if (entry) {
          if (lapseVal > entry.lapses) entry.lapses = lapseVal;
          if (leechVal) entry.isLeech = true;
          if (cardCountVal > 0) entry.cardCount += cardCountVal;
          if (suspendedCountVal > 0) entry.suspendedCount += suspendedCountVal;
          if (noteIdVal > 0) entry.ankiNoteId = noteIdVal;
        }
      }
    }
  }

  for (const ws of input.wordSets) {
    for (const wordId of ws.wordIds) {
      pushContributor(wordId, {
        source: 'word_set',
        state: VOCAB_STATE_TO_NAME[ws.state],
        ...(ws.name ? { label: ws.name } : {}),
        wordSetSlug: ws.slug,
      });
    }
  }

  for (const wordId of input.bootstrapWordIds) {
    pushContributor(wordId, {
      source: 'frequency',
      state: 'known',
    });
  }

  return detailed;
}

/** Merges all sources into the sorted packed arrays stored in `UserVocabulary`. */
export function mergeVocabularyProfile(input: MergeVocabularyInput): MergedVocabularyProfile {
  const effective = resolveEffectiveVocabulary(input);

  const knownIds: number[] = [];
  const ignoredIds: number[] = [];
  let learningCount = 0;
  let newCount = 0;

  for (const [wordId, entry] of effective) {
    if (entry.state === VOCAB_STATE.KNOWN) knownIds.push(wordId);
    else if (entry.state === VOCAB_STATE.IGNORED) ignoredIds.push(wordId);
    else if (entry.state === VOCAB_STATE.LEARNING) learningCount++;
    else if (entry.state === VOCAB_STATE.NEW) newCount++;
  }

  knownIds.sort((a, b) => a - b);
  ignoredIds.sort((a, b) => a - b);

  // A derived word the reader has no state for is known through its base (お約束 through 約束). Any state of its
  // own wins: an Anki card still in learning, a mark, an ignore.
  const covered = new Set<number>();
  if (input.derivations && input.derivations.size > 0) {
    for (const baseId of knownIds) {
      for (const { derivedId, category } of input.derivations.get(baseId) ?? []) {
        if (input.derivationCategories && !input.derivationCategories.has(category)) continue;
        if (!effective.has(derivedId)) covered.add(derivedId);
      }
    }
  }
  const coveredIds = [...covered].sort((a, b) => a - b);

  return {
    knownIds,
    ignoredIds,
    coveredIds,
    knownCount: knownIds.length,
    learningCount,
    newCount,
    ignoredCount: ignoredIds.length,
  };
}

/** Explains why a single word has its effective state (for tooltips and `/user/vocabulary`). */
export function explainWordState(
  wordId: number,
  effective: ReadonlyMap<number, EffectiveEntry>,
): ResolvedWordExplanation | null {
  const entry = effective.get(wordId);
  if (!entry) return null;
  return {
    wordId,
    state: VOCAB_STATE_TO_NAME[entry.state],
    source: entry.source,
    ...(entry.observedAtMs > 0 ? { observedAtMs: entry.observedAtMs } : {}),
    ...(entry.wordSetSlug ? { wordSetSlug: entry.wordSetSlug } : {}),
  };
}
