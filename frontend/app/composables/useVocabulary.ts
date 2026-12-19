import { computed } from 'vue';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { userStore } from '~/stores/auth';
import { apiErrorFields, handleApiError } from '~/utils/apiError';
import { authIntentStorage } from '~/utils/authAnalytics';
import { guessWordValue } from '~/utils/ankiVocabField';
import { markSmartSearchUsed } from '~/utils/featureNudges';

export type ComprehensionLevel = 0 | 1 | 2 | 3;
export type ComprehensionMode = 'exact' | 'at_most';
/** `new`: on an Anki card the reader has not reviewed yet; counts as unknown for i+N. */
export type VocabStateName = 'known' | 'learning' | 'new' | 'unknown' | 'ignored';

export interface VocabularyOverview {
  enabled: boolean;
  revision: number;
  frequencyBootstrapRank: number | null;
  /** Of the most common words, how many the profile knows; only while no frequency level is set. */
  commonWords?: { known: number; total: number } | null;
  /** Derivation families that count as known through their base word (お約束 through 約束). */
  derivationGroups?: DerivationGroup[];
  counts: {
    known: number;
    learning: number;
    /** Words on unreviewed Anki cards; absent from servers older than the `new` state. */
    new?: number;
    ignored: number;
    leeches?: number;
    manualMarks: number;
    activeWordSets: number;
  };
  sources: Array<{ source: string; count: number; updatedAt: string }>;
  ankiConfig: {
    decks_query: string;
    note_type: string | null;
    word_field: string | null;
    reading_field: string | null;
    mature_interval_days: number;
    include_suspended: boolean;
    last_refresh_at: string | null;
    last_full_read_at: string | null;
  } | null;
  unmatchedByReason: Record<string, number>;
  access: {
    /** Active paid Patreon membership, an admin-assigned tier with the feature, or an admin. */
    unlimited: boolean;
  };
  /** Null for patrons and admins. Signed-in readers otherwise have a UTC-day sample counter. */
  quota?: {
    used: number;
    remaining: number;
    limit: number;
    resetAtUtc: string;
  } | null;
}

/** A word's state for the reader; `covered` is known through a base word (お約束 through 約束). */
export interface WordStateInfo {
  state: VocabStateName | 'unknown' | 'covered';
  /** A manual mark decides the state, so it can be cleared. */
  manual: boolean;
}

export interface DerivationGroup {
  key: string;
  /** Example base word, e.g. `茶`. */
  base: string;
  /** Example derived word, e.g. `お茶`. */
  derived: string;
  /** On unless the reader turned it off; the rest change meaning more often. */
  byDefault: boolean;
  enabled: boolean;
}

export interface WordSetItem {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  wordCount: number;
  subscriptionState: 'known' | 'ignored' | null;
}

export interface UnmatchedCandidateDetail {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
}

export interface UnmatchedItem {
  id: number;
  source: string;
  noteId: number | null;
  raw: string;
  reason: string;
  candidates: number[] | null;
  candidateDetails?: UnmatchedCandidateDetail[];
  createdAt: string;
}

export interface MediaComprehensionStats {
  mediaPublicId: string;
  /** Percentage (0..100, 1 decimal) of countable word occurrences in this title that the reader knows. */
  knownWordPct: number;
  /** Percentage (0..100, 1 decimal) of distinct countable words in this title that the reader knows. */
  uniqueWordPct?: number;
  /** Percentage (0..100) of rated sentences in this title that are i+0 (100% known). */
  knownSentencePct: number;
  /** Percentage (0..100) of rated sentences in this title that are i+1. */
  i1SentencePct: number;
  /** Percentage (0..100) of rated sentences in this title that are i+2. */
  i2SentencePct?: number;
  i0Count: number;
  i1Count: number;
  i2Count?: number;
  totalRated: number;
  wordCount?: number;
  uniqueWordCount?: number;
  uniqueKnownCount?: number;
  characterCount?: number;
  avgSentenceLength?: number;
  avgDifficulty?: number | null;
}

/** Whole-title i+N sentence totals (always returned even when later episodes are Plus-gated). */
export interface SentenceComprehensionTotals {
  totalRated: number;
  i0Count: number;
  i1Count: number;
  i2Count: number;
}

/** One episode's comprehension for the reader (task 67). */
export interface EpisodeComprehensionStats {
  knownWordPct: number;
  /** Null when gated to Plus on episodes after the first rated episode. */
  i0Count: number | null;
  i1Count: number | null;
  i2Count: number | null;
  totalRated: number;
  locked?: boolean;
  /** Distinct words the episode says (ignored ones left out), and how many the reader knows. */
  uniqueWords: number;
  uniqueKnown: number;
}

/** A background Anki import's status (`GET /v1/user/vocabulary/import/anki/:id`). */
export interface AnkiImportStatus {
  importId: number;
  status: 'reading' | 'processing' | 'applied' | 'failed' | 'cancelled';
  chunkTotal: number;
  chunksReceived: number;
  totalItems: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
  skipped: number;
  durationMs: number | null;
  error: string | null;
}

/** How long the page waits for the server job before giving up; the job itself keeps going. */
const ANKI_IMPORT_POLL_TIMEOUT_MS = 10 * 60 * 1000;
/** Notes one Anki import may hold; the server's MAX_ANKI_IMPORT_ITEMS. */
const MAX_ANKI_IMPORT_ITEMS = 100_000;

