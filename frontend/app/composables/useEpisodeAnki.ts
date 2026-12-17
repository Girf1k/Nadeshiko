import type { Media, Segment } from '@brigadasos/nadeshiko-sdk';
import { ankiStore } from '~/stores/anki';
import { userStore } from '~/stores/auth';
import { minedNoteQuery } from '~/utils/ankiMining';
import { minedWord } from '~/utils/ankiWord';
import type { PrepWord } from '~/utils/episodePrep';
import { resolveSearchResponse } from '~/utils/resolvers';
import { enrichTokens } from '~/utils/tokenEnrichment';
import { type DictionaryWord, glossPreference } from '~/utils/wordCard';

// Sending an episode's words to Anki from its prep panel (task 72): each word as a new note through the reader's
// AnkiConnect, with the clip of the moment it is said, filled the way the word card fills one. A word that already
// has a note is left alone. Creating needs `{word}` in the profile's key field, so the new note can be found again;
// without it the word card falls back to the last added card, which a batch must never do.

export type EpisodeAnkiBlock = 'signed-out' | 'not-configured' | 'no-key' | 'no-create' | null;
export type SendOutcome = 'added' | 'exists' | 'failed' | 'unreachable';

export interface SendProgress {
  done: number;
  total: number;
  added: number;
  skipped: number;
  failed: number;
  stopped: boolean;
}

type FindNotesResponse = { result?: number[] | null } | null;

export function useEpisodeAnki() {
  const anki = ankiStore();
  const user = userStore();
  const { locale } = useI18n();
  const { englishMode, spanishMode } = useTranslationVisibility();
  const { dictionaryGlossLanguages } = useTranslationLanguages();

  const profile = computed(() => (user.isLoggedIn ? anki.activeProfile : null));
  const preference = computed(() =>
    glossPreference(locale.value, { en: englishMode.value, es: spanishMode.value }, dictionaryGlossLanguages.value),
  );

  const block = computed<EpisodeAnkiBlock>(() => {
    if (!user.isLoggedIn) return 'signed-out';
    const configured = profile.value;
    if (!configured?.deck || !configured.model || configured.fields.length === 0) return 'not-configured';
    const key = configured.key?.trim();
    if (!key) return 'no-key';
    const keyField = configured.fields.find((field) => field.key === key);
    return /\{word(-furigana)?\}/.test(keyField?.value ?? '') ? null : 'no-create';
  });

  const progress = ref<SendProgress | null>(null);
  const sending = ref(false);
  let stopRequested = false;

  /** Note ids for the word in the deck, else anywhere (Anki checks duplicates per note type); null when Anki is out. */
  async function existingNotes(headword: string): Promise<number[] | null> {
    const ask = async (deck?: string) => {
      const query = minedNoteQuery({ word: headword, key: profile.value?.key, deck });
      if (!query) return [];
      const response = (await anki.executeAction('findNotes', { query }, { silent: true })) as FindNotesResponse;
      return response?.result ?? null;
    };
    const inDeck = await ask(profile.value?.deck);
    if (inDeck === null || inDeck.length > 0) return inDeck;
    return ask(undefined);
  }

  async function dictionaryEntry(word: PrepWord): Promise<DictionaryWord | null> {
    const dictLocale = locale.value.startsWith('es') ? 'es' : 'en';
    try {
      const answer = await $fetch<{ entry: DictionaryWord | null; others: Array<{ entry: DictionaryWord }> }>(
        `/api/dictionary/word-entry/${encodeURIComponent(word.headword)}`,
        { query: { locale: dictLocale } },
      );
      const all = [answer.entry, ...answer.others.map((other) => other.entry)];
      return all.find((entry) => entry?.id === String(word.id)) ?? answer.entry;
    } catch {
      return null;
    }
  }

  /** One word as a new note, unless it has one. */
  async function sendWord(word: PrepWord, segment: Segment, media: Media, quiet = false): Promise<SendOutcome> {
    if (block.value !== null) return 'failed';
    const existing = await existingNotes(word.headword);
    if (existing === null) return 'unreachable';
    if (existing.length > 0) return 'exists';

    const entry = await dictionaryEntry(word);
    const tokens = enrichTokens(segment.textJa.tokens ?? []);
    const token =
      tokens.find((t) => t.dictForm === word.headword) ??
      tokens.find((t) => t.displaySurface === word.headword) ??
      null;
    const sentence = resolveSearchResponse({
      segments: [segment],
      includes: { media: { [media.publicId]: media } },
      pagination: { hasMore: false, cursor: '', estimatedTotalHits: 1, estimatedTotalHitsRelation: 'EXACT' },
    }).results[0];
    if (!sentence) return 'failed';
    const added = await anki.addResultToAnki(sentence, {
      method: 'episode_prep',
      word: minedWord(entry, token, preference.value, segment.textJa.content),
      create: true,
      quiet,
    });
    if (!quiet) usePostHog()?.capture('episode_prep_sent', { batch: false, count: added ? 1 : 0 });
    return added ? 'added' : 'failed';
  }

  /** Several words one after another, with progress and a stop. Stops for good when Anki stops answering. */
  async function sendWords(
    words: readonly PrepWord[],
    segmentOf: (word: PrepWord) => Promise<Segment | null>,
    media: Media,
    onAdded: (word: PrepWord) => void,
  ): Promise<SendProgress> {
    stopRequested = false;
    sending.value = true;
    let state: SendProgress = { done: 0, total: words.length, added: 0, skipped: 0, failed: 0, stopped: false };
    progress.value = state;
    try {
      for (const word of words) {
        if (stopRequested) {
          state = { ...state, stopped: true };
          break;
        }
        const segment = await segmentOf(word);
        const outcome: SendOutcome = segment ? await sendWord(word, segment, media, true) : 'failed';
        if (outcome === 'added' || outcome === 'exists') onAdded(word);
        state = {
          ...state,
          done: state.done + 1,
          added: state.added + (outcome === 'added' ? 1 : 0),
          skipped: state.skipped + (outcome === 'exists' ? 1 : 0),
          failed: state.failed + (outcome === 'failed' || outcome === 'unreachable' ? 1 : 0),
          stopped: outcome === 'unreachable',
        };
        progress.value = state;
        if (outcome === 'unreachable') break;
      }
      progress.value = state;
      usePostHog()?.capture('episode_prep_sent', { batch: true, count: state.added, ...state });
      return state;
    } finally {
      sending.value = false;
    }
  }

  function stop() {
    stopRequested = true;
  }

  return { block, progress, sending, sendWord, sendWords, stop };
}
