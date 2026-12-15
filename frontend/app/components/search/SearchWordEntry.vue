<script setup lang="ts">
import { mdiBookOpenPageVariantOutline, mdiChevronDown, mdiChevronUp, mdiDotsHorizontal, mdiTable } from '@mdi/js';
import {
  cardForms,
  cardSenses,
  frequencySplit,
  glossLanguageFor,
  headwordFurigana,
  pageGlossPreference,
  kanjiIn,
  pitchPatterns,
  type DictionaryWord,
} from '~/utils/wordCard';
import { buildConjugationTable } from '~/utils/japaneseConjugator';
import { inflectionLine as joinInflection } from '~/utils/inflectionLabels';
import { buildKanjiPath, buildWordSearchPath } from '~/utils/routes';
import { posthog } from '~/utils/posthogClient';
import { useWordEntryPreferences } from '~/composables/useWordEntryPreferences';
import type { DictionaryId } from '~/composables/useDictionaryLinks';
import ModalConjugations from '~/components/search/modal/ModalConjugations.vue';
import PitchPattern from '~/components/search/segment/PitchPattern.vue';
import YomitanContent from '~/components/search/segment/YomitanContent.vue';
import { type EntryBrief, toHiragana } from '#shared/utils/wordEntry';

/**
 * The dictionary entry above a word search (`/search/食べる`): what the word means, how it is read and said, how
 * common it is in each kind of media, its other spellings, the words and kanji it is made of. Server-rendered, so
 * the word's page on this site carries its definition as well as its sentences. Always Nadeshiko's own dictionary.
 *
 * Two zones on a wide screen: what the word is and means on the left, the reference matter (pitch, spellings,
 * parts, kanji) in a quieter column on the right; one column on a phone. A search that can be several words
 * (はし: 端, 橋, 箸) shows them as chips above the entry, and each opens in place.
 */
const props = withDefaults(
  defineProps<{
    entry: DictionaryWord;
    /** Other words the search can be (はし: 箸, 端). With their entry they open in place, else as a link. `matched` is
     * the meaning an English search found the word under (いただく: "to eat"), shown on its chip. */
    others?: Array<EntryBrief & { entry?: DictionaryWord; matched?: string }>;
    /** The meaning an English search found the entry under, for its chip; null for a Japanese search. */
    entryMatched?: string | null;
    /** The search when it is a conjugated form of the entry (食べた for 食べる); null otherwise. */
    inflectedFrom?: string | null;
    /** Each kanji's readings, meanings and JLPT level, by character (商: ショウ, "make a deal"). */
    kanjiInfo?: Record<
      string,
      {
        reading: string | null;
        meaning: string | null;
        readings?: string[];
        meanings?: string[];
        jlpt?: number | null;
      }
    >;
    /** The search, when the reader can follow its new sentences from here (task 52); null hides the button. */
    watchQuery?: string | null;
  }>(),
  {
    others: () => [],
    entryMatched: null,
    inflectedFrom: null,
    kanjiInfo: () => ({}),
    watchQuery: null,
  },
);

const { t, locale } = useI18n();
const localePath = useLocalePath();

/** How many senses show before "Show all": the entry introduces the sentences, it must not push them down. */
const SENSES_SHOWN = 3;
const ALL_SENSES = 40;

const preference = computed(() => pageGlossPreference(locale.value));

/** Which of the words the search can be is on show: 0 the entry, then the others in order. */
const selected = ref(0);
watch(
  () => props.entry,
  () => {
    selected.value = 0;
    allChips.value = false;
    collapsedDicts.value = {};
    expandedSenses.value = {};
    frequencyOpen.value = false;
  },
);

/** First English meaning, first synonym only: a chip is a hint, not a definition. From JMdict when it answers: a
 * reader's own monolingual dictionary would put a whole Japanese definition in the chip. */
const chipGloss = (word: DictionaryWord): string => {
  const entries = word.entries ?? [];
  const builtin = entries.filter((entry) => !entry.dictionary.startsWith('custom:'));
  const source = builtin.length > 0 && builtin.length < entries.length ? { ...word, entries: builtin } : word;
  return (
    cardSenses(source, preference.value, 3)
      .flatMap((sense) => sense.glosses)[0]
      ?.text.split(';')[0]
      ?.trim() ?? ''
  );
};

interface Choice {
  headword: string;
  reading: string;
  gloss: string;
  word: DictionaryWord | null;
}

const choices = computed<Choice[]>(() => {
  if (props.others.length === 0) return [];
  const readingOf = (reading?: string | null) => (reading ? toHiragana(reading) : '');
  return [
    { headword: props.entry.headword, reading: readingOf(props.entry.reading), gloss: props.entryMatched ?? chipGloss(props.entry), word: props.entry },
    ...props.others.map((other) => ({
      headword: other.headword,
      reading: readingOf(other.reading),
      gloss: other.matched ?? (other.entry ? chipGloss(other.entry) : (other.gloss?.split(';')[0]?.trim() ?? '')),
      word: other.entry ?? null,
    })),
  ];
});

/** How many chips show before "+N": a row to pick from, not a wall. The chosen one always shows. */
const CHIPS_SHOWN = 6;
const allChips = ref(false);
const shownChoices = computed(() =>
  choices.value
    .map((choice, index) => ({ choice, index }))
    .filter(({ index }) => allChips.value || index < CHIPS_SHOWN || index === selected.value),
);
const hiddenChips = computed(() => choices.value.length - shownChoices.value.length);

const shown = computed<DictionaryWord>(() => choices.value[selected.value]?.word ?? props.entry);
const { isEnabled: vocabEnabled } = useVocabulary();
/** The JMdict word the reader can mark from the header, when Smart Search is on. */
const stateWordId = computed<number | null>(() => {
  const w = shown.value;
  if (!vocabEnabled.value || w.dictionary !== 'jmdict') return null;
  const id = Number(w.sourceId);
  return Number.isInteger(id) && id > 0 ? id : null;
});
const isPrimary = computed(() => selected.value === 0);
const isReverse = computed(() => props.entryMatched !== null || props.others.some((other) => Boolean(other.matched)));

/** A word with kanji gets its reading on its chip: someone who searched in English may not read 喫する. */
const hasKanji = (text: string): boolean => /[\u3400-\u9fff\u3005]/.test(text);

/** The chips' row, to keep the chosen chip in view where it slides sideways. */
const choicesEl = ref<HTMLElement | null>(null);