class AnkiImportFailedError extends Error {
  constructor(readonly status: string) {
    super(`Anki import ${status}`);
    this.name = 'AnkiImportFailedError';
  }
}

function captureVocabEvent(event: string, properties: Record<string, unknown> = {}): void {
  if (!import.meta.client) return;
  usePostHog()?.capture(event, properties);
}

/**
 * Set while the page is being left. Leaving cancels the requests in flight, which then fail with "Failed to fetch"
 * even though the server already took them: a background Anki refresh caught that way was applied all the same.
 */
let pageLeaving = false;
let pageLeaveHooked = false;

function hookPageLeave(): void {
  if (pageLeaveHooked || typeof window === 'undefined') return;
  pageLeaveHooked = true;
  window.addEventListener('beforeunload', () => {
    pageLeaving = true;
    // The page may stay after all (a cancelled navigation, a download link).
    setTimeout(() => {
      pageLeaving = false;
    }, 5_000);
  });
  window.addEventListener('pagehide', () => {
    pageLeaving = true;
  });
  window.addEventListener('pageshow', () => {
    pageLeaving = false;
  });
}

/** For tests. */
export function setPageLeavingForTest(value: boolean): void {
  pageLeaving = value;
}

/**
 * An FSRS backup carries every card's review logs, which can push it past the API's body limit. The import reads only
 * the word, its state and its schedule, so send just those.
 */
export function slimBackupPayload(parsed: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(parsed?.cards)) return parsed;
  return {
    cards: (parsed.cards as Array<Record<string, unknown>>).map((card) => ({
      w: card?.w,
      s: card?.s,
      du: card?.du,
      lr: card?.lr,
    })),
  };
}

/**
 * The overview request in flight in this browser, shared by every component that asks for it while it is on its way.
 * Browser only: on the server, module state is shared by every reader's request.
 */
let overviewRequest: Promise<VocabularyOverview | null> | null = null;

/**
 * Shared client state for the reader's vocabulary profile, Word Sets, and "Sentences at your level" filter (task 56).
 */
