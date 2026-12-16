/**
 * Picks which Anki field holds the vocabulary word for a vocabulary import, from sample notes. A mining note type
 * often lists `Sentence` first, and reading a sentence field matches almost nothing, so the guess looks at what the
 * fields hold instead of their order.
 */

type AnkiFields = Record<string, { value: string } | undefined>;

const HAS_JAPANESE = /[぀-ヿ㐀-鿿]/;
const SENTENCE_MARK = /[。、！？!?…,.\s　]/;
/** Longer than this is a phrase, not a dictionary headword. */
const MAX_WORD_LENGTH = 10;

/** Field text as the matcher sees it: no HTML, sound tags or bracket furigana. */
export function cleanFieldText(raw: string): string {
  return raw
    .replace(/\[sound:[^\]]*\]/g, '')
    .replace(/<rt\b[^>]*>.*?<\/rt>/gis, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\[[^\]]+\]/g, '')
    .trim();
}

export function looksLikeWord(raw: string): boolean {
  const text = cleanFieldText(raw);
  return (
    text.length > 0 && text.length <= MAX_WORD_LENGTH && HAS_JAPANESE.test(text) && !SENTENCE_MARK.test(text)
  );
}

/** Share of the non-empty sample values that look like a single word. */
export function wordFieldScore(values: readonly string[]): number {
  const filled = values.filter((v) => cleanFieldText(v));
  if (filled.length === 0) return 0;
  return filled.filter(looksLikeWord).length / filled.length;
}

/** Every field name across the sample's note types, in the order they first appear. */
export function sampleFieldNames(samples: readonly AnkiFields[]): string[] {
  const names = new Set<string>();
  for (const fields of samples) for (const name of Object.keys(fields)) names.add(name);
  return [...names];
}

/**
 * The likely word field: a conventional name when its values look like words, otherwise the field whose values look
 * most like words, otherwise a conventional name, otherwise the first field.
 */
export function pickWordField(
  fieldNames: readonly string[],
  samples: readonly AnkiFields[],
  preferred: readonly string[],
): string {
  const score = (name: string) => wordFieldScore(samples.map((f) => f[name]?.value ?? ''));
  const named = preferred.find((name) => fieldNames.includes(name));
  if (named && score(named) >= 0.5) return named;
  let best = '';
  let bestScore = 0;
  for (const name of fieldNames) {
    const s = score(name);
    if (s > bestScore) {
      best = name;
      bestScore = s;
    }
  }
  return best || named || fieldNames[0] || '';
}

/** For a note whose type has none of the expected fields: the Japanese value that looks most like a word. */
export function guessWordValue(fields: AnkiFields): string {
  let fallback = '';
  for (const entry of Object.values(fields)) {
    const value = entry?.value?.trim() ?? '';
    if (!value || !HAS_JAPANESE.test(value)) continue;
    if (looksLikeWord(value)) return value;
    if (!fallback || cleanFieldText(value).length < cleanFieldText(fallback).length) fallback = value;
  }
  return fallback;
}

/** Imports smaller than this are too small to call a low match rate a wrong field. */
export const LOW_MATCH_MIN_NOTES = 50;
export const LOW_MATCH_RATE = 0.2;

/** The match percentage when an import matched so little that the word field is probably wrong, else null. */
export function lowMatchPercent(result: { matched: number; ambiguous: number; unmatched: number }): number | null {
  const total = result.matched + result.ambiguous + result.unmatched;
  if (total <= LOW_MATCH_MIN_NOTES) return null;
  const rate = result.matched / total;
  return rate < LOW_MATCH_RATE ? Math.round(rate * 100) : null;
}