function choose(index: number) {
  if (index !== selected.value) {
    posthog.capture('word_entry_interacted', {
      action: 'homograph_selected',
      index,
      total_choices: choices.value.length,
      is_reverse: isReverse.value,
    });
  }
  selected.value = index;
  collapsedDicts.value = {};
  expandedSenses.value = {};
  frequencyOpen.value = false;
  entryOpen.value = false;
  // On a phone the chips are one sliding row: keep the chosen one in view.
  // Only the row scrolls, never the page.
  nextTick(() => {
    const row = choicesEl.value;
    const chip = row?.querySelector<HTMLElement>('.word-entry__choice[aria-pressed="true"]');
    if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
    const offset = chip.getBoundingClientRect().left - row.getBoundingClientRect().left;
    const left = row.scrollLeft + offset - (row.clientWidth - chip.offsetWidth) / 2;
    row.scrollTo?.({ left: Math.max(0, left), behavior: 'smooth' });
  });
}

const everySense = computed(() => cardSenses(shown.value, preference.value, ALL_SENSES));

/**
 * Yomitan-style dictionary groups: each dictionary gets its own collapsible header (name + language badge)
 * and its own expand/clamp toggle for long entries, in the reader's dictionary stack order.
 */
const collapsedDicts = ref<Record<string, boolean>>({});
const expandedSenses = ref<Record<string, boolean>>({});

const dictionaryGroups = computed(() => {
  const byName = new Map<string, typeof everySense.value>();
  for (const sense of everySense.value) {
    const key = sense.dictionary || 'JMdict';
    const list = byName.get(key);
    if (list) list.push(sense);
    else byName.set(key, [sense]);
  }
  return [...byName.entries()].map(([name, groupSenses]) => {
    const hasLongContent = groupSenses.some((sense) => sense.glosses.some((row) => row.structuredContent !== undefined));
    const canExpand = groupSenses.length > SENSES_SHOWN || hasLongContent;
    return {
      name,
      allSenses: groupSenses,
      total: groupSenses.length,
      hasLongContent,
      canExpand,
    };
  });
});

function isDictCollapsed(name: string): boolean {
  return Boolean(collapsedDicts.value[name]);
}

function toggleDict(name: string) {
  const next = !collapsedDicts.value[name];
  collapsedDicts.value = { ...collapsedDicts.value, [name]: next };
  posthog.capture('word_entry_interacted', {
    action: next ? 'dictionary_collapsed' : 'dictionary_expanded',
  });
}

function visibleSensesFor(group: (typeof dictionaryGroups.value)[number]) {
  return expandedSenses.value[group.name] ? group.allSenses : group.allSenses.slice(0, SENSES_SHOWN);
}

/** The sense's number for its badge: a circled ① reads as a plain 1 inside the circle the badge already draws. */
function senseBadge(number: string): string {
  const code = number.codePointAt(0) ?? 0;
  return number.length === 1 && code >= 0x2460 && code <= 0x2473 ? String(code - 0x2460 + 1) : number;
}

function toggleGroupSenses(name: string) {
  expandedSenses.value = { ...expandedSenses.value, [name]: !expandedSenses.value[name] };
}

const furigana = computed(() => headwordFurigana(shown.value));
const reading = computed(() => {
  const value = shown.value.reading ? toHiragana(shown.value.reading) : '';
  return value && value !== shown.value.headword ? value : '';
});

const { formatNumber } = useFormat();

/** In katakana, as the word card draws it, each with its recording when there is one. */
const pitch = computed(() => pitchPatterns(shown.value, shown.value.reading || shown.value.headword));

const { playingUrl, playHeadword, stopHeadword } = useHeadwordAudio('word-entry');
// A clip belongs to the word shown: switching to a homograph stops it.
watch(shown, stopHeadword);

const byCategory = computed(() => frequencySplit(shown.value));
/** The card's inflection line (useWordCardContent): the labels outermost first, joined the same way. */
const inflectionLine = computed(() => joinInflection(props.entry.inflection ?? [], glossLanguageFor(locale.value)));

/** The rank by kind of media, behind the "#N ▾" badge as on the card. */
const frequencyOpen = ref(false);

const { prefs, setPref } = useWordEntryPreferences();
const settingsOpen = ref(false);
const conjugationsOpen = ref(false);
const settingsEl = ref<HTMLElement | null>(null);
const localCollapsed = ref<boolean | null>(null);
const isCollapsed = computed(() => localCollapsed.value ?? prefs.collapsed);
const conjugations = computed(() => buildConjugationTable(shown.value));

watch(
  () => props.entry,
  () => {
    localCollapsed.value = null;
    conjugationsOpen.value = false;
    entryOpen.value = false;
  },
);

/**
 * The entry is never taller than a sentence card (`--segment-card-height`): it introduces the sentences, it must
 * not push them down. What does not fit fades out at the card's height until the reader opens the whole entry.
 * The server renders the capped height, so nothing moves on hydration; only whether it overflows is measured here.
 */
const entryOpen = ref(false);
const overflows = ref(false);
const bodyEl = ref<HTMLElement | null>(null);
let bodyObserver: ResizeObserver | null = null;

function measureOverflow() {
  const body = bodyEl.value;
  overflows.value = !entryOpen.value && body !== null && body.scrollHeight > body.clientHeight + 1;
}

watch(bodyEl, (body, previous) => {
  if (typeof ResizeObserver === 'undefined') return;
  bodyObserver ??= new ResizeObserver(measureOverflow);
  if (previous) bodyObserver.unobserve(previous);
  if (body) bodyObserver.observe(body);
  measureOverflow();
});

onBeforeUnmount(() => bodyObserver?.disconnect());

// The body's own box does not resize when its content grows past the cap: re-measure on any change inside it.
watch(
  () => [selected.value, entryOpen.value, expandedSenses.value, collapsedDicts.value, frequencyOpen.value],
  () => nextTick(measureOverflow),
);

/** The reader's other dictionaries for this word, the ones the word card offers too, in the order settings list them. */
const { presets: dictionaryPresets, isDictionaryEnabled } = useDictionaryLinks();
const dictionaryLinks = computed(() =>
  dictionaryPresets
    .filter((preset) => isDictionaryEnabled(preset.id))
    .map((preset) => ({
      id: preset.id,
      label: preset.label,
      href: preset.buildUrl(
        shown.value.headword,
        toHiragana(shown.value.reading ?? ''),
        glossLanguageFor(locale.value),
        'word-entry',
      ),
    })),
);

function reportDictionaryClick(dictionary: DictionaryId, position: number) {
  posthog.capture('dictionary_link_clicked', {
    dictionary,
    surface: 'word-entry',
    outcome: 'shown',
    position,
    alternatives_enabled: dictionaryLinks.value.length,
    lemma: shown.value.headword,
  });
}

