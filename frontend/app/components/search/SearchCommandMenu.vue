<script setup lang="ts">
import {
  mdiArrowLeft,
  mdiArrowRight,
  mdiCheck,
  mdiClose,
  mdiCreation,
  mdiGiftOutline,
  mdiHistory,
  mdiKeyboardReturn,
  mdiLockOutline,
} from '@mdi/js';
import { useIntersectionObserver } from '@vueuse/core';
import { ref, watch } from 'vue';
import type { SearchSuggestion } from '~/composables/useSearchSuggestions';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import type { GrammarComboGate } from '~/composables/useGrammarAccess';
import { MAX_GRAMMAR_FILTERS } from '~/utils/routes';
import {
  filterOptionId,
  grammarOptionId,
  lengthOptionId,
  parseLengthValue,
  OPERATOR_HUES,
  operatorLabel,
  SEARCH_COMMAND_LISTBOX_ID,
  type SearchFilterOption,
  type SearchOperatorKind,
} from '~/utils/searchPopover';
import { RECENTS_LISTBOX_ID, recentOptionId, type RecentSearch } from '~/utils/searchRecents';

/**
 * The search bar's menu, merged visually beneath `InputSegment.vue`. It follows what is being typed:
 * - `main`: history when empty, words and titles while typing, or the explicit filter picker.
 * - `value`: a `key:` is being typed; says what to type and what Enter will make of it.
 * - `grammar`: a `grammar:` is being typed; the searchable points its value narrows to, to pick up to
 *   `MAX_GRAMMAR_FILTERS` of (AND).
 */
const props = defineProps<{
  mode: 'main' | 'value' | 'grammar' | 'length';
  filterOptions: SearchFilterOption[];
  suggestions?: SearchSuggestion[];
  term?: string;
  recents: RecentSearch[];
  /** Each recent's words and filters, read from its stored text (`searchTextToState`), in the same order. */
  recentRows?: Array<{
    plain: string;
    chips: Array<{ kind: SearchOperatorKind; negated: boolean; label: string }>;
  }>;
  showRecentsSection: boolean;
  grammarPoints: readonly SearchableGrammarPoint[];
  grammarLoading?: boolean;
  grammarFailed?: boolean;
  selectedGrammarSlugs: readonly string[];
  grammarWordTokens?: readonly { value: string; word?: string }[];
  grammarWordSuggestion?: string;
  editingGrammarSlug?: string | null;
  /** Whether the user is currently typing the optional `word:` inline pill in the search bar. */
  typingGrammarWord?: boolean;
  /** `length` mode's rows: the reader's own typed range first when it reads as one (`custom`), then the named ones. */
  lengthOptions?: Array<{ value: string; label?: string; custom?: boolean }>;
  /** The length chip already applied, to mark its row. */
  selectedLength?: string | null;
  /**
   * How the list treats a pick that would combine grammar points (`useGrammarAccess`): today's free combination on
   * offer, or locked until the reader signs in or becomes a patron. Null when no pick would make a combination.
   */
  grammarQuota?: { remaining: number; total: number } | null;
  grammarComboGate?: GrammarComboGate | null;
  /** Points whose pick is locked by that gate. */
  lockedGrammarSlugs?: readonly string[];
  /** A `-grammar:` is being typed: the points picked are ruled out, and the selection shown is the ruled-out one. */
  grammarNegated?: boolean;
  /** The `key:value` being typed in `value` mode, its value as the chip will hold it. */
  valueHint?: { kind: Exclude<SearchOperatorKind, 'grammar' | 'len'>; value: string } | null;
  /** Active option id across whichever section is visible, or `null` when Enter belongs to typed input. */
  activeOptionId: string | null;
  recentsLoading?: boolean;
  recentsClearing?: boolean;
  showSeeAll?: boolean;
  accented?: boolean;
}>();

const emit = defineEmits<{
  'limit-visible': [source: 'suggestions' | 'picker'];
  'limit-cta': [source: 'suggestions' | 'picker'];
  'locked-point': [];
  'suggestion-visible': [kind: SearchSuggestion['kind']];
  'select-suggestion': [item: SearchSuggestion];
  'select-filter': [kind: SearchOperatorKind];
  'select-recent': [index: number];
  'forget-recent': [index: number];
  'clear-recents': [];
  'toggle-grammar': [point: SearchableGrammarPoint];
  'toggle-grammar-negated': [];
  /** The polarity button that is already on: drop the points picked in that polarity. */
  'clear-grammar': [];
  'exit-grammar': [];
  'start-grammar-word': [];
  'update-grammar-word': [slug: string, word: string];
  'apply-grammar': [];
  'apply-value': [];
  'pick-length': [value: string];
  'sign-in': [];
  activate: [optionId: string];
  deactivate: [];
}>();

// A grammar section below the fold is not an impression until it scrolls into view.
const suggestionRows = ref<HTMLElement[]>([]);
const suggestionLimits = ref<HTMLElement[]>([]);
const pickerBanner = ref<HTMLElement | null>(null);
useIntersectionObserver(
  () => [...suggestionRows.value, props.grammarComboGate === 'locked-patreon' ? pickerBanner.value : suggestionLimits.value[0]],
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
      const row = props.suggestions?.find((item) => item.id === entry.target.id);
      if (row && suggestionRows.value.includes(entry.target as HTMLElement)) emit('suggestion-visible', row.kind);
      if (entry.target === pickerBanner.value && props.grammarComboGate === 'locked-patreon') emit('limit-visible', 'picker');
      if (entry.target === suggestionLimits.value[0]) emit('limit-visible', 'suggestions');
    }
  },
  { threshold: 0.5 },
);

