import type { SdkSearchResponse } from '~/types/search';
import { minedWord } from './ankiWord';
import { resolveSearchResponse } from './resolvers';
import { tokensToAnkiFurigana } from './tokenEnrichment';
import { glossPreference } from './wordCard';
import { fetchWord } from './wordLookup';
import { escapeCardText } from './ankiCardPreview';

export type PreviewAudio = 'word-audio' | 'sentence-audio';
export interface CardSample {
  values: Record<string, string>;
  audio: Record<PreviewAudio, string | null>;
  image: string;
}

export async function loadCardSample(query: string, locale: string, signal: AbortSignal): Promise<CardSample | null> {
  const preference = glossPreference(locale, { en: 'show', es: 'show' });
  const [lookup, results] = await Promise.all([
    fetchWord({ lemma: query, surface: query, reading: '', pos: '' }, preference.labels).catch(() => null),
    $fetch<SdkSearchResponse>('/v1/search', {
      method: 'POST',
      signal,
      timeout: 8000,
      body: { query: { search: query }, filters: { contentRating: ['SAFE'] }, take: 10, include: ['media'] },
    }).catch(() => null),
  ]);
  if (signal.aborted) return null;
  const candidates = lookup?.candidates ?? [];
  const entry = candidates.find((item) => item.headword === query) ?? candidates[0];
  const clips = results
    ? resolveSearchResponse(results).results.filter(
        ({ segment }) => segment.contentRating === 'SAFE' && segment.textJa.content.includes(query),
      )
    : [];
  const clip =
    clips.find(({ segment }) => segment.urls?.audioUrl && segment.urls.imageUrl) ??
    clips.find(({ segment }) => segment.urls?.audioUrl) ??
    clips[0];
  if (!entry && !clip) return null;
  const segment = clip?.segment;
  const jp = segment?.textJa.content ?? '';
  const word = minedWord(entry ?? null, null, preference, jp);
  const image = segment?.urls?.imageUrl ?? '';
  const values: Record<string, string> = {
    word: word.word || query,
    'word-surface': query,
    'word-dictionary': word.dictionaryForm || query,
    'word-reading': word.reading,
    'word-reading-hiragana': word.readingHiragana,
    'word-reading-katakana': word.readingKatakana,
    'word-furigana': word.furigana || query,
    'word-info': word.info,
    'word-pitch': word.pitch,
    'word-pitch-num': word.pitchPositions,
    'word-pitch-categories': word.pitchCategories,
    'word-frequency': word.frequency,
    'word-jlpt': word.jlpt,
    definition: word.definition,
    'definition-first': word.definitionFirst,
    'sentence-jp': jp,
    'sentence-furigana': tokensToAnkiFurigana(jp, segment?.textJa.tokens ?? []),
    'sentence-en': segment?.textEn?.content ?? '',
    'sentence-es': segment?.textEs?.content ?? '',
    'sentence-info': clip?.media.nameEn || clip?.media.nameJa || '',
    content_jp_highlight: jp
      .split(query)
      .map(escapeCardText)
      .join('<b>' + escapeCardText(query) + '</b>'),
  };
  for (const [slug, html] of Object.entries(word.definitionsByDictionary)) values['definition:' + slug] = html;
  return { values, image, audio: { 'word-audio': word.audioUrl, 'sentence-audio': segment?.urls?.audioUrl ?? null } };
}