function toggleEntryOpen() {
  entryOpen.value = !entryOpen.value;
  posthog.capture('word_entry_interacted', { action: entryOpen.value ? 'entry_opened' : 'entry_closed' });
}

function toggleCollapsed() {
  const next = !isCollapsed.value;
  localCollapsed.value = next;
  posthog.capture('word_entry_interacted', { action: next ? 'collapsed' : 'expanded' });
}

function toggleFrequency() {
  const next = !frequencyOpen.value;
  frequencyOpen.value = next;
  if (next) {
    posthog.capture('word_entry_interacted', {
      action: 'frequency_breakdown_opened',
      categories: byCategory.value.length,
    });
  }
}

function openConjugations() {
  conjugationsOpen.value = true;
  posthog.capture('word_entry_interacted', { action: 'conjugations_opened' });
}

function onDocumentClick(event: MouseEvent) {
  if (!settingsOpen.value) return;
  if (settingsEl.value && !settingsEl.value.contains(event.target as Node)) {
    settingsOpen.value = false;
  }
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && settingsOpen.value) {
    settingsOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onDocumentKeydown);
});

/** Other written forms for the word (including kana readings), so "Also written" stays visible even without shares. */
const otherForms = computed(() =>
  cardForms(shown.value).filter((form) => form !== shown.value.headword),
);
const hasFormShares = computed(() => (shown.value.forms ?? []).some((f) => typeof f.share === 'number' && f.share > 0));
const formItems = computed(() => {
  if (otherForms.value.length === 0) return [];
  const byText = new Map((shown.value.forms ?? []).map((f) => [f.text, f]));
  const texts = hasFormShares.value ? [shown.value.headword, ...otherForms.value] : otherForms.value;
  return texts.map((text) => {
    const meta = byText.get(text);
    return {
      text,
      isCurrent: text === shown.value.headword,
      frequency: meta?.frequency,
      share: meta?.share,
    };
  });
});
const formatFormShare = (share?: number): string => {
  if (typeof share !== 'number' || share <= 0) return '';
  const pct = Math.round(share * 100);
  return pct < 1 ? '<1%' : `${pct}%`;
};
const parts = computed(() => (shown.value.parts ?? []).filter((part) => part.lemma));
const kanji = computed(() => kanjiIn(shown.value.headword));
const kanjiReadingText = (character: string): string => {
  const info = props.kanjiInfo[character];
  if (info?.readings && info.readings.length > 0) return info.readings.slice(0, 2).join(' · ');
  return info?.reading ?? '';
};
const kanjiMeaningText = (character: string): string => {
  const info = props.kanjiInfo[character];
  if (info?.meanings && info.meanings.length > 0) return info.meanings.slice(0, 2).join(', ');
  return info?.meaning ?? '';
};
const firstGlossPreview = computed(() => everySense.value[0]?.glosses[0]?.text ?? '');

const wordPath = (word: string) => localePath(buildWordSearchPath(word));
const kanjiPath = (character: string) => localePath(buildKanjiPath(character));
const dictionariesPath = computed(() => localePath(userStore().isLoggedIn ? '/tools/dictionaries' : '/mining/dictionaries'));

/** Groups JMdict part-of-speech codes into distinct calm chip tones (verb / noun / adj / other). */
function posChipTone(code?: string): 'verb' | 'noun' | 'adj' | 'other' {
  if (!code) return 'other';
  if (/^(v[1245]|vk|vs|vi|vt|vn|vr|vz|aux-v|cop)/.test(code)) return 'verb';
  if (/^(n($|-)|pn|num|ctr)/.test(code)) return 'noun';
  if (/^(adj-|aux-adj)/.test(code)) return 'adj';
  return 'other';
}
</script>