const { t } = useI18n();
const sectionTitles = {
  word: 'searchSuggestions.words',
  grammar: 'searchFilters.grammarTitle',
  media: 'searchSuggestions.media',
} as const;
const localePath = useLocalePath();

const selectedSet = computed(() => new Set(props.selectedGrammarSlugs));
const GRAMMAR_FILTER_LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1', 'NON_JLPT'] as const;
const selectedGrammarLevel = ref<string | null>(null);
const availableGrammarLevels = computed(() => {
  const present = new Set(props.grammarPoints.map((point) => point.level.toUpperCase()));
  return GRAMMAR_FILTER_LEVELS.filter((level) => present.has(level));
});
const formatGrammarLevel = (level: string): string =>
  level.toUpperCase() === 'NON_JLPT' ? t('searchFilters.grammarLevelNonJlpt') : level;
const visibleGrammarPoints = computed(() =>
  selectedGrammarLevel.value
    ? props.grammarPoints.filter((point) => point.level.toUpperCase() === selectedGrammarLevel.value)
    : props.grammarPoints,
);
watch(
  () => [props.mode, props.grammarPoints] as const,
  ([mode]) => {
    if (mode !== 'grammar') {
      selectedGrammarLevel.value = null;
      return;
    }
    if (
      selectedGrammarLevel.value &&
      !props.grammarPoints.some((point) => point.level.toUpperCase() === selectedGrammarLevel.value)
    ) {
      selectedGrammarLevel.value = null;
    }
  },
);
const grammarWordInvalid = computed(() => props.grammarWordTokens?.some((token) => /\s/u.test(token.word ?? '') || (token.word?.length ?? 0) > 100) ?? false);
const wordEditorTokens = computed(() => props.editingGrammarSlug ? props.grammarWordTokens?.filter((token) => token.value === props.editingGrammarSlug) : props.grammarWordTokens);
const grammarWordLabel = (slug: string) => props.grammarPoints.find((point) => point.searchSlug === slug)?.pattern ?? slug;
const grammarSuggestion = computed(() => {
  const word = props.grammarWordSuggestion?.trim();
  return word && word.length <= 100 && !/\s/u.test(word) && /[\u3040-\u30ff\u3400-\u9fff]/u.test(word) ? word : '';
});
const grammarAtLimit = computed(() => props.selectedGrammarSlugs.length >= MAX_GRAMMAR_FILTERS);

const isSelectedGrammar = (point: SearchableGrammarPoint): boolean =>
  selectedSet.value.has(point.searchSlug) || selectedSet.value.has(point.slug);

const isGrammarLocked = (point: SearchableGrammarPoint): boolean =>
  Boolean(props.lockedGrammarSlugs?.includes(point.searchSlug));

const isGrammarDisabled = (point: SearchableGrammarPoint): boolean =>
  !isSelectedGrammar(point) && (grammarAtLimit.value || isGrammarLocked(point));

/** Which locked row is showing why it cannot be picked. The banner scrolls away on a phone. */
const explainedLockSlug = ref<string | null>(null);

const onGrammarMode = (wantNegated: boolean) => {
  if (Boolean(props.grammarNegated) === wantNegated) {
    if (props.selectedGrammarSlugs.length > 0) emit('clear-grammar');
    else emit('exit-grammar');
    return;
  }
  emit('toggle-grammar-negated');
};

const onGrammarRow = (point: SearchableGrammarPoint) => {
  if (isGrammarLocked(point)) {
    explainedLockSlug.value = explainedLockSlug.value === point.slug ? null : point.slug;
    if (explainedLockSlug.value && props.grammarComboGate === 'locked-patreon') emit('locked-point');
    return;
  }
  if (isGrammarDisabled(point)) return;
  emit('toggle-grammar', point);
};

const COMBO_GATE_MESSAGES: Record<GrammarComboGate, string> = {
  'trial-available': 'searchFilters.grammarComboTrial',
  'locked-sign-in': 'searchFilters.grammarComboLockedSignIn',
  'locked-patreon': 'searchFilters.grammarComboLockedPatreon',
};

const lockReason = (): string =>
  t(props.grammarComboGate ? COMBO_GATE_MESSAGES[props.grammarComboGate] : 'searchFilters.grammarChipLocked');

function filterDescription(option: SearchFilterOption): string {
  if (option.kind === 'exact' && !option.enabled) return t('searchFilters.exactDisabledWithContains');
  return t(`searchFilters.${option.kind}Description`);
}

/** A length in words: "up to 20 characters", "21 to 40 characters". */
function describeLength(value: string): string {
  const range = parseLengthValue(value);
  if (!range) return value;
  if (range.min !== undefined && range.max !== undefined) {
    return range.min === range.max
      ? t('searchFilters.lenExactly', { n: range.min })
      : t('searchFilters.lenBetween', { min: range.min, max: range.max });
  }
  return range.max !== undefined
    ? t('searchFilters.lenUpTo', { n: range.max })
    : t('searchFilters.lenAtLeast', { n: range.min });
}

