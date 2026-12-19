import { computed, shallowRef, watch, type Ref } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import type { MediaSummary } from '@brigadasos/nadeshiko-sdk';
import { brief, toHiragana, isEnglishWordQuery, isWordQuery, type EntryBrief } from '#shared/utils/wordEntry';
import type { WordEntryAnswer } from '~/utils/personalWordEntry';
import { glossLanguageFor, type DictionaryWord } from '~/utils/wordCard';
import { CATEGORY_LABEL_KEYS } from '~/utils/categories';

type SuggestedWord = EntryBrief & { jlpt?: string | null };

export type SearchSuggestion =
  | { id: string; kind: 'grammar'; point: SearchableGrammarPoint; locked: boolean }
  | { id: string; kind: 'word'; word: SuggestedWord }
  | { id: string; kind: 'media'; media: MediaSummary; title: string; category: string };

function summarize(word: DictionaryWord, locale: string, matched?: string): SuggestedWord {
  const summary = brief(word);
  const localized = word.entries
    ?.flatMap((entry) => entry.senses ?? [])
    .flatMap((sense) => sense.definitions ?? [])
    .find((definition) => definition.lang === locale);
  return {
    ...summary,
    jlpt: word.jlpt,
    reading: summary.reading ? toHiragana(summary.reading) : null,
    gloss: locale === 'es' && localized?.text ? localized.text : matched || summary.gloss,
  };
}

async function lookupWords(term: string, locale: string, signal: AbortSignal): Promise<SuggestedWord[]> {
  const japanese = isWordQuery(term);
  if (!japanese && !isEnglishWordQuery(term)) return [];
  const path = japanese ? 'word-entry' : 'reverse';
  const value = japanese ? term : term.toLowerCase();
  const answer = await $fetch<WordEntryAnswer>(`/api/dictionary/${path}/${encodeURIComponent(value)}`, {
    query: { locale },
    signal,
    retry: 0,
  });
  if (!answer.entry) return [];
  const words = [summarize(answer.entry, locale, answer.entryMatched)];
  for (const other of answer.others) {
    const word = other.entry ? summarize(other.entry, locale, other.matched) : other;
    if (!words.some((item) => item.headword === word.headword && item.reading === word.reading)) words.push(word);
    if (words.length === 3) break;
  }
  return words;
}

function normalizeTitle(value: string) {
  return toHiragana(value.normalize('NFKC').toLowerCase()).replace(/[\s\p{P}]+/gu, '');
}

// A full title wins even when the same text has a dictionary meaning. Keep short
// or ambiguous prefixes word-first unless the reader has started a longer title.
function prefersMedia(text: string, media: MediaSummary[], words: SuggestedWord[]) {
  const key = normalizeTitle(text);
  if (!key) return false;
  const names = media
    .flatMap((item) => [item.nameJa, item.nameRomaji, item.nameEn])
    .filter(Boolean)
    .map(normalizeTitle);
  if (names.includes(key)) return true;
  if (isWordQuery(text) && words.length) return false;
  const phrase = /\s/u.test(text);
  if (
    !phrase &&
    (key.length < 3 ||
      words.some((word) => word.gloss?.split(/[,;]/).some((meaning) => normalizeTitle(meaning) === key)))
  )
    return false;
  return names.some((name) => name.startsWith(key));
}

/** A blank term also means the menu is closed or an operator owns the input. */
export function useSearchSuggestions(term: Ref<string>) {
  const { locale, t } = useI18n();
  const { mediaName } = useMediaName();
  const { isMediaHidden } = useHiddenMedia();
  const { visibleCategories } = useHiddenCategories();
  const sdk = useNadeshikoSdk();
  const words = shallowRef<SuggestedWord[]>([]);
  const titles = shallowRef<MediaSummary[]>([]);

  watch([term, locale], ([text, language], _, onCleanup) => {
    words.value = [];
    titles.value = [];
    if (!text) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      // Each source can fill its section independently. A failed suggestion must never block sentence search.
      void lookupWords(text, glossLanguageFor(language), signal)
        .then((rows) => {
          if (!signal.aborted) words.value = rows;
        })
        .catch(() => {});
      void sdk
        .searchMedia({ query: text, take: 8, filters: { category: visibleCategories.value } })
        .then((answer) => {
          if (!signal.aborted) titles.value = answer.media;
        })
        .catch(() => {});
    }, 220);
    onCleanup(() => {
      clearTimeout(timer);
      controller.abort();
    });
  });

  return computed<SearchSuggestion[]>(() => {
    const visible = titles.value
      .filter((item) => !isMediaHidden(item.publicId) && visibleCategories.value.includes(item.category))
      .slice(0, 4);
    const mediaRows = visible.map((media) => ({
      id: `search-media-${media.publicId}`,
      kind: 'media' as const,
      media,
      title: mediaName(media),
      category: t(CATEGORY_LABEL_KEYS[media.category]),
    }));
    const wordRows = words.value.map((word, index) => ({ id: `search-word-${index}`, kind: 'word' as const, word }));
    return prefersMedia(term.value, visible, words.value) ? [...mediaRows, ...wordRows] : [...wordRows, ...mediaRows];
  });
}