<template>
  <div class="word-entry-wrap">
    <section class="word-entry" :aria-label="$t('wordEntry.label')" data-testid="word-entry">
      <!-- Homographs: the search can be several words (はし: 端, 橋, 箸). Each opens in the entry below, in place. -->
      <fieldset v-if="choices.length > 1" ref="choicesEl" class="word-entry__choices" data-testid="word-entry-others">
        <legend class="sr-only">{{ $t('wordEntry.others') }}</legend>
        <template v-for="{ choice, index } in shownChoices" :key="choice.headword">
          <button
            v-if="choice.word"
            type="button"
            class="word-entry__choice"
            :class="{ 'is-active': index === selected }"
            :aria-pressed="index === selected"
            data-testid="word-entry-other"
            @click="choose(index)"
          >
            <ruby v-if="choice.reading && hasKanji(choice.headword)" class="word-entry__choice-word" lang="ja">{{
              choice.headword
            }}<rt>{{ choice.reading }}</rt></ruby>
            <span v-else class="word-entry__choice-word" lang="ja">{{ choice.headword }}</span>
            <span v-if="choice.gloss" class="word-entry__choice-gloss">{{ choice.gloss }}</span>
          </button>
          <NuxtLink v-else :to="wordPath(choice.headword)" class="word-entry__choice" data-testid="word-entry-other">
            <ruby v-if="choice.reading && hasKanji(choice.headword)" class="word-entry__choice-word" lang="ja">{{
              choice.headword
            }}<rt>{{ choice.reading }}</rt></ruby>
            <span v-else class="word-entry__choice-word" lang="ja">{{ choice.headword }}</span>
            <span v-if="choice.gloss" class="word-entry__choice-gloss">{{ choice.gloss }}</span>
          </NuxtLink>
        </template>
        <button
          v-if="hiddenChips > 0"
          type="button"
          class="word-entry__choice word-entry__choice--more"
          :aria-expanded="false"
          data-testid="word-entry-more-chips"
          @click="allChips = true"
        >
          +{{ hiddenChips }}
        </button>
      </fieldset>

      <div class="word-entry__header" :class="{ 'is-collapsed': isCollapsed }">
        <div class="word-entry__title">
          <span class="word-entry__word" lang="ja">
            <template v-if="furigana.length > 0">
              <template v-for="(segment, index) in furigana" :key="index">
                <ruby v-if="segment.reading">{{ segment.text }}<rt>{{ segment.reading }}</rt></ruby>
                <template v-else>{{ segment.text }}</template>
              </template>
            </template>
            <template v-else>{{ shown.headword }}</template>
          </span>
          <span v-if="reading && furigana.length === 0" class="word-entry__reading" lang="ja">{{ reading }}</span>
        </div>

        <!-- How the word is said: row 2 on mobile so actions stay top-right; beside the headword on >= 640px. -->
        <span
          v-if="pitch.length > 0"
          class="word-entry__pitch-line"
          :title="$t('tokenTooltip.pitchAccent')"
          data-testid="word-entry-pitch"
        >
          <PitchPattern
            v-for="(pattern, index) in pitch"
            :key="index"
            class="word-entry__pitch-pattern"
            :pattern="pattern"
            :playing="playingUrl === pattern.audioUrl"
            :scale="0.8"
            @play="playHeadword"
          />
        </span>

        <span v-if="isCollapsed && firstGlossPreview" class="word-entry__collapsed-gloss">
          {{ firstGlossPreview }}
        </span>

        <div
          v-if="shown.common || shown.jlpt || typeof shown.frequency === 'number'"
          class="word-entry__meta"
        >
          <div class="word-entry__badges">
            <span v-if="shown.common" class="word-entry__badge is-common">{{ $t('wordEntry.common') }}</span>
            <span v-if="shown.jlpt" class="word-entry__badge is-jlpt">{{ shown.jlpt }}</span>
            <button
              v-if="typeof shown.frequency === 'number' && byCategory.length > 0"
              type="button"
              class="word-entry__badge is-freq word-entry__badge--button"
              :aria-expanded="frequencyOpen"
              :title="$t('tokenTooltip.frequencyByCategory')"
              data-testid="word-entry-rank"
              @click="toggleFrequency"
            >#{{ formatNumber(shown.frequency) }} <span aria-hidden="true">{{ frequencyOpen ? '▴' : '▾' }}</span></button>
            <span v-else-if="typeof shown.frequency === 'number'" class="word-entry__badge is-freq" data-testid="word-entry-rank">
              #{{ formatNumber(shown.frequency) }}
            </span>
          </div>
        </div>

        <div class="word-entry__header-actions">
          <SearchWordStateControl v-if="stateWordId" :word-id="stateWordId" where="word-entry" size="entry" />
          <SearchWordWatchButton v-if="watchQuery" :query="watchQuery" mode="NEW_SENTENCES" />
          <span v-if="stateWordId || watchQuery" class="word-entry__actions-sep" aria-hidden="true" />

          <button
            v-if="conjugations"
            type="button"
            class="word-entry__icon-btn"
            :aria-label="$t('wordEntry.conjugations.button')"
            :title="$t('wordEntry.conjugations.button')"
            data-testid="word-entry-conjugations-btn"
            @click="openConjugations"
          >
            <svg class="word-entry__icon-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path :d="mdiTable" />
            </svg>
          </button>

          <div ref="settingsEl" class="word-entry__settings-wrap">
            <button
              type="button"
              class="word-entry__icon-btn"
              :class="{ 'is-open': settingsOpen }"
              :aria-label="$t('wordEntry.settings.title')"
              :title="$t('wordEntry.settings.title')"
              :aria-expanded="settingsOpen"
              aria-haspopup="menu"
              data-testid="word-entry-settings-btn"
              @click.stop="settingsOpen = !settingsOpen"
            >
              <svg class="word-entry__icon-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path :d="mdiDotsHorizontal" />
              </svg>
            </button>

            <div
              v-if="settingsOpen"
              class="word-entry__settings-menu"
              role="menu"
              data-testid="word-entry-settings-menu"
            >
              <div class="word-entry__settings-title">{{ $t('wordEntry.settings.title') }}</div>

              <label class="word-entry__settings-row">
                <span>{{ $t('wordEntry.settings.collapsed') }}</span>
                <input
                  type="checkbox"
                  class="word-entry__switch"
                  :checked="prefs.collapsed"
                  data-testid="word-entry-pref-collapsed"
                  @change="
                    setPref('collapsed', ($event.target as HTMLInputElement).checked);
                    localCollapsed = null;
                  "
                />
              </label>

              <div class="word-entry__settings-footer">
                <NuxtLink
                  :to="dictionariesPath"
                  class="word-entry__settings-link"
                  data-testid="word-entry-manage-dicts"
                  @click="settingsOpen = false"
                >
                  <svg class="word-entry__icon-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path :d="mdiBookOpenPageVariantOutline" />
                  </svg>
                  <span>{{ $t('wordEntry.settings.manageDictionaries') }}</span>
                </NuxtLink>
              </div>
            </div>
          </div>

          <button
            type="button"
            class="word-entry__icon-btn"
            :aria-label="isCollapsed ? $t('wordEntry.settings.expand') : $t('wordEntry.settings.collapse')"
            :title="isCollapsed ? $t('wordEntry.settings.expand') : $t('wordEntry.settings.collapse')"
            :aria-expanded="!isCollapsed"
            data-testid="word-entry-collapse"
            @click="toggleCollapsed"
          >
            <svg class="word-entry__icon-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path :d="isCollapsed ? mdiChevronDown : mdiChevronUp" />
            </svg>
          </button>
        </div>

        <!-- A conjugated search (食べた) says what the conjugation does, as the card does for a word met in a
             sentence: "past", "negative · polite". Same labels, from the same parser. -->
        <p
          v-if="!isCollapsed && isPrimary && inflectedFrom && inflectionLine"
          class="word-entry__inflection"
          data-testid="word-entry-inflected"
        >
          {{ inflectionLine }}
        </p>

        <ul
          v-if="!isCollapsed && frequencyOpen && byCategory.length > 0"
          class="word-entry__freq-split"
          :aria-label="$t('tokenTooltip.frequencyByCategory')"
          data-testid="word-entry-ranks"
        >
          <li v-for="split in byCategory" :key="split.category">
            {{ t(split.labelKey) }} <strong class="tabular-nums">#{{ formatNumber(split.rank) }}</strong>
          </li>
        </ul>
      </div>

      <div
        v-if="!isCollapsed"
        ref="bodyEl"
        class="word-entry__body"
        :class="{ 'is-open': entryOpen, 'is-overflowing': overflows }"
        data-testid="word-entry-body"
      >
        <div
          class="word-entry__content"
          :class="{ 'has-kanji': kanji.length > 0, 'has-many-kanji': kanji.length >= 4 }"
        >
        <div class="word-entry__main">
          <div
            v-for="group in dictionaryGroups"
            :key="group.name"
            class="word-entry__dict-group"
            :class="{ 'is-collapsed': isDictCollapsed(group.name) }"
            data-testid="word-entry-dict-group"
          >
            <button
              type="button"
              class="word-entry__dict-header"
              :aria-expanded="!isDictCollapsed(group.name)"
              data-testid="word-entry-source"
              @click="toggleDict(group.name)"
            >
              <svg
                class="word-entry__dict-chevron"
                :class="{ 'is-collapsed': isDictCollapsed(group.name) }"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path :d="mdiChevronDown" />
              </svg>
              <span class="word-entry__dict-name">{{ group.name }}</span>
              <span v-if="isDictCollapsed(group.name)" class="word-entry__dict-count">({{ group.total }})</span>
            </button>

            <div
              v-if="!isDictCollapsed(group.name)"
              class="word-entry__dict-body"
            >
              <ol
                class="word-entry__senses"
                :class="{ 'is-clamped': group.hasLongContent && !expandedSenses[group.name] }"
                data-testid="word-entry-senses"
              >
                <li
                  v-for="(sense, index) in visibleSensesFor(group)"
                  :key="index"
                  class="word-entry__sense"
                  :class="`is-indent-${sense.indent}`"
                >
                  <span class="word-entry__sense-number">{{ senseBadge(sense.number) }}</span>
                  <div class="word-entry__sense-body">
                    <div v-if="sense.partsOfSpeech.length > 0 || sense.tags.length > 0" class="word-entry__chips">
                      <span
                        v-for="chip in sense.partsOfSpeech"
                        :key="`p-${chip.label}`"
                        class="word-entry__chip"
                        :class="`word-entry__chip--pos-${posChipTone(chip.code)}`"
                        :title="chip.title"
                      >{{ chip.label }}</span>
                      <span
                        v-for="chip in sense.tags"
                        :key="`t-${chip.label}`"
                        class="word-entry__chip"
                        :class="`word-entry__chip--${chip.category}`"
                        :title="chip.title"
                      >{{ chip.label }}</span>
                    </div>
                    <div class="word-entry__sense-inline">
                      <span v-for="row in sense.glosses" :key="row.lang" class="word-entry__gloss-row">
                        <YomitanContent v-if="row.structuredContent !== undefined" :content="row.structuredContent" />
                        <span v-else class="word-entry__gloss">{{ row.text }}</span>
                      </span>
                    </div>
                    <span v-for="note in sense.notes" :key="note" class="word-entry__note">{{ note }}</span>
                    <span v-if="sense.seeAlso?.length" class="word-entry__xrefs" data-testid="word-entry-see-also">
                      <span class="word-entry__xref-label">{{ $t('wordEntry.seeAlso') }}</span>
                      <template v-for="(refItem, rIdx) in sense.seeAlso" :key="refItem.text">
                        <span v-if="rIdx > 0" class="word-entry__xref-sep">, </span>
                        <NuxtLink :to="wordPath(refItem.text)" class="word-entry__xref-link" lang="ja">
                          {{ refItem.text }}<span v-if="refItem.reading" class="word-entry__xref-reading"> ({{ refItem.reading }})</span>
                        </NuxtLink>
                      </template>
                    </span>
                    <span v-if="sense.antonyms?.length" class="word-entry__xrefs" data-testid="word-entry-antonyms">
                      <span class="word-entry__xref-label">{{ $t('wordEntry.antonym') }}</span>
                      <template v-for="(refItem, rIdx) in sense.antonyms" :key="refItem.text">
                        <span v-if="rIdx > 0" class="word-entry__xref-sep">, </span>
                        <NuxtLink :to="wordPath(refItem.text)" class="word-entry__xref-link" lang="ja">
                          {{ refItem.text }}<span v-if="refItem.reading" class="word-entry__xref-reading"> ({{ refItem.reading }})</span>
                        </NuxtLink>
                      </template>
                    </span>
                  </div>
                </li>
              </ol>
              <button
                v-if="group.canExpand"
                type="button"
                class="word-entry__more"
                :aria-expanded="Boolean(expandedSenses[group.name])"
                data-testid="word-entry-more"
                @click="toggleGroupSenses(group.name)"
              >
                {{
                  expandedSenses[group.name]
                    ? $t('wordEntry.fewerSenses')
                    : group.total > SENSES_SHOWN
                      ? $t('wordEntry.allSenses', { count: group.total })
                      : $t('wordEntry.showMore')
                }}
                <span aria-hidden="true">{{ expandedSenses[group.name] ? '▴' : '▾' }}</span>
              </button>
            </div>
          </div>

          <!-- Another word than the one searched is on show: its own sentences are one click away. -->
          <NuxtLink v-if="!isPrimary" :to="wordPath(shown.headword)" class="word-entry__search" data-testid="word-entry-search">
            {{ $t('tokenTooltip.moreSentences') }} →
          </NuxtLink>
        </div>

        <aside v-if="kanji.length > 0" class="word-entry__kanji-aside">
          <div class="word-entry__section word-entry__kanji">
            <span class="word-entry__label">{{ $t('kanjiIndex.title') }}</span>
            <ul
              class="word-entry__kanji-list"
              :class="{ 'is-compact': kanji.length >= 4 }"
            >
              <li
                v-for="character in kanji"
                :key="character"
                class="word-entry__kanji-row"
              >
                <NuxtLink
                  :to="kanjiPath(character)"
                  class="word-entry__kanji-link"
                  lang="ja"
                  data-testid="word-entry-kanji"
                >{{ character }}</NuxtLink>
                <div
                  v-if="kanjiReadingText(character) || kanjiMeaningText(character)"
                  class="word-entry__kanji-meta"
                >
                  <span v-if="kanjiReadingText(character)" class="word-entry__kanji-reading" lang="ja">{{
                    kanjiReadingText(character)
                  }}</span>
                  <span v-if="kanjiMeaningText(character)" class="word-entry__kanji-meaning">{{
                    kanjiMeaningText(character)
                  }}</span>
                </div>
              </li>
            </ul>
          </div>
        </aside>
        </div>

        <footer
          v-if="formItems.length > 0 || parts.length > 0 || dictionaryLinks.length > 0 || entryOpen"
          class="word-entry__footer"
        >
          <div v-if="formItems.length > 0" class="word-entry__footer-group word-entry__forms">
            <span class="word-entry__label word-entry__forms-label">{{ $t('wordEntry.forms') }}</span>
            <div class="word-entry__row word-entry__forms-list" :class="{ 'has-shares': hasFormShares }">
              <template v-for="item in formItems" :key="item.text">
                <span
                  v-if="item.isCurrent"
                  class="word-entry__form is-current"
                  :title="typeof item.frequency === 'number' ? `#${formatNumber(item.frequency)}` : undefined"
                  lang="ja"
                  data-testid="word-entry-form"
                >
                  <span class="word-entry__form-head">
                    <span>{{ item.text }}</span>
                    <span v-if="formatFormShare(item.share)" class="word-entry__form-share">{{
                      formatFormShare(item.share)
                    }}</span>
                  </span>
                </span>
                <NuxtLink
                  v-else
                  :to="wordPath(item.text)"
                  class="word-entry__form"
                  :title="typeof item.frequency === 'number' ? `#${formatNumber(item.frequency)}` : undefined"
                  lang="ja"
                  data-testid="word-entry-form"
                >
                  <span class="word-entry__form-head">
                    <span>{{ item.text }}</span>
                    <span v-if="formatFormShare(item.share)" class="word-entry__form-share">{{
                      formatFormShare(item.share)
                    }}</span>
                  </span>
                </NuxtLink>
              </template>
            </div>
          </div>

          <div v-if="parts.length > 0" class="word-entry__footer-group word-entry__parts">
            <span class="word-entry__label word-entry__parts-label">{{ $t('tokenTooltip.parts') }}</span>
            <div class="word-entry__row">
              <NuxtLink
                v-for="part in parts"
                :key="part.id || part.lemma"
                :to="wordPath(part.lemma)"
                class="word-entry__part"
                lang="ja"
                data-testid="word-entry-part"
              >{{ part.text }}</NuxtLink>
            </div>
          </div>

          <div v-if="dictionaryLinks.length > 0" class="word-entry__footer-group word-entry__lookup">
            <span class="word-entry__label">{{ $t('tokenTooltip.lookupIn') }}</span>
            <div class="word-entry__row">
              <a
                v-for="(link, index) in dictionaryLinks"
                :key="link.id"
                :href="link.href"
                target="_blank"
                rel="noopener noreferrer"
                class="word-entry__part"
                data-testid="word-entry-lookup"
                @click="reportDictionaryClick(link.id, index)"
              >{{ link.label }}</a>
            </div>
          </div>

          <!-- Once open, the way back is a quiet link at the end of the footer row, not a button of its own. -->
          <button
            v-if="entryOpen"
            type="button"
            class="word-entry__close"
            aria-expanded="true"
            data-testid="word-entry-open"
            @click="toggleEntryOpen"
          >
            {{ $t('wordEntry.fewerSenses') }}
            <span aria-hidden="true">▴</span>
          </button>
        </footer>
      </div>

      <button
        v-if="!isCollapsed && overflows && !entryOpen"
        type="button"
        class="word-entry__open"
        aria-expanded="false"
        data-testid="word-entry-open"
        @click="toggleEntryOpen"
      >
        {{ $t('wordEntry.showMore') }}
        <span aria-hidden="true">▾</span>
      </button>

      <ModalConjugations
        v-if="conjugations"
        :open="conjugationsOpen"
        :table="conjugations"
        @close="conjugationsOpen = false"
      />
    </section>
  </div>