export function useVocabulary() {
  const user = userStore();
  // A server render loads the overview with the reader's session, so the page is drawn with it.
  const requestFetch = import.meta.server ? useRequestFetch() : undefined;
  const overview = useState<VocabularyOverview | null>('vocab-overview', () => null);
  const wordSets = useState<WordSetItem[]>('vocab-word-sets', () => []);
  const unmatched = useState<UnmatchedItem[]>('vocab-unmatched', () => []);
  const loading = useState<boolean>('vocab-loading', () => false);
  const working = useState<boolean>('vocab-working', () => false);
  const ankiProgress = useState<{ phase: string; done: number; total: number } | null>(
    'vocab-anki-progress',
    () => null,
  );

  const level = useState<ComprehensionLevel | null>('smart-search-level', () => null);
  const mode = useState<ComprehensionMode>('smart-search-mode', () => 'exact');
  const classCounts = useState<{ 0: number; 1: number; 2: number; 3: number } | null>(
    'smart-search-counts',
    () => null,
  );
  const classCountsLoading = useState<boolean>('smart-search-counts-loading', () => false);
  /** Optimistic in-session word state overrides so marking Known/Ignored updates cards & badges instantly. */
  const sessionOverrides = useState<Record<number, VocabStateName | null>>('vocab-session-overrides', () => ({}));
  /** Paywall shown when a reader without Seed clicks an i+N filter. */
  const paywallPrompt = useState<{ reason: 'upgrade'; level?: number } | null>('smart-search-paywall', () => null);

  const isEnabled = computed(() => Boolean(user.isLoggedIn && overview.value?.enabled));
  const hasProfile = computed(() =>
    Boolean(
      overview.value &&
        (overview.value.counts.known > 0 ||
          overview.value.counts.learning > 0 ||
          (overview.value.counts.new ?? 0) > 0 ||
          overview.value.counts.ignored > 0 ||
          overview.value.frequencyBootstrapRank !== null),
    ),
  );

  const autoRefreshAttempted = useState<boolean>('vocab-anki-auto-refresh-tried', () => false);
  const mediaComprehension = useState<Record<string, MediaComprehensionStats>>('vocab-media-comprehension', () => ({}));
  const mediaComprehensionRev = useState<number>('vocab-media-comprehension-rev', () => -1);
  /** Per title, its episodes' comprehension keyed by episode number; reset with revision or Plus access. */
  const episodeComprehension = useState<Record<string, Record<string, EpisodeComprehensionStats>>>(
    'vocab-episode-comprehension',
    () => ({}),
  );
  const episodeComprehensionTotals = useState<Record<string, SentenceComprehensionTotals>>(
    'vocab-episode-comprehension-totals',
    () => ({}),
  );
  const episodeComprehensionRev = useState<number>('vocab-episode-comprehension-rev', () => -1);
  const episodeComprehensionUnlimited = useState<boolean | null>('vocab-episode-comprehension-unlimited', () => null);

  async function fetchOverview(): Promise<VocabularyOverview | null> {
    loading.value = true;
    try {
      const data = await (requestFetch ?? $fetch)<VocabularyOverview>('/v1/user/vocabulary');
      overview.value = data;
      if (import.meta.client && !autoRefreshAttempted.value && data.enabled && data.ankiConfig) {
        autoRefreshAttempted.value = true;
        void maybeAutoRefreshAnki(data);
      }
      return data;
    } catch (error) {
      // A server render that cannot read the profile draws the page without it; the browser asks again after mount.
      if (import.meta.client) handleApiError('vocabulary.loadOverview', error, { toastKey: false });
      return null;
    } finally {
      loading.value = false;
    }
  }

  async function loadOverview(force = false): Promise<VocabularyOverview | null> {
    if (!user.isLoggedIn) {
      overview.value = null;
      level.value = null;
      return null;
    }
    if (!force && overview.value !== null) return overview.value;
    if (!import.meta.client) return fetchOverview();
    // The search page, its container and the filter menu all ask on mount: one request answers them all.
    if (!force && overviewRequest) return overviewRequest;

    const pending = fetchOverview();
    overviewRequest = pending;
    try {
      return await pending;
    } finally {
      if (overviewRequest === pending) overviewRequest = null;
    }
  }

  async function loadWordSets(): Promise<WordSetItem[]> {
    if (!user.isLoggedIn) return [];
    try {
      const { wordSets: list } = await $fetch<{ wordSets: WordSetItem[] }>('/v1/user/vocabulary/word-sets');
      wordSets.value = list;
      return list;
    } catch (error) {
      handleApiError('vocabulary.loadWordSets', error, { toastKey: false });
      return [];
    }
  }

  async function loadUnmatched(): Promise<UnmatchedItem[]> {
    if (!user.isLoggedIn) return [];
    try {
      const { items } = await $fetch<{ items: UnmatchedItem[] }>('/v1/user/vocabulary/unmatched');
      unmatched.value = items;
      return items;
    } catch (error) {
      handleApiError('vocabulary.loadUnmatched', error, { toastKey: false });
      return [];
    }
  }

  async function setBootstrapRank(rank: number | null): Promise<void> {
    working.value = true;
    try {
      await $fetch('/v1/user/vocabulary/bootstrap', { method: 'PATCH', body: { rank } });
      captureVocabEvent('vocabulary_bootstrap_changed', { rank });
      await loadOverview(true);
    } catch (error) {
      handleApiError('vocabulary.setBootstrap', error);
    } finally {
      working.value = false;
    }
  }

  async function setDerivationGroup(key: string, enabled: boolean): Promise<void> {
    const current = overview.value?.derivationGroups;
    if (!current) return;
    const next = current.map((group) => (group.key === key ? { ...group, enabled } : group));
    // Optimistic: the switch moves at once; a failure puts it back.
    overview.value = overview.value ? { ...overview.value, derivationGroups: next } : overview.value;
    working.value = true;
    try {
      await $fetch('/v1/user/vocabulary/derivations', {
        method: 'PATCH',
        body: { groups: next.filter((group) => group.enabled).map((group) => group.key) },
      });
      captureVocabEvent('vocabulary_derivation_toggled', { group: key, enabled });
      await loadOverview(true);
    } catch (error) {
      if (overview.value) overview.value = { ...overview.value, derivationGroups: current };
      handleApiError('vocabulary.setDerivationGroup', error);
    } finally {
      working.value = false;
    }
  }

  /** The reader's saved state per word, for the word card and the definition box; filled by `loadWordState`. */
  const wordStates = useState<Record<number, WordStateInfo>>('vocab-word-states', () => ({}));

  async function loadWordState(wordId: number, force = false): Promise<void> {
    // Browser only: a server render does not wait for it, so the request would be thrown away.
    if (!import.meta.client) return;
    if (!force && wordStates.value[wordId]) return;
    try {
      const res = await $fetch<{ states: Record<number, WordStateInfo> }>('/v1/user/vocabulary/states', {
        query: { ids: String(wordId) },
      });
      // A mark saved while the initial lookup was pending supersedes that response.
      if (!force && wordStates.value[wordId]) return;
      wordStates.value = { ...wordStates.value, ...res.states };
    } catch (error) {
      handleApiError('vocabulary.loadWordState', error);
    }
  }

  /**
   * Puts back the overrides a failed write set, so the page never shows a mark the server did not save. A word marked
   * again since then keeps that newer mark.
   */
  function revertOverrides(
    ids: readonly number[],
    set: VocabStateName | null,
    previous: Record<number, VocabStateName | null>,
  ) {
    const next = { ...sessionOverrides.value };
    for (const id of ids) {
      if (next[id] !== set) continue;
      if (id in previous) next[id] = previous[id] ?? null;
      else delete next[id];
    }
    sessionOverrides.value = next;
  }

  /**
   * Sets the reader's mark for a word. `onlyIfUnknown` (mining) asks the server to leave a word that already has a
   * state alone, so exporting a card never downgrades a known or learning word to `new`.
   */
  async function markWord(
    wordId: number,
    state: VocabStateName | null,
    where = 'page',
    options: { onlyIfUnknown?: boolean } = {},
  ): Promise<void> {
    const conditional = Boolean(options.onlyIfUnknown && state);
    const previous = wordId in sessionOverrides.value ? { [wordId]: sessionOverrides.value[wordId] ?? null } : {};
    // Optimistically update in-session overrides so badges & blue highlights update in 0 ms across all cards. A
    // conditional mark waits for the server, which knows whether the word already has a state.
    if (!conditional) sessionOverrides.value = { ...sessionOverrides.value, [wordId]: state };
    working.value = true;
    try {
      let res: { applied?: boolean; state?: WordStateInfo['state'] | null };
      try {
        res = await $fetch(`/v1/user/vocabulary/marks/${wordId}`, {
          method: 'PUT',
          body: conditional ? { state, onlyIfUnknown: true } : { state },
        });
      } catch (error) {
        if (!conditional) revertOverrides([wordId], state, previous);
        throw error;
      }
      if (conditional && res?.applied === false) {
        // Already learning, known, ignored or `new`: nothing changed.
        await loadWordState(wordId, true);
        return;
      }
      if (conditional) sessionOverrides.value = { ...sessionOverrides.value, [wordId]: state };
      if (state === null) {
        // Clearing a mark falls back to the other sources; ask what that leaves.
        const { [wordId]: _cleared, ...rest } = sessionOverrides.value;
        sessionOverrides.value = rest;
        await loadWordState(wordId, true);
      } else {
        wordStates.value = { ...wordStates.value, [wordId]: { state, manual: true } };
      }
      captureVocabEvent('vocabulary_state_changed', { to: state ?? 'cleared', where });
      await loadOverview(true);
    } catch (error) {
      handleApiError('vocabulary.markWord', error);
    } finally {
      working.value = false;
    }
  }

  async function markWordsBulk(
    wordIds: readonly number[],
    state: VocabStateName | null,
    where = 'vocabulary-bulk',
  ): Promise<boolean> {
    if (wordIds.length === 0) return false;
    const nextOverrides = { ...sessionOverrides.value };
    const previous: Record<number, VocabStateName | null> = {};
    for (const id of wordIds) {
      if (id in nextOverrides) previous[id] = nextOverrides[id] ?? null;
      nextOverrides[id] = state;
    }
    sessionOverrides.value = nextOverrides;
    working.value = true;
    try {
      try {
        await $fetch('/v1/user/vocabulary/marks/bulk', { method: 'PUT', body: { wordIds: [...wordIds], state } });
      } catch (error) {
        revertOverrides(wordIds, state, previous);
        throw error;
      }
      captureVocabEvent('vocabulary_state_changed', { to: state ?? 'cleared', where, count: wordIds.length });
      await loadOverview(true);
      return true;
    } catch (error) {
      handleApiError('vocabulary.markWordsBulk', error);
      return false;
    } finally {
      working.value = false;
    }
  }

  const countsCache = useState<Record<string, { 0: number; 1: number; 2: number; 3: number }>>(
    'vocabulary-class-counts-cache',
    () => ({}),
  );

  async function loadClassCounts(body: {
    query?: { search: string; matchMode?: string };
    filters?: Record<string, unknown>;
  }): Promise<void> {
    if (!user.isLoggedIn || !overview.value?.enabled) {
      classCounts.value = null;
      return;
    }
    const cacheKey = `${overview.value.revision}:${JSON.stringify(body)}`;
    const cached = countsCache.value[cacheKey];
    if (cached) {
      classCounts.value = cached;
      return;
    }
    classCountsLoading.value = true;
    try {
      const res = await $fetch<{ counts: { 0: number; 1: number; 2: number; 3: number } }>(
        '/v1/search/comprehension/counts',
        { method: 'POST', body },
      );
      classCounts.value = res.counts;
      const keys = Object.keys(countsCache.value);
      if (keys.length >= 40) {
        const next = { ...countsCache.value };
        delete next[keys[0]!];
        next[cacheKey] = res.counts;
        countsCache.value = next;
      } else {
        countsCache.value = { ...countsCache.value, [cacheKey]: res.counts };
      }
    } catch {
      // Non-fatal: chip still works without counts.
    } finally {
      classCountsLoading.value = false;
    }
  }

  async function subscribeWordSet(setId: number, state: 'known' | 'ignored' | null): Promise<void> {
    working.value = true;
    try {
      const slug = wordSets.value.find((item) => item.id === setId)?.slug ?? null;
      await $fetch(`/v1/user/vocabulary/word-sets/${setId}`, { method: 'PUT', body: { state } });
      captureVocabEvent('vocabulary_word_set_changed', {
        set_id: setId,
        slug,
        state: state ?? 'unsubscribed',
      });
      await Promise.all([loadWordSets(), loadOverview(true)]);
    } catch (error) {
      handleApiError('vocabulary.subscribeWordSet', error);
    } finally {
      working.value = false;
    }
  }

  async function importJitenFile(file: File): Promise<{ matched: number } | null> {
    working.value = true;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await $fetch<{ matched: number }>('/v1/user/vocabulary/import/jiten', {
        method: 'POST',
        body: slimBackupPayload(parsed),
      });
      captureVocabEvent('vocabulary_import_completed', { source: 'jiten', matched: res.matched, unmatched: 0 });
      await loadOverview(true);
      return res;
    } catch (error) {
      handleApiError('vocabulary.importJiten', error);
      return null;
    } finally {
      working.value = false;
    }
  }

  async function importTextList(params: {
    text: string;
    state: 'known' | 'learning' | 'ignored';
    replace?: boolean;
  }): Promise<{ matched: number; ambiguous: number; unmatched: number } | null> {
    working.value = true;
    try {
      const res = await $fetch<{ matched: number; ambiguous: number; unmatched: number }>(
        '/v1/user/vocabulary/import/text',
        {
          method: 'POST',
          body: params,
        },
      );
      captureVocabEvent('vocabulary_import_completed', {
        source: 'text',
        matched: res.matched,
        unmatched: res.unmatched + res.ambiguous,
      });
      await loadOverview(true);
      return res;
    } catch (error) {
      handleApiError('vocabulary.importText', error);
      return null;
    } finally {
      working.value = false;
    }
  }

  async function importJpdb(params: {
    apiKey?: string;
    reviewsFile?: File | null;
  }): Promise<{ matched: number; ambiguous: number; unmatched: number } | null> {
    working.value = true;
    try {
      let reviewsJson: unknown;
      if (params.reviewsFile) {
        reviewsJson = JSON.parse(await params.reviewsFile.text());
      }
      const res = await $fetch<{ matched: number; ambiguous: number; unmatched: number }>(
        '/v1/user/vocabulary/import/jpdb',
        {
          method: 'POST',
          body: {
            ...(params.apiKey?.trim() ? { apiKey: params.apiKey.trim() } : {}),
            ...(reviewsJson !== undefined ? { reviewsJson } : {}),
          },
        },
      );
      captureVocabEvent('vocabulary_import_completed', {
        source: 'jpdb',
        matched: res.matched,
        unmatched: res.unmatched + res.ambiguous,
      });
      await loadOverview(true);
      return res;
    } catch (error) {
      handleApiError('vocabulary.importJpdb', error);
      return null;
    } finally {
      working.value = false;
    }
  }

  async function importWaniKani(params: {
    apiKey: string;
    minKnownStage: number;
    includeLearning: boolean;
  }): Promise<{ matched: number; ambiguous: number; unmatched: number } | null> {
    working.value = true;
    try {
      const res = await $fetch<{ matched: number; ambiguous: number; unmatched: number }>(
        '/v1/user/vocabulary/import/wanikani',
        {
          method: 'POST',
          body: params,
        },
      );
      captureVocabEvent('vocabulary_import_completed', {
        source: 'wanikani',
        matched: res.matched,
        unmatched: res.unmatched + res.ambiguous,
      });
      await loadOverview(true);
      return res;
    } catch (error) {
      handleApiError('vocabulary.importWaniKani', error);
      return null;
    } finally {
      working.value = false;
    }
  }

  async function importFromAnkiConnect(params: {
    serverAddress: string;
    decksQuery: string;
    wordField: string;
    readingField?: string;
    matureIntervalDays: number;
    silent?: boolean;
    incremental?: boolean;
  }): Promise<{ matched: number; ambiguous: number; unmatched: number } | null> {
    const silent = Boolean(params.silent);
    const incremental = Boolean(params.incremental);
    const startedAt = performance.now();
    let noteCount = 0;
    let chunkCount = 0;
    let failedChunk: number | null = null;
    if (silent) hookPageLeave();
    if (!silent) {
      working.value = true;
      ankiProgress.value = { phase: 'reading', done: 0, total: 0 };
    }

    const invoke = async <T>(action: string, p: Record<string, unknown> = {}): Promise<T> => {
      const resp = await fetch(params.serverAddress, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, version: 6, params: p }),
      });
      const json = (await resp.json()) as { result: T; error: string | null };
      if (json.error) throw new Error(json.error);
      return json.result;
    };

    try {
      const baseQuery = params.decksQuery.trim() || 'deck:*';
      const query = incremental ? `(${baseQuery}) (rated:2 OR edited:2 OR added:2)` : baseQuery;
      const cardIds = await invoke<number[]>('findCards', { query });
      if (cardIds.length === 0) {
        return { matched: 0, ambiguous: 0, unmatched: 0 };
      }
      if (!silent) ankiProgress.value = { phase: 'reading', done: 0, total: cardIds.length };

      const noteById = new Map<
        number,
        {
          noteId: number;
          rawWord: string;
          rawReading?: string;
          intervalDays: number;
          reps: number;
          lapses: number;
          isLeech: boolean;
          cardCount: number;
          suspendedCount: number;
          suspended: boolean;
        }
      >();

      const FALLBACK_WORD_FIELDS = [
        'Expression',
        'Word',
        'Vocab',
        'VocabKanji',
        'Vocabulary-Kanji',
        'TargetWord',
        'Term',
        'Key',
        'Front',
        'Kanji',
      ];
      const FALLBACK_READING_FIELDS = [
        'Reading',
        'ExpressionReading',
        'VocabFurigana',
        'Vocabulary-Kana',
        'ExpressionFurigana',
        'WordReading',
        'Kana',
      ];

      const pickField = (
        fields: Record<string, { value: string }> | undefined,
        preferred: string | undefined,
        fallbacks: readonly string[],
      ): string => {
        if (!fields) return '';
        if (preferred && fields[preferred]?.value?.trim()) return fields[preferred]!.value;
        for (const name of fallbacks) {
          if (fields[name]?.value?.trim()) return fields[name]!.value;
        }
        // Last resort when the note type uses custom field names: the Japanese value that looks most like a word,
        // so a leading sentence field is not read as the word.
        return fallbacks === FALLBACK_WORD_FIELDS ? guessWordValue(fields) : '';
      };

      const BATCH = 500;
      for (let i = 0; i < cardIds.length; i += BATCH) {
        const slice = cardIds.slice(i, i + BATCH);
        const cards = await invoke<
          Array<{
            note: number;
            interval: number;
            reps: number;
            lapses?: number;
            queue: number;
            fields: Record<string, { value: string }>;
          }>
        >('cardsInfo', { cards: slice });

        for (const c of cards) {
          const rawWord = pickField(c.fields, params.wordField, FALLBACK_WORD_FIELDS);
          const rawReading = pickField(c.fields, params.readingField, FALLBACK_READING_FIELDS) || undefined;
          const prev = noteById.get(c.note);
          const intervalDays = Math.max(0, c.interval ?? 0);
          const reps = Math.max(0, c.reps ?? 0);
          const lapses = Math.max(0, c.lapses ?? 0);
          const cardSuspended = c.queue === -1;

          if (!prev) {
            noteById.set(c.note, {
              noteId: c.note,
              rawWord,
              rawReading,
              intervalDays,
              reps,
              lapses,
              isLeech: false,
              cardCount: 1,
              suspendedCount: cardSuspended ? 1 : 0,
              suspended: cardSuspended,
            });
          } else {
            prev.cardCount += 1;
            if (cardSuspended) prev.suspendedCount += 1;
            const prevAllSuspended = prev.suspended;
            const nextAllSuspended = prev.suspendedCount === prev.cardCount;
            prev.suspended = nextAllSuspended;
            if (lapses > prev.lapses) prev.lapses = lapses;

            // Prefer an active card's interval/reps over a suspended card; otherwise keep the highest interval.
            const takeMetrics =
              (prevAllSuspended && !cardSuspended) ||
              ((!cardSuspended || nextAllSuspended) && intervalDays > prev.intervalDays);
            if (takeMetrics) {
              prev.rawWord = rawWord || prev.rawWord;
              prev.rawReading = rawReading ?? prev.rawReading;
              prev.intervalDays = intervalDays;
              prev.reps = reps;
            }
          }
        }
        if (!silent) {
          ankiProgress.value = { phase: 'reading', done: Math.min(cardIds.length, i + BATCH), total: cardIds.length };
        }
      }

      // Fetch Anki note tags so "Leeches" matches Anki's own `leech` tag rather than a hardcoded lapse threshold.
      const noteIds = [...noteById.keys()];
      for (let i = 0; i < noteIds.length; i += BATCH) {
        try {
          const notes = await invoke<Array<{ noteId: number; tags?: string[] }>>('notesInfo', {
            notes: noteIds.slice(i, i + BATCH),
          });
          for (const n of notes ?? []) {
            const entry = noteById.get(n.noteId);
            if (entry && Array.isArray(n.tags) && n.tags.some((tag) => tag.toLowerCase() === 'leech')) {
              entry.isLeech = true;
            }
          }
        } catch {
          // Non-fatal: continue without note tags if AnkiConnect rejects notesInfo.
          break;
        }
      }

      const allItems = [...noteById.values()];
      if (allItems.length === 0) {
        return { matched: 0, ambiguous: 0, unmatched: 0 };
      }
      // Refuse before uploading anything; the server checks the same cap.
      if (allItems.length > MAX_ANKI_IMPORT_ITEMS) throw new AnkiImportFailedError('too_large');

      // Upload in chunks of 2,000: each request only stores its chunk and answers at once, however large the
      // collection. The server applies everything in one background job after the last chunk, so a failure part-way
      // never leaves the vocabulary half replaced; poll that job for the outcome.
      const UPLOAD_CHUNK = 2_000;
      const chunkTotal = Math.ceil(allItems.length / UPLOAD_CHUNK);
      noteCount = allItems.length;
      chunkCount = chunkTotal;
      let importId: number | undefined;
      let status: AnkiImportStatus | null = null;
      // A server from before background imports answers the first chunk with its result instead of an import id;
      // the rest then go one by one, merged, as they used to (only for the length of a rolling deploy).
      let legacy: { matched: number; ambiguous: number; unmatched: number } | null = null;
      const config = {
        decksQuery: params.decksQuery,
        wordField: params.wordField,
        readingField: params.readingField || undefined,
        matureIntervalDays: params.matureIntervalDays,
      };

      for (let chunkIndex = 0; chunkIndex < chunkTotal; chunkIndex++) {
        const offset = chunkIndex * UPLOAD_CHUNK;
        if (!silent) ankiProgress.value = { phase: 'uploading', done: offset, total: allItems.length };
        failedChunk = chunkIndex;
        const items = allItems.slice(offset, offset + UPLOAD_CHUNK);
        const res = await $fetch<AnkiImportStatus | { matched: number; ambiguous: number; unmatched: number }>(
          '/v1/user/vocabulary/import/anki',
          {
            method: 'POST',
            body: legacy
              ? { items, config, replace: false }
              : {
                  ...(importId !== undefined ? { importId } : { totalItems: allItems.length }),
                  chunkIndex,
                  chunkTotal,
                  items,
                  config,
                  replace: !incremental,
                },
          },
        );
        if (legacy || !('importId' in res)) {
          legacy ??= { matched: 0, ambiguous: 0, unmatched: 0 };
          legacy.matched += res.matched;
          legacy.ambiguous += res.ambiguous;
          legacy.unmatched += res.unmatched;
          continue;
        }
        status = res;
        importId = res.importId;
      }
      failedChunk = null;

      let outcome: { matched: number; ambiguous: number; unmatched: number; durationMs: number | null };
      if (legacy) {
        outcome = { ...legacy, durationMs: null };
      } else {
        if (!status || importId === undefined) throw new Error('Anki import was not created');
        if (!silent) ankiProgress.value = { phase: 'applying', done: 0, total: allItems.length };
        status = await waitForAnkiImport(importId, status);
        if (status.status !== 'applied') {
          throw new AnkiImportFailedError(status.status);
        }
        outcome = status;
      }

      captureVocabEvent('vocabulary_import_completed', {
        source: 'anki',
        matched: outcome.matched,
        unmatched: outcome.unmatched + outcome.ambiguous,
        silent,
        incremental,
        note_count: noteCount,
        chunk_total: chunkTotal,
        duration_ms: Math.round(performance.now() - startedAt),
        server_duration_ms: outcome.durationMs,
      });
      await (silent ? loadOverview(true) : Promise.all([loadOverview(true), loadUnmatched()]));
      // A background refresh is not an import the reader just finished.
      if (!silent && outcome.matched > 0) {
        try {
          useFeatureNudges().afterVocabImport(outcome.matched);
        } catch {
          // Discovery is optional.
        }
      }
      return { matched: outcome.matched, ambiguous: outcome.ambiguous, unmatched: outcome.unmatched };
    } catch (error) {
      // A background refresh cut off by leaving the page got no answer, not an error; the next visit refreshes again.
      const gotResponse = typeof (error as { status?: unknown } | null)?.status === 'number';
      if (silent && pageLeaving && !gotResponse && !(error instanceof AnkiImportFailedError)) return null;
      // Silent (background) refreshes report too, so a sync that breaks for readers who never open the page shows up.
      captureVocabEvent('vocabulary_import_failed', {
        source: 'anki',
        silent,
        incremental,
        reason: error instanceof AnkiImportFailedError ? error.status : (apiErrorFields(error)?.code ?? 'error'),
        note_count: noteCount,
        chunk_total: chunkCount,
        ...(failedChunk !== null ? { chunk_index: failedChunk } : {}),
        duration_ms: Math.round(performance.now() - startedAt),
      });
      const tooLarge =
        (error instanceof AnkiImportFailedError && error.status === 'too_large') ||
        // Not in the OpenAPI error enums: the chunked Anki upload is an internal route.
        String(apiErrorFields(error)?.code) === 'IMPORT_TOO_LARGE';
      handleApiError('vocabulary.importAnki', error, {
        toastKey: silent
          ? false
          : tooLarge
            ? 'vocabulary.importAnkiTooLarge'
            : error instanceof AnkiImportFailedError
              ? 'vocabulary.importAnkiFailed'
              : undefined,
        context: { silent: String(silent), incremental: String(incremental) },
      });
      return null;
    } finally {
      if (!silent) {
        working.value = false;
        ankiProgress.value = null;
      }
    }
  }

  /** Polls a background import until it is applied or failed; about a second apart, slower as it goes on. */
  async function waitForAnkiImport(importId: number, initial: AnkiImportStatus): Promise<AnkiImportStatus> {
    const deadline = Date.now() + ANKI_IMPORT_POLL_TIMEOUT_MS;
    let status = initial;
    let delay = 800;
    while (status.status === 'processing' || status.status === 'reading') {
      if (Date.now() > deadline) throw new AnkiImportFailedError('timeout');
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(3_000, Math.round(delay * 1.4));
      status = await $fetch<AnkiImportStatus>(`/v1/user/vocabulary/import/anki/${importId}`);
    }
    return status;
  }

  /**
   * Silent background Anki refresh at most once per 24h, strictly for readers who already configured AnkiConnect.
   * Uses incremental `rated:2 OR edited:2 OR added:2` daily and a full read once per week to catch deleted notes.
   */
  async function maybeAutoRefreshAnki(data: VocabularyOverview): Promise<void> {
    const cfg = data.ankiConfig;
    if (!cfg || !cfg.decks_query) return;

    const DAY_MS = 24 * 60 * 60 * 1000;
    const WEEK_MS = 7 * DAY_MS;
    const BACKOFF_MS = 6 * 60 * 60 * 1000;
    const now = Date.now();

    if (cfg.last_refresh_at && now - Date.parse(cfg.last_refresh_at) < DAY_MS) return;

    const ATTEMPT_KEY = 'nadeshiko:anki-auto-refresh-attempt';
    try {
      const lastAttempt = Number(localStorage.getItem(ATTEMPT_KEY) ?? 0);
      if (lastAttempt && now - lastAttempt < BACKOFF_MS) return;
      localStorage.setItem(ATTEMPT_KEY, String(now));
    } catch {
      // Ignore storage errors in private mode.
    }

    const serverAddress = 'http://127.0.0.1:8765';
    try {
      const ping = await fetch(serverAddress, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'version', version: 6 }),
        signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(1500) : undefined,
      });
      if (!ping.ok) return;
    } catch {
      return;
    }

    const needsFullRead = !cfg.last_full_read_at || now - Date.parse(cfg.last_full_read_at) >= WEEK_MS;
    await importFromAnkiConnect({
      serverAddress,
      decksQuery: cfg.decks_query,
      wordField: cfg.word_field ?? 'Expression',
      readingField: cfg.reading_field ?? undefined,
      matureIntervalDays: cfg.mature_interval_days ?? 21,
      silent: true,
      incremental: !needsFullRead,
    });
  }

  async function loadMediaComprehension(mediaPublicIds: readonly string[]): Promise<void> {
    if (!user.isLoggedIn || !overview.value?.enabled || !hasProfile.value) return;
    const rev = overview.value.revision;
    if (mediaComprehensionRev.value !== rev) {
      mediaComprehension.value = {};
      mediaComprehensionRev.value = rev;
    }
    const missing = [...new Set(mediaPublicIds)].filter((id) => id && !mediaComprehension.value[id]);
    if (missing.length === 0) return;

    // Fetch in batches of 60 so large catalog pages stay snappy.
    for (let i = 0; i < missing.length; i += 60) {
      const batch = missing.slice(i, i + 60);
      try {
        const res = await $fetch<{ media: Record<string, MediaComprehensionStats> }>('/v1/search/comprehension/media', {
          method: 'POST',
          body: { mediaPublicIds: batch },
        });
        mediaComprehension.value = { ...mediaComprehension.value, ...res.media };
      } catch {
        // Non-fatal: catalog renders cleanly without comprehension badges.
      }
    }
  }

  async function loadEpisodeComprehension(mediaPublicId: string | null | undefined): Promise<void> {
    if (!mediaPublicId || !user.isLoggedIn || !overview.value?.enabled || !hasProfile.value) return;
    const rev = overview.value.revision;
    const unlimited = isSmartSearchFilterAllowed(overview.value.access);
    if (episodeComprehensionRev.value !== rev || episodeComprehensionUnlimited.value !== unlimited) {
      episodeComprehension.value = {};
      episodeComprehensionTotals.value = {};
      episodeComprehensionRev.value = rev;
      episodeComprehensionUnlimited.value = unlimited;
    }
    if (episodeComprehension.value[mediaPublicId]) return;
    try {
      const res = await $fetch<{
        episodes: Record<string, EpisodeComprehensionStats>;
        totals?: SentenceComprehensionTotals;
      }>('/v1/search/comprehension/media/episodes', { method: 'POST', body: { mediaPublicId } });
      episodeComprehension.value = { ...episodeComprehension.value, [mediaPublicId]: res.episodes };
      if (res.totals) {
        episodeComprehensionTotals.value = { ...episodeComprehensionTotals.value, [mediaPublicId]: res.totals };
      }
    } catch {
      // Non-fatal: the episode list renders without numbers.
    }
  }

  async function saveAlias(raw: string, wordId: number | null): Promise<void> {
    working.value = true;
    try {
      await $fetch('/v1/user/vocabulary/aliases', { method: 'POST', body: { raw, wordId } });
      await Promise.all([loadUnmatched(), loadOverview(true)]);
    } catch (error) {
      handleApiError('vocabulary.saveAlias', error);
    } finally {
      working.value = false;
    }
  }

  async function dismissNonWordUnmatched(): Promise<number> {
    working.value = true;
    try {
      const res = await $fetch<{ dismissed: number }>('/v1/user/vocabulary/unmatched/dismiss-non-words', {
        method: 'POST',
      });
      await Promise.all([loadUnmatched(), loadOverview(true)]);
      return res.dismissed;
    } catch (error) {
      handleApiError('vocabulary.dismissNonWords', error);
      return 0;
    } finally {
      working.value = false;
    }
  }

  async function clearSource(
    source: 'anki' | 'jpdb' | 'wanikani' | 'jiten' | 'text' | 'export' | 'frequency' | 'manual',
  ): Promise<boolean> {
    working.value = true;
    try {
      await $fetch(`/v1/user/vocabulary/sources/${source}`, { method: 'DELETE' });
      await Promise.all([loadOverview(true), loadUnmatched()]);
      return true;
    } catch (error) {
      handleApiError('vocabulary.clearSource', error);
      return false;
    } finally {
      working.value = false;
    }
  }

  async function resetAll(): Promise<void> {
    working.value = true;
    try {
      await $fetch('/v1/user/vocabulary', { method: 'DELETE' });
      level.value = null;
      await Promise.all([loadOverview(true), loadWordSets(), loadUnmatched()]);
    } catch (error) {
      handleApiError('vocabulary.reset', error);
    } finally {
      working.value = false;
    }
  }

  function setComprehensionFilter(
    nextLevel: ComprehensionLevel | null,
    nextMode: ComprehensionMode = mode.value,
  ): void {
    if (nextLevel !== null && level.value === null) {
      captureVocabEvent('smart_search_enabled', { level: nextLevel, mode: nextMode });
    }
    if (nextLevel !== null) markSmartSearchUsed(authIntentStorage());
    level.value = nextLevel;
    mode.value = nextMode;
  }

  return {
    overview,
    wordSets,
    unmatched,
    loading,
    working,
    ankiProgress,
    level,
    mode,
    classCounts,
    classCountsLoading,
    sessionOverrides,
    wordStates,
    loadWordState,
    paywallPrompt,
    isEnabled,
    hasProfile,
    mediaComprehension,
    episodeComprehension,
    episodeComprehensionTotals,
    loadEpisodeComprehension,
    loadOverview,
    loadWordSets,
    loadUnmatched,
    loadClassCounts,
    loadMediaComprehension,
    setBootstrapRank,
    setDerivationGroup,
    markWord,
    markWordsBulk,
    subscribeWordSet,
    importJitenFile,
    importTextList,
    importJpdb,
    importWaniKani,
    importFromAnkiConnect,
    saveAlias,
    dismissNonWordUnmatched,
    clearSource,
    resetAll,
    setComprehensionFilter,
  };
}
