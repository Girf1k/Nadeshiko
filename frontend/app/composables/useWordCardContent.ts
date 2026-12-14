import { computed } from 'vue';
import {
  cardForms,
  cardSenses,
  frequencySplit as frequencySplitOf,
  headwordFurigana,
  kanjiIn,
  pitchPatterns as pitchPatternsOf,
  type DictionaryWord,
  type GlossLanguage,
  type GlossPreference,
} from '~/utils/wordCard';
import type { EnrichedToken } from '~/utils/tokenEnrichment';
import { inflectionLine as joinInflection } from '~/utils/inflectionLabels';

// Use gloss language, not UI locale, so the badge matches the definitions around it.
const COMMON_LABEL: Record<GlossLanguage, string> = { en: 'Common', es: 'Frecuente' };

// Candidates are immutable and shared by lookup cache hits. Keep one presentation per
// candidate and let it expire with the candidate when the lookup cache evicts it.
const prepared = new WeakMap<DictionaryWord, { key: string; rows: ReturnType<typeof cardSenses> }>();

export function preparedWordSenses(word: DictionaryWord | null, preference: GlossPreference) {
  if (!word) return [];
  const key = JSON.stringify(preference);
  const previous = prepared.get(word);
  if (previous?.key === key) return previous.rows;
  const rows = cardSenses(word, preference);
  prepared.set(word, { key, rows });
  return rows;
}

/**
 * Everything the word card PRINTS, derived from the word it is showing.
 *
 * Pure: no state, no requests, no side effects -- each value is a function of
 * the picked word, the token the card opened on, and the reader's gloss
 * preference. That is what makes the card's rendering decisions testable without
 * mounting it, and it is why the lookup that produces `word` lives elsewhere.
 */
export function useWordCardContent(
  word: () => DictionaryWord | null,
  token: () => EnrichedToken | null,
  headword: () => string,
  glossLanguages: () => GlossPreference,
  hiddenDefinitionLanguages: () => readonly GlossLanguage[],
  hasCustomDictionaries: () => boolean = () => false,
  inflectionLanguage: () => GlossLanguage = () => 'en',
) {
  // 1. Head. The reading is the dictionary's, not the surface's: 焼けた reads
  // やけた, but the word above the senses is 焼ける, and printing it over the
  // inflected reading would be a lie.
  const headReading = computed(() => {
    const reading = word()?.reading || token()?.readingHiragana || '';
    // For この the reading IS この, so a second copy of it adds nothing.
    if (reading === headword()) return '';
    return reading;
  });

  /**
   * Use token furigana until the dictionary's alignment arrives so the headword does not change layout
   * mid-read.
   */
  const headFurigana = computed(() => {
    // Guarded: a candidate's furigana does not always spell that
    // candidate's headword. See `headwordFurigana`.
    const fromWord = headwordFurigana(word());
    if (fromWord.length > 0) return fromWord;

    // Only when the head IS the token's own surface. An inflected token shows its
    // dictionary form up here (食べている → 食べる), and the surface's ruby does not
    // align with a word it does not spell.
    const current = token();
    if (!current || current.displaySurface !== headword()) return [];
    return current.furigana.filter((seg) => seg.text).map((seg) => ({ text: seg.text, reading: seg.reading ?? '' }));
  });

  // 2. What this occurrence does to the dictionary form, outermost step first:
  // 食べさせられた is "past · potential / passive · causative" rather than one name
  // that would be true of only its last step.
  const inflectionLine = computed(() => {
    const current = token();
    if (!current || current.inflectionLabels.length === 0) return '';
    // The parser's labels in the page's language, like the part-of-speech chips. Surface and headword are already
    // visible, so omit the redundant conversion arrow.
    return joinInflection(current.inflectionLabels, inflectionLanguage());
  });

  // 3. Badges: how common the word is, in the three ways the dictionary knows.
  const badges = computed(() => {
    const found = word();
    if (!found) return [];
    const items: Array<{ id: string; text: string; kind: string }> = [];
    if (found.common) items.push({ id: 'common', text: COMMON_LABEL[glossLanguages().labels], kind: 'is-common' });
    if (found.jlpt) items.push({ id: 'jlpt', text: found.jlpt, kind: 'is-jlpt' });
    if (typeof found.frequency === 'number') items.push({ id: 'freq', text: `#${found.frequency}`, kind: 'is-freq' });
    return items;
  });

  /** The rank in each kind of media, behind the "#N" badge (`frequencySplit` in wordCard). */
  const frequencySplit = computed(() => frequencySplitOf(word()));

  const customFrequencies = computed(() => word()?.customFrequencies ?? []);

  /**
   * Limit pitch to two patterns so senses stay visible. Audio is per reading/accent at a
   * public URL; show a button only when that pattern has a recording.
   */
  const pitchPatterns = computed(() => pitchPatternsOf(word(), word()?.reading));

  // 5 and 6. The senses, and the kanji the headword is written with.
  const senses = computed(() => preparedWordSenses(word(), glossLanguages()));

  /** How many dictionaries this card is made of. One for every reader who has not
   *  uploaded custom dictionaries, which is what
   *  decides whether the senses are worth attributing at all. */
  const sourceCount = computed(() => new Set(senses.value.map((sense) => sense.dictionary)).size);

  /**
   * Name sources for multiple dictionaries or any linked/custom stack, where an unexpected fallback
   * dictionary otherwise appears unexplained.
   */
  const namesSources = computed(() => sourceCount.value > 1 || hasCustomDictionaries());

  /**
   * Merged expressions hide their constituent tokens; the parts row restores access. Offer only
   * resolved parts with ids, not inert chips.
   */
  const wordParts = computed(() => (word()?.parts ?? []).filter((part) => part.id));

  /** The other spellings this word is written with. Only from the detail call:
   *  identify carries them behind `include=forms`, which we do not send yet. */
  const forms = computed(() => cardForms(word()));

  /** An entry that exists but says nothing the reader can read, because they
   *  turned that language off. The card offers to show it anyway rather than
   *  looking empty for no visible reason. */
  const definitionsAreHidden = computed(
    () => word() !== null && senses.value.length === 0 && hiddenDefinitionLanguages().length > 0,
  );

  const kanjiChips = computed(() => kanjiIn(headword()).map((character) => ({ character })));

  return {
    headReading,
    headFurigana,
    inflectionLine,
    badges,
    frequencySplit,
    customFrequencies,
    pitchPatterns,
    senses,
    sourceCount,
    namesSources,
    wordParts,
    forms,
    definitionsAreHidden,
    kanjiChips,
  };
}