</template>

<style scoped>
/* Colours and chips are the word card's (SegmentTokenText.vue, `.token-tooltip__*`); sizes are larger, for a page. */
/* The chips above, then the entry's card. */
.word-entry-wrap {
  min-width: 0;
  max-width: 100%;
  margin: 8px 16px 12px;
}

@media (min-width: 768px) {
  .word-entry-wrap {
    margin: 10px 0 14px;
  }
}

.word-entry {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  max-width: 100%;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  color: var(--ink);
}

/* Homograph chips: an integrated top bar inside the card; only the chosen one has colour. */
.word-entry__choices {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  margin: 0;
  padding: 8px 14px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
}

/* The word's last line, its kanji under any furigana, sits on one baseline at the chip's foot: 食べる with its
   reading and いただく without one read as one line across the row. */
.word-entry__choice {
  display: inline-flex;
  align-items: last baseline;
  gap: 6px;
  max-width: 100%;
  padding: 4px 12px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-faint);
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.word-entry__choice--more {
  /* No word to line up with: centred in a chip as tall as the others. */
  align-self: stretch;
  align-items: center;
  color: var(--ink-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.word-entry__choice:hover,
.word-entry__choice:focus-visible {
  background: color-mix(in srgb, var(--ink) 7%, transparent);
  color: var(--ink-muted);
}

.word-entry__choice.is-active {
  border-color: var(--line-strong);
  background: color-mix(in srgb, var(--ink) 11%, transparent);
  color: var(--ink);
}

/* On a phone the chips are one row that slides sideways, so the entry and the first sentences stay on the first
   screen; the right edge fades to show there is more. */
@media (max-width: 767px) {
  .word-entry__choices {
    flex-wrap: nowrap;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
    mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
  }

  .word-entry__choices::-webkit-scrollbar {
    display: none;
  }

  .word-entry__choice {
    flex: none;
    scroll-snap-align: center;
  }

  .word-entry__choice-gloss {
    max-width: 10em;
  }
}

.word-entry__choice-word rt {
  font-size: 10px;
  font-weight: 400;
  color: var(--ink-muted);
}


.word-entry__choice-word {
  font-size: 14px;
  font-weight: 600;
  color: rgb(var(--c-white));
}

.word-entry__choice-gloss {
  max-width: 14em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

/* Header bar: word + pitch on the left, badges + actions anchored to the top-right on >= 640px */
.word-entry__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 11px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
}

.word-entry__header.is-collapsed {
  border-bottom: 0;
}

.word-entry__title {
  order: 1;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  min-width: 0;
}

.word-entry__header-actions {
  order: 2;
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.word-entry__pitch-line {
  order: 3;
  flex: 1 0 100%;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  max-width: 100%;
  overflow-x: auto;
}

.word-entry__meta {
  order: 4;
  flex: 1 0 100%;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.word-entry__collapsed-gloss {
  order: 5;
  flex: 1 0 100%;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ink-muted);
}

@media (min-width: 640px) {
  .word-entry__pitch-line {
    order: 2;
    flex: 0 1 auto;
  }

  .word-entry__collapsed-gloss {
    order: 3;
    flex: 1 1 0%;
  }

  /* Word, pitch and tags on the left; the actions span both rows, centred on the right. */
  .word-entry__header {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    align-items: center;
  }

  .word-entry__title {
    grid-column: 1;
    grid-row: 1;
  }

  .word-entry__pitch-line {
    grid-column: 2;
    grid-row: 1;
  }

  .word-entry__collapsed-gloss {
    grid-column: 3;
    grid-row: 1;
  }

  .word-entry__meta {
    grid-column: 1 / 4;
    grid-row: 2;
  }

  .word-entry__header-actions {
    grid-column: 4;
    grid-row: 1 / 3;
    align-self: center;
  }

  .word-entry__inflection,
  .word-entry__freq-split {
    grid-column: 1 / -1;
  }
}

.word-entry__actions-sep {
  width: 1px;
  height: 20px;
  margin: 0 2px;
  background: var(--line);
}

@media (min-width: 768px) {
  .word-entry__header {
    padding: 12px 20px;
  }
}

.word-entry__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-faint);
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.word-entry__icon-btn:hover,
.word-entry__icon-btn:focus-visible,
.word-entry__icon-btn.is-open {
  background: var(--surface-lift);
  color: var(--ink);
}

.word-entry__icon-svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

/* Settings popover */
.word-entry__settings-wrap {
  position: relative;
}

.word-entry__settings-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
  width: 248px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.35);
}