</script>

<template>
  <!-- -mt-px hides the shared border; square top corners merge menu and bar. -->
  <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: child native controls own activation; this container only preserves focus and stops bubbling -->
  <div
    class="absolute inset-x-0 top-full z-[41] -mt-px max-h-[min(65dvh,32rem)] overflow-y-auto overscroll-contain rounded-b-lg border border-t-0 bg-input-background shadow-[0_20px_24px_-8px_rgba(0,0,0,0.6)] transition-[color,background-color,border-color,clip-path] duration-200 ease-out motion-reduce:transition-none"
    :class="accented ? 'border-open' : 'border-hairline'"
    data-testid="search-command-menu"
    @click.stop
    @mousedown="($event.target as HTMLElement).closest('input, button, a') || $event.preventDefault()"
  >
    <!-- VALUE: a key is typed, its value is being typed -->
    <div
      v-if="mode === 'value' && valueHint"
      class="flex items-center gap-3 px-4 py-3 text-sm"
      data-testid="search-value-hint"
    >
      <!--
        A button as well as a hint: on a phone there is no Tab, and Android keyboards send most keys as the IME's 229,
        so tapping the chip-to-be is the way to add it there.
      -->
      <button
        v-if="valueHint.value"
        type="button"
        data-testid="search-value-apply"
        class="-mx-2 flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1 text-left transition-colors hover:bg-surface-hover"
        @click="emit('apply-value')"
      >
        <!-- The chip Enter will add, as it will look in the bar. -->
        <span
          class="inline-flex min-w-0 items-center gap-1 rounded-md bg-lift-strong px-2 py-0.5 leading-6"
          :style="{ '--op': OPERATOR_HUES[valueHint.kind] }"
          data-testid="search-value-preview"
        >
          <span class="shrink-0 font-semibold text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">{{ valueHint.kind }}:</span>
          <span class="truncate text-ink" lang="ja">{{ valueHint.value }}</span>
        </span>
        <span class="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-ink-muted">
          <kbd
            class="hidden items-center gap-1 rounded border border-hairline bg-control px-1.5 py-0.5 text-xs text-ink-muted md:inline-flex"
          >
            <UiBaseIcon :path="mdiKeyboardReturn" w="w-3" h="h-3" size="12" />
            Enter
          </kbd>
        </span>
      </button>
    </div>

    <!-- LENGTH: `len:` is typed; lengths to pick by name, so nobody needs to know `<15` -->
    <div v-else-if="mode === 'length'" data-testid="search-length-submenu">
      <div class="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <button
          type="button"
          data-testid="search-length-back"
          class="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
          :aria-label="t('searchFilters.grammarBack')"
          @click="emit('exit-grammar')"
        >
          <UiBaseIcon :path="mdiArrowLeft" w="w-4" h="h-4" size="16" />
          <SearchOperatorPill kind="len" />
        </button>
      </div>
      <div
        :id="SEARCH_COMMAND_LISTBOX_ID"
        role="listbox"
        :aria-label="t('searchFilters.lenTitle')"
        class="py-1.5"
      >
        <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
        <div
          v-for="option in lengthOptions ?? []"
          :id="lengthOptionId(option.value)"
          :key="option.value"
          role="option"
          :aria-selected="selectedLength === option.value"
          data-testid="search-length-item"
          :data-value="option.value"
          class="mx-2 flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm text-ink transition-colors"
          :class="activeOptionId === lengthOptionId(option.value) ? 'bg-surface-hover' : ''"
          @click="emit('pick-length', option.value)"
          @mouseenter="emit('activate', lengthOptionId(option.value))"
          @mouseleave="emit('deactivate')"
        >
          <span class="w-24 shrink-0 font-medium">
            {{ option.custom ? t('searchFilters.lenCustom') : t(option.label ?? '') }}
          </span>
          <span class="min-w-0 truncate text-xs text-ink-muted">{{ describeLength(option.value) }}</span>
          <UiBaseIcon
            v-if="selectedLength === option.value"
            :path="mdiCheck"
            w="w-4"
            h="h-4"
            size="16"
            class="ml-auto shrink-0 text-ink-muted"
          />
        </div>
      </div>
    </div>

    <!-- GRAMMAR: `grammar:` is typed, its value narrows the points -->
    <div v-else-if="mode === 'grammar'" data-testid="search-grammar-submenu">
      <div
        v-if="!editingGrammarSlug"
        class="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-2"
      >
        <div class="flex items-center gap-2">
          <button
            type="button"
            data-testid="search-grammar-back"
            class="inline-flex shrink-0 touch-manipulation items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
            :aria-label="t('searchFilters.grammarBack')"
            @click="emit('exit-grammar')"
          >
            <UiBaseIcon :path="mdiArrowLeft" w="w-4" h="h-4" size="16" />
            <SearchOperatorPill kind="grammar" :negated="grammarNegated" />
          </button>
          <!-- biome-ignore lint/a11y/useSemanticElements: inline toggle pill group without fieldset layout quirks -->
          <div
            class="inline-flex rounded-md border border-hairline bg-control p-0.5 text-xs font-medium"
            role="group"
            :aria-label="t('searchFilters.grammarTitle')"
          >
            <button
              type="button"
              data-testid="search-grammar-mode-include"
              :aria-pressed="!grammarNegated"
              class="touch-manipulation select-none rounded px-2 py-0.5 transition-colors"
              :class="!grammarNegated ? 'bg-surface-hover text-ink' : 'text-ink-muted hover:text-ink'"
              @click="onGrammarMode(false)"
            >
              {{ t('searchFilters.grammarModeInclude') }}
            </button>
            <button
              type="button"
              data-testid="search-grammar-mode-exclude"
              :aria-pressed="Boolean(grammarNegated)"
              class="touch-manipulation select-none rounded px-2 py-0.5 transition-colors"
              :class="
                grammarNegated
                  ? 'bg-[color-mix(in_srgb,#e5677a_18%,var(--surface-hover))] text-[color-mix(in_srgb,#e5677a_75%,var(--ink))]'
                  : 'text-ink-muted hover:text-ink'
              "
              @click="onGrammarMode(true)"
            >
              {{ t('searchFilters.grammarModeExclude') }}
            </button>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <span class="rounded-md bg-lift-strong px-1.5 py-0.5 text-xs tabular-nums text-ink-muted">
            {{ selectedGrammarSlugs.length }}/{{ MAX_GRAMMAR_FILTERS }}
          </span>
        </div>
      </div>

      <!--
        The friendly lock: combining points is for patrons, and the list says so where the reader meets it -- with
        today's free try on offer, or the one step that unlocks it -- instead of hiding the points.
      -->
      <div
        v-if="grammarComboGate && !editingGrammarSlug"
        class="flex flex-wrap items-center gap-2 border-b border-hairline px-4 py-2.5 text-xs"
        :class="
          grammarComboGate === 'trial-available'
            ? 'bg-[color-mix(in_srgb,var(--accent)_8%,var(--lift-strong))] text-ink'
            : 'bg-lift-strong text-ink-muted'
        "
        ref="pickerBanner"
        data-testid="search-grammar-combo-gate"
        :data-gate="grammarComboGate"
      >
        <UiBaseIcon
          :path="grammarComboGate === 'trial-available' ? mdiGiftOutline : mdiLockOutline"
          w="w-4"
          h="h-4"
          size="16"
          class="shrink-0"
          :class="grammarComboGate === 'trial-available' ? 'text-accent' : 'text-ink-muted'"
        />
        <span class="min-w-0 flex-1">{{ t(COMBO_GATE_MESSAGES[grammarComboGate]) }}</span>
        <div class="flex shrink-0 flex-wrap items-center gap-2 max-sm:basis-full max-sm:pl-6">
          <button
            v-if="grammarComboGate === 'locked-sign-in'"
            type="button"
            class="touch-manipulation select-none rounded-md bg-button-accent-main px-2.5 py-1 text-xs font-semibold text-on-accent transition-colors hover:bg-button-accent-hover"
            data-testid="search-grammar-combo-sign-in"
            @click="emit('sign-in')"
          >
            {{ t('searchFilters.grammarComboSignIn') }}
          </button>
          <NuxtLink
            :to="localePath('/plus')"
            class="touch-manipulation select-none rounded-md px-2.5 py-1 text-xs font-semibold transition-colors"
            :class="
              grammarComboGate === 'locked-patreon'
                ? 'bg-button-accent-main text-on-accent hover:bg-button-accent-hover'
                : 'border border-hairline bg-control text-ink hover:bg-surface-hover'
            "
            data-testid="search-grammar-combo-patreon"
            @click="grammarComboGate === 'locked-patreon' && emit('limit-cta', 'picker')"
          >
            {{ t('searchFilters.grammarComboSeePatreon') }}
          </NuxtLink>
        </div>
      </div>

      <template v-if="!editingGrammarSlug">
        <!-- biome-ignore lint/a11y/useSemanticElements: horizontal scrolling pill bar without fieldset layout quirks -->
        <div
          v-if="!grammarLoading && !grammarFailed && availableGrammarLevels.length > 1"
          class="flex items-center gap-1 overflow-x-auto border-b border-hairline px-3 py-1.5"
          data-testid="search-grammar-level-filter"
          role="group"
          :aria-label="t('searchFilters.grammarTitle')"
        >
          <button
            type="button"
            data-testid="search-grammar-level-all"
            :aria-pressed="selectedGrammarLevel === null"
            class="shrink-0 touch-manipulation select-none rounded-md px-2 py-0.5 text-xs font-semibold transition-colors"
            :class="
              selectedGrammarLevel === null
                ? 'bg-surface-hover text-ink'
                : 'text-ink-muted hover:bg-surface-hover/60 hover:text-ink'
            "
            @click="selectedGrammarLevel = null"
          >
            {{ t('searchFilters.grammarLevelAll') }}
          </button>
          <button
            v-for="level in availableGrammarLevels"
            :key="level"
            type="button"
            :data-testid="`search-grammar-level-${level.toLowerCase()}`"
            :data-level="level.toLowerCase()"
            :aria-pressed="selectedGrammarLevel === level"
            class="nd-level shrink-0 touch-manipulation select-none rounded-md px-2 py-0.5 text-xs font-semibold uppercase transition-colors"
            :class="
              selectedGrammarLevel === level
                ? 'bg-[color-mix(in_srgb,var(--level)_20%,transparent)] text-[color-mix(in_srgb,var(--level)_80%,var(--ink))] ring-1 ring-[color-mix(in_srgb,var(--level)_40%,transparent)]'
                : 'text-ink-muted hover:bg-surface-hover/60 hover:text-ink'
            "
            @click="selectedGrammarLevel = selectedGrammarLevel === level ? null : level"
          >
            {{ formatGrammarLevel(level) }}
          </button>
        </div>

        <p v-if="grammarLoading" class="px-4 py-3 text-xs text-ink-muted" data-testid="search-grammar-loading">
          {{ t('searchRecents.loading') }}
        </p>
        <p v-else-if="grammarFailed" class="px-4 py-3 text-xs text-ink-muted" data-testid="search-grammar-error">
          {{ t('searchFilters.grammarUnavailable') }}
        </p>
        <p
          v-else-if="visibleGrammarPoints.length === 0"
          class="px-4 py-3 text-xs text-ink-muted"
          data-testid="search-grammar-empty"
        >
          {{ t('searchFilters.grammarNoMatches') }}
        </p>
        <div
          v-else
          :id="SEARCH_COMMAND_LISTBOX_ID"
          role="listbox"
          :aria-label="t('searchFilters.grammarTitle')"
          class="max-h-[45dvh] overflow-y-auto overscroll-contain py-1.5 sm:max-h-72"
        >
          <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
          <div
            v-for="point in visibleGrammarPoints"
            :id="grammarOptionId(point.slug)"
            :key="point.slug"
            role="option"
            :aria-selected="isSelectedGrammar(point)"
            :aria-disabled="isGrammarDisabled(point) || undefined"
            data-testid="search-grammar-item"
            :data-slug="point.searchSlug"
            class="mx-2 flex items-center gap-3 rounded-md px-2 py-2 text-sm transition-colors sm:py-1.5"
            :class="[
              isGrammarDisabled(point) ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
              activeOptionId === grammarOptionId(point.slug) && !isGrammarDisabled(point)
                ? 'bg-surface-hover text-ink'
                : 'text-ink',
            ]"
            :title="isGrammarLocked(point) ? lockReason() : undefined"
            @click="onGrammarRow(point)"
            @mouseenter="!isGrammarDisabled(point) && emit('activate', grammarOptionId(point.slug))"
            @mouseleave="emit('deactivate')"
          >
            <UiBaseIcon
              v-if="isGrammarLocked(point)"
              :path="mdiLockOutline"
              w="w-4"
              h="h-4"
              size="16"
              class="shrink-0 text-ink-faint"
              data-testid="search-grammar-item-lock"
            />
            <span
              v-else
              class="flex size-4 shrink-0 items-center justify-center rounded border"
              :class="
                isSelectedGrammar(point)
                  ? 'border-accent bg-accent text-white'
                  : 'border-hairline bg-transparent text-transparent'
              "
              aria-hidden="true"
            >
              <UiBaseIcon :path="mdiCheck" w="w-3" h="h-3" size="12" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2.5">
                <span class="shrink-0 font-medium text-ink" lang="ja">{{ point.pattern }}</span>
                <span v-if="point.meaning" class="min-w-0 truncate text-xs text-ink-muted">{{ point.meaning }}</span>
              </div>
              <p
                v-if="explainedLockSlug === point.slug"
                class="mt-1 whitespace-normal text-xs text-ink-muted"
                data-testid="search-grammar-lock-reason"
              >
                {{ lockReason() }}
              </p>
            </div>
            <span
              class="nd-level ml-auto shrink-0 whitespace-nowrap text-right text-xs font-semibold tabular-nums text-[color-mix(in_srgb,var(--level)_75%,var(--ink))]"
              :data-level="point.level.toLowerCase()"
            >
              {{ formatGrammarLevel(point.level) }}
            </span>
          </div>
        </div>
      </template>

      <div
        v-if="!grammarNegated && editingGrammarSlug"
        data-testid="search-grammar-word-editor"
      >
        <!-- Discord-style optional parameter list (no second form; typing happens inline in the bar's `word:` pill). -->
        <div class="py-2">
          <button
            v-if="!typingGrammarWord"
            type="button"
            data-testid="search-grammar-word-option"
            class="mx-2 flex w-[calc(100%-1rem)] touch-manipulation items-baseline gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-surface-hover active:bg-surface-hover"
            @click="emit('start-grammar-word')"
          >
            <span class="shrink-0 text-xs font-semibold text-ink">word:</span>
            <span class="min-w-0 truncate text-xs text-ink-muted">
              {{ t('searchFilters.grammarWordLabel') }} · {{ t('searchFilters.grammarWordPlaceholder') }}
            </span>
            <span
              v-if="wordEditorTokens?.[0]?.word"
              class="ml-auto shrink-0 rounded bg-lift-strong px-1.5 py-0.5 text-xs text-ink"
              lang="ja"
            >
              {{ wordEditorTokens[0].word }}
            </span>
          </button>

          <div
            v-else
            class="mx-2 flex items-baseline gap-2.5 rounded-md bg-surface-hover/60 px-2 py-2 text-sm"
            data-testid="search-grammar-word-active"
          >
            <span class="shrink-0 text-xs font-semibold text-ink">word:</span>
            <p v-if="grammarWordInvalid" role="alert" class="min-w-0 text-xs text-red-400">
              {{ t('searchFilters.grammarWordInvalid') }}
            </p>
            <span v-else class="min-w-0 truncate text-xs text-ink-muted">
              {{ t('searchFilters.grammarWordHint') }}
            </span>
          </div>

          <button
            v-if="grammarSuggestion && wordEditorTokens?.[0]?.word !== grammarSuggestion"
            type="button"
            data-testid="search-grammar-use-word"
            class="mx-2 mt-0.5 flex w-[calc(100%-1rem)] touch-manipulation items-baseline gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-surface-hover active:bg-surface-hover"
            @click="emit('update-grammar-word', editingGrammarSlug, grammarSuggestion); emit('start-grammar-word')"
          >
            <span class="shrink-0 font-medium text-ink" lang="ja">{{ grammarSuggestion }}</span>
            <span class="min-w-0 truncate text-xs text-ink-muted">
              {{ t('searchFilters.grammarWordUse', { word: grammarSuggestion }) }}
            </span>
          </button>
        </div>

        <!-- Discord-style bottom summary strip with back, pattern, and primary Apply action -->
        <div
          class="flex items-center justify-between gap-3 border-t border-hairline px-3 py-2"
          data-testid="search-grammar-selected"
        >
          <div class="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
            <button
              type="button"
              data-testid="search-grammar-back"
              class="inline-flex size-7 shrink-0 touch-manipulation items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
              :aria-label="t('searchFilters.grammarBack')"
              @click="emit('exit-grammar')"
            >
              <UiBaseIcon :path="mdiArrowLeft" w="w-4" h="h-4" size="16" />
            </button>
            <SearchOperatorPill kind="grammar" :negated="grammarNegated" class="hidden shrink-0 sm:inline-flex" />
            <span class="shrink-0 text-sm font-semibold text-ink" lang="ja">{{ grammarWordLabel(editingGrammarSlug) }}</span>
            <span
              v-if="grammarPoints.find((point) => point.searchSlug === editingGrammarSlug)?.meaning"
              class="truncate"
            >
              {{ grammarPoints.find((point) => point.searchSlug === editingGrammarSlug)?.meaning }}
            </span>
          </div>
          <button
            type="button"
            data-testid="search-grammar-apply"
            :disabled="grammarWordInvalid"
            class="inline-flex min-h-[36px] shrink-0 touch-manipulation select-none items-center gap-1.5 rounded-md bg-button-accent-main px-3.5 py-1.5 text-xs font-semibold text-on-accent transition-[transform,colors] duration-100 hover:bg-button-accent-hover active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 sm:min-h-0"
            @click="emit('apply-grammar')"
          >
            {{ t('searchFilters.grammarWordApply') }}
            <UiBaseIcon :path="mdiKeyboardReturn" w="w-3.5" h="h-3.5" size="14" class="hidden opacity-85 sm:inline" />
          </button>
        </div>
      </div>
    </div>

    <!-- MAIN: sentence search stays the default until an option is explicitly selected. -->
    <div v-else>
      <div v-if="suggestions?.length || filterOptions.length" :id="SEARCH_COMMAND_LISTBOX_ID" role="listbox" :aria-label="t(filterOptions.length ? 'searchFilters.title' : 'searchSuggestions.placeholder')" class="pb-2">
        <template v-for="(item, index) in suggestions" :key="item.id">
          <div v-if="suggestions?.[index - 1]?.kind !== item.kind"
            class="flex items-center justify-between gap-3 px-4 pb-1 pt-3"
            :class="{ 'mt-2 border-t border-hairline': index > 0 }">
            <span class="section-heading">{{ t(sectionTitles[item.kind]) }}</span>
            <span v-if="item.kind === 'grammar' && grammarQuota?.remaining" data-testid="grammar-quota"
              class="flex items-center gap-2 text-xs tabular-nums text-ink-muted">
              <span class="hidden gap-0.5 sm:flex" aria-hidden="true">
                <span v-for="n in grammarQuota.total" :key="n" class="h-1 w-2 rounded-full"
                  :style="{ backgroundColor: n <= grammarQuota.remaining ? OPERATOR_HUES.grammar : 'color-mix(in srgb, var(--ink) 18%, transparent)' }" />
              </span>
              {{ t('searchFilters.grammarRemaining', grammarQuota) }}
            </span>
            <NuxtLink v-if="item.kind === 'media' && term"
              :to="localePath({ path: '/media', query: { query: term } })"
              class="inline-flex items-center gap-1 rounded text-xs font-medium text-ink-muted transition-colors hover:text-brand">
              {{ t('searchSuggestions.allMedia') }}
              <UiBaseIcon :path="mdiArrowRight" size="15" w="w-4" h="h-4" />
            </NuxtLink>
          </div>
          <div v-if="item.kind === 'grammar' && suggestions?.[index - 1]?.kind !== 'grammar' && grammarQuota?.remaining === 0"
            ref="suggestionLimits" data-testid="grammar-limit" :style="{ '--op': OPERATOR_HUES.grammar }"
            class="mx-3 mb-1 mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-[color-mix(in_srgb,var(--op)_8%,transparent)] px-3 py-2.5">
            <div role="status" class="min-w-0 flex-[1_1_17rem]">
              <p class="text-[13px] font-semibold leading-5 text-ink">{{ t('searchFilters.grammarDailyLimit') }}</p>
              <p class="text-xs leading-[18px] text-ink-muted">{{ t('searchFilters.grammarRepeatHint') }}</p>
            </div>
            <NuxtLink :to="localePath('/plus')" @click="emit('limit-cta', 'suggestions')"
              class="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--op)_18%,transparent)] px-3 py-1.5 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_28%,transparent)] focus-visible:outline-2 motion-reduce:transition-none">
              <UiBaseIcon :path="mdiCreation" size="16" w="w-4" h="h-4" />
              {{ t('searchFilters.grammarComboSeePatreon') }}
            </NuxtLink>
          </div>
          <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: input owns keyboard navigation -->
          <div ref="suggestionRows" :id="item.id" role="option" :aria-selected="activeOptionId === item.id"
            :data-testid="`search-suggestion-${item.kind}`"
            class="group mx-2 flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm text-ink transition-colors duration-100 hover:bg-surface-hover motion-reduce:transition-none"
            :class="{ 'bg-surface-hover': activeOptionId === item.id }"
            @click="emit('select-suggestion', item)">
            <template v-if="item.kind === 'grammar'">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5 transition-opacity motion-reduce:transition-none"
                :class="{ 'opacity-80 group-hover:opacity-100': item.locked && activeOptionId !== item.id }"
                :style="{ '--op': OPERATOR_HUES.grammar }">
                <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span lang="ja" class="text-base font-medium leading-5 text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">
                    {{ item.point.pattern }}
                  </span>
                  <span class="rounded bg-[color-mix(in_srgb,var(--op)_12%,transparent)] px-1.5 text-[11px] font-medium leading-[18px] text-ink-muted">
                    {{ formatGrammarLevel(item.point.level) }}
                  </span>
                  <span v-if="!item.locked && grammarQuota?.remaining === 0" class="text-xs text-ink-muted">{{ t('searchFilters.grammarReusable') }}</span>
                </span>
                <span class="line-clamp-2 text-[13px] leading-[18px] text-ink-muted">{{ item.point.meaning }}</span>
              </span>
              <UiBaseIcon v-if="item.locked" :path="mdiLockOutline" size="16" w="w-4" h="h-4"
                class="shrink-0 text-ink-muted" />
            </template>
            <template v-else-if="item.kind === 'word'">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span lang="ja" class="text-base font-medium leading-5 text-ink">{{ item.word.headword }}</span>
                  <span v-if="item.word.reading && item.word.reading !== item.word.headword" lang="ja"
                    class="text-[13px] leading-5 text-[color-mix(in_srgb,var(--ink)_55%,#ef7777)]">
                    {{ item.word.reading }}
                  </span>
                  <span v-if="item.word.jlpt" class="rounded bg-surface-lift px-1.5 text-[11px] font-medium leading-[18px] text-ink-muted">
                    {{ item.word.jlpt }}
                  </span>
                </span>
                <span v-if="item.word.gloss" class="line-clamp-2 text-[13px] leading-[18px] text-ink-muted">
                  {{ item.word.gloss }}
                </span>
              </span>
            </template>
            <template v-else>
              <img :src="item.media.coverUrl" alt="" width="48" height="68"
                class="w-12 shrink-0 rounded-md bg-surface-lift object-cover shadow-sm ring-1 ring-inset ring-hairline"
                :class="item.media.category === 'AUDIOBOOK' || item.media.category === 'YOUTUBE' ? 'h-12' : 'h-[68px]'" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[15px] font-semibold leading-5">{{ item.title }}</span>
                <span v-if="item.title !== item.media.nameJa" lang="ja" class="mt-0.5 block truncate text-[13px] text-ink-muted">
                  {{ item.media.nameJa }}
                </span>
                <span class="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
                  <span class="font-medium text-ink">{{ item.category }}</span>
                  <template v-if="item.media.seasonYear">
                    <span aria-hidden="true">·</span>{{ item.media.seasonYear }}
                  </template>
                  <template v-if="item.media.airingFormat === 'MOVIE' || item.media.episodeCount">
                    <span aria-hidden="true">·</span>
                    <MediaCountLabel :media="item.media" />
                  </template>
                </span>
              </span>
            </template>
          </div>
        </template>
        <div v-if="filterOptions.length" class="px-4 pb-1 pt-2 text-sm font-semibold text-ink">
          {{ t('searchFilters.title') }}
        </div>
        <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
        <div
          v-for="option in filterOptions"
          :id="filterOptionId(option.kind)"
          :key="option.kind"
          role="option"
          :aria-selected="activeOptionId === filterOptionId(option.kind)"
          :aria-disabled="!option.enabled || undefined"
          :data-testid="`search-filter-option-${option.kind}`"
          class="mx-2 flex touch-manipulation items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors duration-100"
          :class="[
            option.enabled ? 'cursor-pointer hover:bg-surface-hover' : 'cursor-not-allowed opacity-45',
            activeOptionId === filterOptionId(option.kind) && option.enabled ? 'bg-surface-hover' : '',
          ]"
          @click="option.enabled && emit('select-filter', option.kind)"
          @mouseenter="!term && option.enabled && emit('activate', filterOptionId(option.kind))"
          @mouseleave="emit('deactivate')"
        >
          <span class="flex w-[4.75rem] shrink-0 self-start">
            <SearchOperatorPill :kind="option.kind" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="font-semibold text-ink">{{ t(`searchFilters.${option.kind}Title`) }}</span>
              <span v-if="option.kind === 'grammar' && selectedGrammarSlugs.length" class="text-xs tabular-nums text-ink-muted">
                {{ selectedGrammarSlugs.length }}/{{ MAX_GRAMMAR_FILTERS }}
              </span>
              <span v-if="option.active" class="rounded-md bg-lift-strong px-1.5 py-0.5 text-xs font-medium text-ink-muted">
                {{ t('searchFilters.activeBadge') }}
              </span>
            </div>
            <p class="text-xs leading-4 text-ink-muted">{{ filterDescription(option) }}</p>
          </div>
        </div>
      </div>

      <!-- History section (existing SearchRecents experience) -->
      <div
        v-if="showRecentsSection && recents.length > 0"
        data-testid="search-recents"
      >
        <div class="flex items-center justify-between gap-3 px-4 pb-1 pt-3">
          <span class="section-heading">
            {{ t('searchRecents.title') }}
          </span>
          <div class="flex items-center gap-3.5">
            <NuxtLink
              v-if="showSeeAll"
              :to="localePath('/user/activity')"
              class="text-xs text-ink-muted transition-colors hover:text-ink hover:underline"
            >
              {{ t('searchRecents.seeAll') }}
            </NuxtLink>
            <button
              type="button"
              data-testid="search-recents-clear"
              class="text-xs text-ink-muted transition-colors hover:text-ink hover:underline disabled:opacity-50"
              :disabled="recentsClearing"
              @click="emit('clear-recents')"
            >
              {{ recentsClearing ? t('searchRecents.clearing') : t('searchRecents.clear') }}
            </button>
          </div>
        </div>

        <div :id="RECENTS_LISTBOX_ID" role="listbox" :aria-label="t('searchRecents.title')" class="pb-2">
          <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
          <div
            v-for="(item, index) in recents"
            :id="recentOptionId(index)"
            :key="`${item.query}\u0000${item.media?.publicId ?? ''}`"
            role="option"
            :aria-selected="activeOptionId === recentOptionId(index)"
            data-testid="search-recents-item"
            class="hover:bg-surface-hover group mx-2 flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm transition-colors sm:py-1.5"
            :class="activeOptionId === recentOptionId(index) ? 'bg-surface-hover text-ink' : 'text-ink-muted'"
            @click="emit('select-recent', index)"
            @mouseenter="!term && emit('activate', recentOptionId(index))"
            @mouseleave="!term && emit('deactivate')"
          >
            <UiBaseIcon :path="mdiHistory" w="size-4" h="" size="16" class="shrink-0 text-ink-faint" />
            <span class="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <span v-if="recentRows?.[index]?.plain ?? item.query" class="truncate text-ink">
                {{ recentRows?.[index]?.plain ?? item.query }}
              </span>
              <!-- The filters it ran with, as the chips they come back as. -->
              <span
                v-for="(chip, chipIndex) in recentRows?.[index]?.chips ?? []"
                :key="chipIndex"
                data-testid="search-recents-chip"
                class="inline-flex max-w-[16rem] shrink-0 items-center gap-1 rounded-md bg-lift-strong px-2 py-0.5 text-xs leading-5"
                :style="{ '--op': OPERATOR_HUES[chip.negated ? 'exclude' : chip.kind] }"
              >
                <span class="shrink-0 font-semibold text-[color-mix(in_srgb,var(--op)_72%,var(--ink))]">
                  {{ operatorLabel(chip.kind, chip.negated) }}:
                </span>
                <span class="truncate text-ink" :class="chip.negated ? 'line-through' : ''" lang="ja">
                  {{ chip.label }}
                </span>
              </span>
            </span>
            <span
              v-if="item.media"
              data-testid="search-recents-media"
              class="inline-flex max-w-[12rem] flex-shrink-0 items-center truncate rounded-md border border-hairline bg-lift-strong px-2 py-0.5 text-xs font-medium text-ink-muted"
            >
              {{ item.media.name || t('searchRecents.inOneTitle') }}
            </span>
            <button
              type="button"
              data-testid="search-recents-forget"
              class="ml-auto flex-shrink-0 touch-manipulation rounded p-2 text-ink-muted opacity-70 transition-opacity hover:text-ink focus:opacity-100 sm:p-1 sm:opacity-0 sm:group-hover:opacity-100"
              :aria-label="t('searchRecents.forget', { query: item.query })"
              :title="t('searchRecents.forget', { query: item.query })"
              @click.stop="emit('forget-recent', index)"
            >
              <UiBaseIcon :path="mdiClose" w="w-4" h="h-4" size="16" />
            </button>
          </div>
        </div>

        <p v-if="recentsLoading" class="px-4 pb-2 text-xs text-ink-muted">
          {{ t('searchRecents.loading') }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.section-heading {
  @apply text-xs font-medium text-ink-faint;
}
</style>