.word-entry__settings-title {
  padding: 4px 8px 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  margin-bottom: 4px;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-faint);
}

.word-entry__settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.word-entry__settings-row:hover {
  background: var(--surface-lift);
}

.word-entry__switch {
  appearance: none;
  position: relative;
  width: 32px;
  height: 18px;
  flex-shrink: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ink) 20%, var(--background));
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.word-entry__switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: rgb(var(--c-white));
  transition: transform 0.15s ease;
}

.word-entry__switch:checked {
  background: rgb(var(--c-brand));
}

.word-entry__switch:checked::after {
  transform: translateX(14px);
}

.word-entry__settings-footer {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
}

.word-entry__settings-link {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-soft);
  transition: background-color 0.12s ease;
}

.word-entry__settings-link:hover {
  background: color-mix(in srgb, var(--accent-soft) 12%, transparent);
}

/* Body: definitions left + Kanji right, then a sleek horizontal footer bar for Also written & Parts */
.word-entry__body {
  display: flex;
  flex-direction: column;
}

/* Never taller than a sentence card: the chips and the header keep their height, the body takes what is left and
   fades out at the card's edge. The section itself does not clip, so the settings menu still drops below it.
   On a phone the header stacks (word, pitch, chips) and the card is one column, so the cap is taller there; without
   it the entry filled the whole first screen and no sentence showed until the reader scrolled. */
.word-entry {
  max-height: 22rem;
}

@media (min-width: 650px) {
  .word-entry {
    max-height: var(--segment-card-height);
  }
}

.word-entry:has(.word-entry__body.is-open) {
  max-height: none;
}

.word-entry__choices,
.word-entry__header {
  flex: none;
}

.word-entry__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.word-entry__body.is-open {
  overflow: visible;
}

.word-entry__body.is-overflowing {
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 3.5rem), transparent);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 3.5rem), transparent);
}

/* Opens the whole entry, over the fade while it is capped. */
.word-entry__open {
  position: absolute;
  bottom: 8px;
  left: 50%;
  translate: -50% 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  cursor: pointer;
  transition: color 0.12s ease, border-color 0.12s ease;
}

.word-entry__open:hover,
.word-entry__open:focus-visible {
  color: var(--ink);
  border-color: var(--line-strong);
}

.word-entry__close {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  align-self: flex-end;
  margin-left: auto;
  padding: 2px 0;
  border: 0;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  cursor: pointer;
  transition: color 0.12s ease;
}

@media (min-width: 640px) {
  .word-entry__close {
    align-self: center;
  }
}

.word-entry__close:hover,
.word-entry__close:focus-visible {
  color: var(--ink);
}

.word-entry__content {
  display: flex;
  flex-direction: column;
}

@media (min-width: 768px) {
  .word-entry__content.has-kanji {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 264px;
    align-items: stretch;
  }

  .word-entry__content.has-many-kanji {
    grid-template-columns: minmax(0, 1fr) minmax(360px, 45%);
  }
}

.word-entry__main {
  min-width: 0;
  padding: 16px 16px 18px;
}

@media (min-width: 768px) {
  .word-entry__main {
    padding: 16px 22px 18px;
  }
}

.word-entry__kanji-aside {
  padding: 14px 16px 16px;
  border-top: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
  background: color-mix(in srgb, var(--background) 24%, transparent);
}

@media (min-width: 768px) {
  .word-entry__kanji-aside {
    padding: 16px 20px;
    border-top: 0;
    border-left: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
  }
}

.word-entry__footer {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 11px 16px;
  border-top: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
}

@media (min-width: 640px) {
  .word-entry__footer {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 24px;
  }
}

@media (min-width: 768px) {
  .word-entry__footer {
    padding: 10px 22px;
  }
}

.word-entry__word {
  font-size: 30px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.02em;
  color: rgb(var(--c-white));
}

.word-entry__word rt {
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-muted);
}

.word-entry__reading {
  font-size: 15px;
  color: var(--accent-soft);
}

.word-entry__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.word-entry__inflection {
  order: 6;
  flex: 1 0 100%;
  margin: 0;
  font-size: 12px;
  color: var(--ink-faint);
}

.word-entry__badge {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

/* Tinted from the theme's own surface and ink, so the badges read softly in dark, light and the patron themes. */
.word-entry__badge.is-common {
  background: color-mix(in srgb, rgb(134 239 172) 10%, var(--surface));
  border-color: color-mix(in srgb, rgb(134 239 172) 20%, transparent);
  color: color-mix(in srgb, rgb(134 239 172) 42%, var(--ink));
}

.word-entry__badge.is-jlpt {
  background: color-mix(in srgb, rgb(147 197 253) 10%, var(--surface));
  border-color: color-mix(in srgb, rgb(147 197 253) 20%, transparent);
  color: color-mix(in srgb, rgb(147 197 253) 42%, var(--ink));
}

.word-entry__badge.is-freq {
  background: color-mix(in srgb, var(--background) 65%, var(--surface));
  border-color: var(--line);
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.word-entry__badge--button {
  cursor: pointer;
  font-family: inherit;
  transition: border-color 0.12s ease, color 0.12s ease;
}

.word-entry__badge--button:hover,
.word-entry__badge--button:focus-visible {
  border-color: color-mix(in srgb, var(--ink) 28%, transparent);
  color: var(--ink);
}

.word-entry__freq-split {
  order: 7;
  flex: 1 0 100%;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin: 2px 0 0;
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--background) 45%, transparent);
  list-style: none;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.word-entry__freq-split strong {
  color: var(--ink);
  font-weight: 600;
}

/* Senses: compact, inline POS chips right after the gloss */
.word-entry__senses {
  margin: 0;
  padding-left: 0;
  list-style: none;
}

/* Yomitan-style collapsible dictionary groups */
.word-entry__dict-group + .word-entry__dict-group {
  margin-top: 16px;
}

.word-entry__dict-header {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px 2px 2px;
  margin-left: -4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-muted);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: color 0.12s ease, background-color 0.12s ease;
}

.word-entry__dict-header:hover,
.word-entry__dict-header:focus-visible {
  color: var(--ink);
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}

.word-entry__dict-chevron {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--ink-faint);
  transition: transform 0.15s ease, color 0.12s ease;
}

.word-entry__dict-header:hover .word-entry__dict-chevron {
  color: var(--ink-muted);
}

.word-entry__dict-chevron.is-collapsed {
  transform: rotate(-90deg);
}

.word-entry__dict-name {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--ink-muted);
  white-space: nowrap;
  transition: color 0.12s ease;
}

.word-entry__dict-header:hover .word-entry__dict-name {
  color: var(--ink);
}

.word-entry__dict-count {
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

/* The senses hang under the dictionary's name, past its chevron: the name heads them, the definition reads as
   its own block. 18px is where the name's text starts (the chevron's 15px and 5px gap, less the header's -4px
   margin and 2px padding). */
.word-entry__dict-body {
  margin-top: 8px;
  padding-left: 18px;
}

/* A dictionary's own long entry reads as body text, a step below JMdict's short glosses. */
.word-entry__gloss-row .yomitan-content {
  font-size: 14px;
  line-height: 1.65;
}

/* A long entry from a monolingual dictionary shows its start and fades, until "Show more". */
.word-entry__senses.is-clamped {
  max-height: 9.5rem;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, #000 65%, transparent);
  mask-image: linear-gradient(to bottom, #000 65%, transparent);
}

.word-entry__sense {
  display: grid;
  grid-template-columns: 20px 1fr;
  align-items: baseline;
  gap: 7px;
  margin: 0;
  font-size: 15px;
  line-height: 1.45;
  color: var(--ink);
}

.word-entry__sense + .word-entry__sense {
  margin-top: 8px;
}

.word-entry__sense.is-indent-1 {
  padding-left: 14px;
}

.word-entry__sense.is-indent-2 {
  padding-left: 28px;
}

/* Every sense is numbered, a single one too: the number marks where each definition starts. Centred on the
   first line (15px at 1.45 is ~22px tall). */
.word-entry__sense-number {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: start;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--ink) 9%, transparent);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.word-entry__sense-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.word-entry__sense-inline {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.word-entry__gloss {
  font-weight: 500;
  color: var(--ink);
}

.word-entry__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.word-entry__chip {
  display: inline-flex;
  align-items: center;
  height: 21px;
  padding: 0 7px;
  border-radius: 6px;
  background: var(--surface-lift);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  color: var(--ink-muted);
}

.word-entry__gloss-row {
  display: inline;
  min-width: 0;
  max-width: 100%;
}

.word-entry__gloss-row + .word-entry__gloss-row {
  display: block;
  margin-top: 2px;
}

.word-entry__note {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  font-style: italic;
  color: var(--ink-muted);
}

.word-entry__xrefs {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: var(--ink-faint);
}

.word-entry__xref-label {
  margin-right: 5px;
}

.word-entry__xref-link {
  color: color-mix(in srgb, rgb(147 197 253) 55%, var(--ink));
  transition: color 0.12s ease;
}

.word-entry__xref-link:hover {
  text-decoration: underline;
}

.word-entry__xref-reading {
  color: var(--ink-faint);
}

.word-entry__more {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 12px 0 0 27px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  cursor: pointer;
  transition: color 0.12s ease;
}

.word-entry__more:hover,
.word-entry__more:focus-visible {
  color: var(--ink);
}

.word-entry__search {
  display: block;
  width: fit-content;
  margin: 10px 0 0 18px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-soft);
}

.word-entry__search:hover {
  text-decoration: underline;
}

/* Kanji aside section */
.word-entry__section {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  min-width: 0;
}

/* Footer bar groups (Also written | Parts): inline label + chips on one sleek row */
.word-entry__footer-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-width: 0;
}

@media (min-width: 640px) {
  .word-entry__footer-group + .word-entry__footer-group {
    padding-left: 20px;
    border-left: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
  }
}

.word-entry__label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-faint);
}

.word-entry__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.word-entry__forms-list {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.word-entry__forms-list.has-shares {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.word-entry__form {
  display: inline-flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: var(--ink-muted);
  transition: color 0.12s ease, border-color 0.12s ease, background-color 0.12s ease;
}

.word-entry__form:hover {
  color: var(--accent-soft);
}

.word-entry__forms-list:not(.has-shares) .word-entry__form {
  padding: 2px 9px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: color-mix(in srgb, var(--ink) 4%, transparent);
}

.word-entry__forms-list:not(.has-shares) .word-entry__form:hover {
  border-color: color-mix(in srgb, var(--accent-soft) 40%, transparent);
  background: color-mix(in srgb, var(--accent-soft) 8%, transparent);
}

.word-entry__form-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.word-entry__form.is-current {
  color: rgb(var(--c-white));
  font-weight: 600;
}

.word-entry__form-share {
  font-size: 0.75rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.word-entry__part {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: color-mix(in srgb, var(--ink) 4%, transparent);
  color: var(--ink-muted);
  font-size: 13px;
  transition: color 0.12s ease, border-color 0.12s ease, background-color 0.12s ease;
}

.word-entry__part:hover {
  color: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent-soft) 40%, transparent);
  background: color-mix(in srgb, var(--accent-soft) 8%, transparent);
}

/* Kanji breakdown in right column: clean vertical rows for 1-3 kanji; 2x2 grid for 4+ kanji */
.word-entry__kanji-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.word-entry__kanji-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.word-entry__kanji-list.is-compact {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px 20px;
}

@media (min-width: 640px) {
  .word-entry__kanji-list.is-compact {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.word-entry__kanji-list.is-compact .word-entry__kanji-row {
  display: flex;
  max-width: none;
}

.word-entry__kanji-link {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 9px;
  background: var(--surface-lift);
  font-size: 18px;
  font-weight: 600;
  line-height: 1;
  color: var(--ink);
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.word-entry__kanji-list.is-compact .word-entry__kanji-link {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  font-size: 16px;
}

.word-entry__kanji-link:hover {
  background: var(--surface-hover);
  color: var(--accent-soft);
}

.word-entry__kanji-meta {
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
  flex: 1 1 auto;
}

.word-entry__kanji-meaning {
  max-width: 100%;
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.word-entry__kanji-reading {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 0.75rem;
  line-height: 1.3;
  color: var(--ink-faint);
  white-space: nowrap;
}

.word-entry__pitch-pattern {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
</style>
