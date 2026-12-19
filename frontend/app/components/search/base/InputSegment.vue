<script setup lang="ts">
import { onBeforeUnmount } from 'vue';
import { mdiClose, mdiMagnify, mdiTextSearch, mdiTuneVariant } from '@mdi/js';
import { useSearchSuggestions, type SearchSuggestion } from '~/composables/useSearchSuggestions';
import GrammarWordInput from '~/components/search/GrammarWordInput.vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import {
  decodeSearchQuery,
  mediaBrowsePath,
  MAX_GRAMMAR_FILTERS,
  normalizeSearchQuery,
  parseGrammarParam,
  parseGrammarWordsParam,
  serializeGrammarWords,
  parseLengthParam,
  readMatchMode,
  serializeGrammarParam,
  splitLocalePrefix,
} from '~/utils/routes';
import {
  addSearchToken,
  buildFilterOptions,
  buildSearchTerm,
  cleanOperatorValue,
  extractOperatorTokens,
  filterGrammarCatalog,
  filterOptionId,
  grammarOptionId,
  formatLengthValue,
  insertOperator,
  LENGTH_PRESETS,
  lengthLabel,
  lengthOptionId,
  lengthPreset,
  OPERATOR_HUES,
  operatorLabel,
  isExactWrapped,
  parseSearchState,
  readTrailingOperator,
  tokensFromValue,
  searchStateToText,
  searchTextToState,
  tokenAsText,
  typedParts,
  resolveGrammarValue,
  SEARCH_COMMAND_LISTBOX_ID,
  suggestOperators,
  grammarSuggestionKey,
  suggestGrammarPoints,
  unwrapExact,
  type SearchOperatorKind,
  type SearchToken,
} from '~/utils/searchPopover';
import { RECENTS_LISTBOX_ID, recentOptionId } from '~/utils/searchRecents';
import type { SearchFilterSource } from '~/composables/useSearchFilterUsage';
import { activeGrammarComboKey, type GrammarComboGate } from '~/composables/useGrammarAccess';

const props = withDefaults(
  defineProps<{
    /**
     * The title this page is already scoped to, when the ROUTE carries that
     * scope rather than `?media=` -- i.e. on `/media/<slug>`.
     *
     * Searching from inside a title has always stayed inside it, because the
     * scope was a query parameter the search target simply carried over. On a
     * media page there is no such parameter to carry, so without this a search
     * from a title page would silently widen to the whole corpus.
     */
    scopeMediaId?: string | null;
  }>(),
  {
    scopeMediaId: null,
  },
);

const localePath = useLocalePath();
const router = useRouter();
const { t } = useI18n();

/** Vue Router currentRoute updates on confirmed navigation; Nuxt useRoute waits for the incoming page to
 * render, leaving the search bar on the old query while a remounted page suspends.
 */
const route = router.currentRoute;
const user = userStore();
const grammarCatalog = useSearchGrammarCatalog();
const grammarAccess = useGrammarAccess();
const { openLoginModal } = useLoginModal();
const filterUsage = useSearchFilterUsage();
/** Keys picked from the menu's rows or tried from the syntax guide since the last search; any other key was typed. */
const pickedSources = new Map<string, SearchFilterSource>();

/**
 * The search the URL is on, from either shape the route can carry it in: the
 * `/search/:query` segment, or `?query=` on the pages that still use it.
 *
 * `decodeSearchQuery` and not a bare `decodeURIComponent`: the router hands the
 * param through raw, and a malformed escape (`%E8%AD`, `%C0%80`) throws a
 * `URIError` out of an unguarded decode -- here that would have been a throw
 * inside setup, which is a 500.
 */
const searchInUrl = computed(() => {
  const { params, query: queryParams } = route.value;
  return params.query ? decodeSearchQuery(String(params.query)) : String(queryParams.query || '');
});

const matchModeInUrl = computed(() => readMatchMode(route.value.query.match as string | null | undefined));
const grammarInUrl = computed(() => parseGrammarParam(route.value.query.grammar as string | string[] | null | undefined));
const grammarWordsInUrl = computed(() => parseGrammarWordsParam(route.value.query.grammarWord as string | string[] | null | undefined, grammarInUrl.value));
const lengthInUrl = computed(() => parseLengthParam(route.value.query.len as string | string[] | null | undefined));
const grammarExcludeInUrl = computed(() =>
  parseGrammarParam(route.value.query.grammarExclude as string | string[] | null | undefined),
);
const isOnSearchPage = computed(() => splitLocalePrefix(route.value.path).localizedPath.startsWith('/search'));

/**
 * What the bar shows: the free text in the box, and every filter as a chip beside it (`exact: 食べる`,
 * `grammar: 〜ている`). Seeded from the URL and re-seeded whenever the search in it changes, so a search that is in
 * the address bar is always the search in the search bar -- typed, clicked off a token, restored from history or
 * pasted in cold. Refs rather than the computed itself because the reader edits them between navigations.
 */
const urlSearch = computed(() =>
  parseSearchState(
    searchInUrl.value,
    matchModeInUrl.value,
    grammarInUrl.value,
    grammarExcludeInUrl.value,
    lengthInUrl.value,
    grammarWordsInUrl.value,
  ),
);
const query = ref(urlSearch.value.plain);
const tokens = ref<SearchToken[]>(urlSearch.value.tokens);

// Keyed on the search alone: a `?sort=` or `?media=` change must not throw away what the reader is typing.
watch(
  () =>
    `${searchInUrl.value}\u0000${matchModeInUrl.value ?? ''}\u0000${grammarInUrl.value.join(',')}\u0000${grammarExcludeInUrl.value.join(',')}\u0000${route.value.query.len ?? ''}\u0000${JSON.stringify(grammarWordsInUrl.value)}`,
  () => {
    query.value = urlSearch.value.plain;
    tokens.value = urlSearch.value.tokens;
    if (import.meta.client && (grammarInUrl.value.length > 0 || grammarExcludeInUrl.value.length > 0)) void grammarCatalog.load();
  },
  { immediate: true },
);

/** Grammar chips' slugs: the required ones, or with `negated` the ruled-out (`-grammar:`) ones. */
const grammarChipSlugs = (negated: boolean) =>
  tokens.value
    .filter((token) => token.kind === 'grammar' && Boolean(token.negated) === negated)
    .map((token) => token.value);
const grammarSlugs = computed(() => grammarChipSlugs(false));
/** The list the grammar menu is picking for: ruled-out points while a `-grammar:` is typed. */
const pickingExcluded = computed(() => Boolean(trailing.value?.kind === 'grammar' && trailing.value.negated));
const pickedGrammarSlugs = computed(() => grammarChipSlugs(pickingExcluded.value));

const editingGrammarSlug = ref<string | null>(null);
const typingGrammarWord = ref(false);
const grammarWordTokens = computed(() => tokens.value.filter((token) => token.kind === 'grammar' && !token.negated));
const updateGrammarWord = (slug: string, word: string) => {
  tokens.value = tokens.value.map((token) => token.kind === 'grammar' && !token.negated && token.value === slug
    ? { ...token, word: word.normalize('NFKC').trim() || undefined } : token);
};
const grammarWordSuggestion = computed(() => (trailing.value?.kind === 'grammar' ? trailing.value.before : query.value).trim());

const forceSearchCounter = useState('force-search-counter', () => 0);
const inputRef = ref<HTMLInputElement | null>(null);
const searchBarRef = ref<HTMLElement | null>(null);

const recents = useSearchRecents();
const isMenuOpen = ref(false);
/** Active option id across filters/recents/grammar, or `null` while Enter belongs to what the reader typed. */
const activeOptionId = ref<string | null>(null);

/**
 * The `key:value` token at the end of the box, if one of ours is being typed. The menu follows it: a `grammar:` lists
 * the points its value narrows to, any other key says what Enter will make of it.
 */
const trailing = computed(() => readTrailingOperator(query.value));
/** Keys a half-typed word could still become (`gr` → `grammar:`); the menu narrows its rows to them. */
const suggested = computed(() => (trailing.value ? null : suggestOperators(query.value)));
const menuMode = computed<'main' | 'value' | 'grammar' | 'length'>(() => {
  if (editingGrammarSlug.value) return 'grammar';
  if (!trailing.value) return 'main';
  if (trailing.value.kind === 'grammar') return 'grammar';
  return trailing.value.kind === 'len' ? 'length' : 'value';
});

/**
 * The lengths `len:` offers: the reader's own typed range first when it reads as one and is not a named length, then
 * the named ones -- picked like a grammar point, so nobody needs to know what `<15` means.
 */
const lengthOptions = computed(() => {
  const token = trailing.value;
  const typed = token?.kind === 'len' ? cleanOperatorValue('len', token.value) : '';
  const presets = LENGTH_PRESETS.map((preset) => ({ value: preset.value, label: preset.label }));
  return typed && !lengthPreset(typed) ? [{ value: typed, custom: true }, ...presets] : presets;
});
const selectedLength = computed(() => tokens.value.find((token) => token.kind === 'len')?.value ?? null);

const valueHint = computed(() => {
  const token = trailing.value;
  if (!token || token.kind === 'grammar' || token.kind === 'len') return null;
  return { kind: token.kind, value: cleanOperatorValue(token.kind, token.value) };
});

const filtersOpen = ref(false);
const filterOptions = computed(() => filtersOpen.value
  ? buildFilterOptions({ query: query.value, tokens: tokens.value, completeOperator: false })
  : []);
const filtersVisible = computed(() => isMenuOpen.value && (filtersOpen.value || menuMode.value !== 'main'));

const showRecentsSection = computed(() =>
  menuMode.value === 'main' && !filtersOpen.value && !query.value.trim() && !tokens.value.length && !composing.value,
);
const recentItems = computed(() => (isMenuOpen.value && showRecentsSection.value ? recents.narrow(query.value) : []));
/** What each recent row shows: its words, and its filters as the chips they will come back as. */
const recentRows = computed(() =>
  recentItems.value.map((item) => {
    const state = searchTextToState(item.query);
    return {
      plain: state.plain,
      chips: state.tokens.map((token) => ({ kind: token.kind, negated: Boolean(token.negated), label: tokenLabel(token) })),
    };
  }),
);
// Load the grammar catalog in the background when any visible recent search has a grammar chip,
// so recent rows display Japanese patterns (`〜てはいけない`) instead of raw slugs (`te-wa-ikenai`).
watch(
  recentRows,
  (rows) => {
    if (rows.some((row) => row.chips.some((chip) => chip.kind === 'grammar'))) {
      void grammarCatalog.load();
    }
  },
  { immediate: true },
);
const filteredGrammarPoints = computed(() =>
  editingGrammarSlug.value
    ? grammarCatalog.points.value
    : trailing.value?.kind === 'grammar'
      ? filterGrammarCatalog(grammarCatalog.points.value, trailing.value.value)
      : [],
);

// A key with no value yet needs no menu: the faint hint in the bar says what to type.
const showMenu = computed(() => {
  if (!isMenuOpen.value) return false;
  if (menuMode.value === 'value') return Boolean(valueHint.value);
  return filtersVisible.value || suggestions.value.length > 0 || recentItems.value.length > 0;
});

/**
 * The key being typed becomes a chip of its own the moment its colon goes in, the way a chat app turns a command into
 * a pill: the input then holds only the value typed after it. `query` stays the whole text (`食べる grammar:て`); the
 * input shows its tail from the value on, and what it types is written back after the head.
 */
const composing = ref(false);
const pendingKey = computed(() => {
  const token = trailing.value;
  if (!token || editingGrammarSlug.value) return null;
  return { kind: token.kind, negated: token.negated, before: token.before, valueStart: token.valueStart };
});
const inputHead = computed(() => (pendingKey.value ? query.value.slice(0, pendingKey.value.valueStart) : ''));
const inputText = computed(() => query.value.slice(inputHead.value.length));
const onInputText = (event: Event) => {
  // Like `v-model`: an IME's text is taken when it is confirmed, not while it is still being composed.
  if ((event as InputEvent).isComposing || composing.value) return;
  query.value = inputHead.value + (event.target as HTMLInputElement).value;
  if (query.value.trim()) openMenu();
};

/**
 * Keys typed earlier in the text (not the one being typed, which is a chip already) keep their colour while they wait
 * for Enter: painted under the input, whose own text is drawn transparent, so the IME, selection and undo stay native.
 */
const inputScrollLeft = ref(0);
const parts = computed(() => typedParts(inputText.value));
const suggestionTerm = computed(() => {
  if (!isMenuOpen.value || filtersOpen.value || composing.value || menuMode.value !== 'main' || editingGrammarSlug.value) return '';
  const text = query.value.trim();
  if (text.length > 100 || parts.value.some((part) => part.part !== 'plain')) return '';
  return text;
});
const lookupSuggestions = useSearchSuggestions(suggestionTerm);
watch(suggestionTerm, (text) => {
  if (grammarSuggestionKey(text) && !grammarCatalog.loaded.value) void grammarCatalog.load();
});

const showTypedPaint = computed(() => !composing.value && parts.value.some((part) => part.part !== 'plain'));
const GHOST_HINTS: Record<SearchOperatorKind, string> = {
  exact: 'searchFilters.ghost.exact',
  contains: 'searchFilters.ghost.contains',
  exclude: 'searchFilters.ghost.exclude',
  grammar: 'searchFilters.ghost.grammar',
  len: 'searchFilters.ghost.len',
};
/** What a key with no value yet expects, as the input's placeholder: the menu needs no sentence to say it. */
const ghostHint = computed(() => (pendingKey.value && !inputText.value ? t(GHOST_HINTS[pendingKey.value.kind]) : ''));
const syncInputScroll = () => {
  inputScrollLeft.value = inputRef.value?.scrollLeft ?? 0;
};
watch(query, () => void nextTick(syncInputScroll));

/** Backspace at the start of the value deletes the colon, as it would in plain text: the chip goes back to a word. */
const unwrapPendingKey = (event: KeyboardEvent): boolean => {
  const input = inputRef.value;
  const key = pendingKey.value;
  if (!key || !input || input.selectionStart !== 0 || input.selectionEnd !== 0) return false;
  event.preventDefault();
  const caret = key.valueStart - 1;
  query.value = query.value.slice(0, caret) + query.value.slice(key.valueStart);
  void nextTick(() => {
    const at = caret - inputHead.value.length;
    inputRef.value?.setSelectionRange(at, at);
  });
  return true;
};

/**
 * Copying the whole box copies the whole search, chips included, as the text that types it
 * (`食べる grammar:te-iru exact:食べられない`): pasted back here, into another tab or a chat, it is the same search.
 */
const onBarCopy = (event: ClipboardEvent) => {
  if ((!hasActiveChips.value && !pendingKey.value) || !event.clipboardData) return;
  const input = inputRef.value;
  const fromInput = event.target === input;
  if (fromInput && input && !(input.selectionStart === 0 && input.selectionEnd === input.value.length)) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', searchStateToText(query.value, tokens.value));
};

/** A pasted search comes in as chips at once, not as text that waits for Enter. */
const onInputPaste = (event: ClipboardEvent) => {
  const text = event.clipboardData?.getData('text/plain') ?? '';
  const input = inputRef.value;
  if (!input || typedParts(text).every((part) => part.part === 'plain')) return;
  event.preventDefault();
  const head = inputHead.value.length;
  const start = head + (input.selectionStart ?? inputText.value.length);
  const end = head + (input.selectionEnd ?? input.selectionStart ?? inputText.value.length);
  query.value = `${query.value.slice(0, start)}${text}${query.value.slice(end)}`.replace(/\s+/g, ' ');
  const before = new Set(tokens.value.map((token) => operatorLabel(token.kind, token.negated)));
  void applyTypedOperators().then(() => {
    for (const token of tokens.value) {
      const key = operatorLabel(token.kind, token.negated);
      if (!before.has(key) && !pickedSources.has(key)) pickedSources.set(key, 'pasted');
    }
    return focusAtEnd();
  });
};
const focusGrammarWordPill = () => {
  void nextTick(() => {
    searchBarRef.value?.querySelector<HTMLInputElement>('[data-testid="search-grammar-word"]')?.focus();
  });
};
const startTypingGrammarWord = () => {
  typingGrammarWord.value = true;
  focusGrammarWordPill();
};
const stopEditingGrammar = () => {
  editingGrammarSlug.value = null;
  typingGrammarWord.value = false;
  inputRef.value?.focus();
};
/** The filter (or grammar) list, and the recents' own list while it is showing: the rows Arrow keys move through. */
const ariaControls = computed(() =>
  showRecentsSection.value && recentItems.value.length > 0
    ? RECENTS_LISTBOX_ID
    : SEARCH_COMMAND_LISTBOX_ID,
);
const hasActiveChips = computed(() => tokens.value.length > 0);
const hasAnyContent = computed(() => Boolean(query.value) || hasActiveChips.value);

const selectedGrammarSet = computed(() => new Set(pickedGrammarSlugs.value));
const grammarAtLimit = computed(() => pickedGrammarSlugs.value.length >= MAX_GRAMMAR_FILTERS);

/**
 * Grammar search is for patrons, with five free searches a day (`useGrammarAccess`).
 * The filter key a pick would make: the required points with it added, or -- picking points to rule out -- the
 * ruled-out ones with it.
 */
const comboWith = (slug: string): string | null => {
  const required = grammarChipSlugs(false);
  const excluded = grammarChipSlugs(true);
  const nextRequired = pickingExcluded.value ? required : [...new Set([...required, slug])];
  const nextExcluded = pickingExcluded.value ? [...new Set([...excluded, slug])] : excluded;
  return activeGrammarComboKey(nextRequired, nextExcluded);
};

const suggestions = computed<SearchSuggestion[]>(() => {
  const other = lookupSuggestions.value;
  if (grammarAtLimit.value || !suggestionTerm.value) return other;
  const applied = new Set([...grammarChipSlugs(false), ...grammarChipSlugs(true)]);
  const matches = suggestGrammarPoints(grammarCatalog.points.value, suggestionTerm.value, applied);
  if (!matches.length) return other;
  const grammar = matches.map(({ point }) => {
    const combo = comboWith(point.searchSlug);
    return {
      id: grammarOptionId(point.searchSlug),
      kind: 'grammar' as const,
      point,
      locked: combo !== null && Boolean(grammarAccess.gateFor(combo)?.startsWith('locked')),
    };
  });
  // Keep a strong title match first for ambiguous prefixes.
  return matches[0]?.exact || other[0]?.kind !== 'media' ? [...grammar, ...other] : [...other, ...grammar];
});

// Aggregate visible categories until the opening ends: titles and dictionary matches arrive independently.
type SuggestionKind = SearchSuggestion['kind'];
type SuggestionOutcome = 'selected' | 'sentence_enter' | 'sentence_button' | 'closed';
const seenSuggestions = new Set<SuggestionKind>();
let impressionSent = false;
function noteSuggestion(kind: SuggestionKind) {
  if (isMenuOpen.value && !impressionSent) seenSuggestions.add(kind);
}

function finishSuggestions(outcome: SuggestionOutcome, selected?: SuggestionKind) {
  if (impressionSent || !seenSuggestions.size) return;
  impressionSent = true;
  usePostHog()?.capture('search_suggestions_shown', {
    types: [...seenSuggestions].sort(),
    outcome,
    selected_type: selected ?? null,
  });
}

function trackSuggestion(item: SearchSuggestion, method: 'click' | 'keyboard') {
  const index = suggestions.value.findIndex((row) => row.id === item.id);
  if (index < 0) return;
  // A quick click or keyboard selection can beat the observer.
  noteSuggestion(item.kind);
  finishSuggestions('selected', item.kind);
  usePostHog()?.capture('search_suggestion_selected', {
    type: item.kind,
    position: index + 1,
    category_position: suggestions.value.slice(0, index).filter((row) => row.kind === item.kind).length + 1,
    method,
    query_length: Array.from(suggestionTerm.value).length,
    locked: item.kind === 'grammar' && item.locked,
  });
}

onBeforeUnmount(() => finishSuggestions('closed'));
useEventListener(window, 'pagehide', () => finishSuggestions('closed'));

const showGrammarLimit = ref(false);
type LimitSource = 'suggestions' | 'picker' | 'dialog';
// Keep impressions across menu re-renders while typing. A new opening starts a new opportunity.
const seenLimits = new Set<LimitSource>();
function trackLimitShown(source: LimitSource) {
  if (seenLimits.has(source)) return;
  seenLimits.add(source);
  usePostHog()?.capture('grammar_paywall_shown', { source });
}

function trackLimitCta(source: LimitSource) {
  // A fast click can precede IntersectionObserver delivery.
  trackLimitShown(source);
  usePostHog()?.capture('grammar_paywall_cta_clicked', { source });
}

function trackLockedPoint(source: 'picker' | 'suggestions', method: 'click' | 'keyboard') {
  usePostHog()?.capture('grammar_locked_point_selected', { source, method });
}

function trackRepeat(source: 'picker' | 'suggestions') {
  if (grammarAccess.quota.value?.remaining === 0) {
    usePostHog()?.capture('grammar_repeat_selected', { source });
  }
}

const grammarVisible = computed(() => isMenuOpen.value &&
  (menuMode.value === 'grammar' || suggestions.value.some((item) => item.kind === 'grammar')));
watch([grammarVisible, () => user.userId, () => user.isLoggedIn], ([visible]) => {
  if (visible) void grammarAccess.refresh();
});

/** The points the list shows locked: picking one would make a filter this reader may not search. */
const lockedGrammarSlugs = computed(() => {
  if (menuMode.value !== 'grammar') return new Set<string>();
  const locked = filteredGrammarPoints.value
    .filter((point) => !selectedGrammarSet.value.has(point.searchSlug))
    .filter((point) => {
      const combo = comboWith(point.searchSlug);
      return combo !== null && (grammarAccess.gateFor(combo)?.startsWith('locked') ?? false);
    })
    .map((point) => point.searchSlug);
  return new Set(locked);
});

/** The banner over the grammar list: why some points are locked, or that today's free searches are on offer. */
const grammarComboGate = computed<GrammarComboGate | null>(() => {
  if (menuMode.value !== 'grammar') return null;
  const combos = filteredGrammarPoints.value
    .filter((point) => !selectedGrammarSet.value.has(point.searchSlug))
    .map((point) => comboWith(point.searchSlug))
    .filter((combo): combo is string => combo !== null);
  const gates = combos.map((combo) => grammarAccess.gateFor(combo));
  return gates.find((gate) => gate?.startsWith('locked')) ?? gates.find((gate) => gate !== null) ?? null;
});

/**
 * Chips the last search did not apply: a limited grammar search drops its grammar filter, so the grammar chips in
 * the URL are marked locked rather than left looking active.
 */
const urlGrammarCombo = computed(() => activeGrammarComboKey(grammarInUrl.value, grammarExcludeInUrl.value));
const grammarLimited = computed(
  () => grammarAccess.outcomeFor(urlGrammarCombo.value)?.startsWith('limited') ?? false,
);
const isTokenLocked = (token: SearchToken): boolean => {
  return grammarLimited.value && token.kind === 'grammar';
};
const activeFilterCount = computed(() => tokens.value.filter((token) => !isTokenLocked(token)).length);
const filterButtonLabel = computed(() => activeFilterCount.value
  ? `${t('searchFilters.title')} (${activeFilterCount.value})`
  : t('searchFilters.title'));

/** Flat ordered list of navigable option IDs for ArrowUp / ArrowDown in the current popover view. */
const navigableOptionIds = computed<string[]>(() => {
  if (!showMenu.value || editingGrammarSlug.value) return [];
  if (menuMode.value === 'grammar') {
    return filteredGrammarPoints.value
      .filter((point) => {
        const selected = selectedGrammarSet.value.has(point.searchSlug) || selectedGrammarSet.value.has(point.slug);
        return selected || (!grammarAtLimit.value && !lockedGrammarSlugs.value.has(point.searchSlug));
      })
      .map((point) => grammarOptionId(point.slug));
  }
  if (menuMode.value === 'length') return lengthOptions.value.map((option) => lengthOptionId(option.value));
  const enabledFilters = filterOptions.value.filter((opt) => opt.enabled).map((opt) => filterOptionId(opt.kind));
  const recentsIds = showRecentsSection.value ? recentItems.value.map((_, index) => recentOptionId(index)) : [];
  return [...suggestions.value.map((item) => item.id), ...enabledFilters, ...recentsIds];
});

/**
 * Whether the reader is actually in this window.
 *
 * The field keeps DOM focus while they are in another window or tab, so `:focus`
 * cannot express "nobody is here" and the bar would sit lit on a page the reader
 * has walked away from. This says it instead, and both halves of the card read
 * from it, so the accent leaves and returns as one surface.
 *
 * Defaults to focused rather than to `document.hasFocus()` so the server and the
 * first client render agree; the real answer arrives on mount.
 */
const isWindowFocused = ref(true);
onMounted(() => {
  isWindowFocused.value = document.hasFocus();
});

/**
 * Set when the reader leaves the window or tab with the box focused. Coming
 * back, the browser hands that focus back to the box and fires `focus` on it
 * again, which is the browser restoring where they were, not the reader asking
 * for the menu -- without this the menu sprang open on every return to the
 * tab. A menu that was already open when they left stays open regardless (see
 * `onClickOutside` below); this only stops a closed one from opening.
 *
 * Cleared a task after the window regains focus, so if focus went somewhere
 * else on the way back the flag cannot swallow a later, real focus.
 */
let restoringWindowFocus = false;

useEventListener(window, 'focus', () => {
  isWindowFocused.value = true;
  setTimeout(() => {
    restoringWindowFocus = false;
  }, 0);
});
useEventListener(window, 'blur', () => {
  isWindowFocused.value = false;
  restoringWindowFocus = document.activeElement === inputRef.value;
});

/**
 * The bar's half of the shared open border.
 *
 * Away, `!` is load-bearing: the input still matches `:focus`, and a plain
 * border utility loses to `border-hairline` on the same node. Here, the
 * lighter line is held for as long as the menu is standing whether or not the
 * field itself still has focus, since the two are one card. This is the 1px
 * border, not the offset focus ring.
 */
const barAccentClass = computed(() => {
  if (!isWindowFocused.value) return '!border-hairline';
  return showMenu.value ? '!border-open' : '';
});

/**
 * The box is focused programmatically below, and that focus is not the reader
 * asking for the menu: without this the menu would be open on arrival at
 * every page the bar renders on. Cleared on the next task as well as on use,
 * so a `focus()` on an already-focused input -- which fires no event -- cannot
 * leave it armed for the reader's next click.
 */
let ignoreNextFocus = false;

function toggleFilters() {
  if (filtersVisible.value) {
    closeMenu();
    return;
  }
  openMenu();
  filtersOpen.value = menuMode.value === 'main';
  activeOptionId.value = null;
  void focusAtEnd();
}

const openMenu = () => {
  if (isMenuOpen.value) return;
  seenLimits.clear();
  seenSuggestions.clear();
  impressionSent = false;
  isMenuOpen.value = true;
  activeOptionId.value = null;
  // Loaded on the first open rather than on mount: the bar renders on four
  // pages, and a reader who never opens the menu should cost no request.
  if (showRecentsSection.value) recents.load();
};

watch(showRecentsSection, (visible) => {
  if (visible && isMenuOpen.value) recents.load();
});

const closeMenu = () => {
  finishSuggestions('closed');
  isMenuOpen.value = false;
  filtersOpen.value = false;
  editingGrammarSlug.value = null;
  typingGrammarWord.value = false;
  activeOptionId.value = null;
};

/** Put the caret at the end of the box and keep typing there: where a key the menu just wrote out wants its value. */
const focusAtEnd = async () => {
  await nextTick();
  const input = inputRef.value;
  if (!input) return;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
};

/** The polarity button that is already on: drop the points picked in that polarity and leave the list. */
const clearCurrentGrammar = async () => {
  const negated = pickingExcluded.value;
  tokens.value = tokens.value.filter(
    (token) => !(token.kind === 'grammar' && Boolean(token.negated) === negated),
  );
  editingGrammarSlug.value = null;
  typingGrammarWord.value = false;
  if (trailing.value?.kind === 'grammar') query.value = trailing.value.before;
  activeOptionId.value = null;
  await focusAtEnd();
};

/** The grammar list's back button: drop the half-typed `grammar:` token and go back to the keys. */
const exitGrammarSubmenu = () => {
  if (typingGrammarWord.value) {
    typingGrammarWord.value = false;
    void focusAtEnd();
    return;
  }
  if (editingGrammarSlug.value) {
    editingGrammarSlug.value = null;
  } else if (trailing.value?.kind === 'grammar' || trailing.value?.kind === 'len') {
    query.value = trailing.value.before;
  }
  filtersOpen.value = true;
  activeOptionId.value = null;
  void focusAtEnd();
};

/** Return focus to the cleared input so the next keystroke edits it and opens the menu. */
const clearAll = () => {
  query.value = '';
  tokens.value = [];
  inputRef.value?.focus();
};

onMounted(() => {
  const isMobile = /Android|webOS|iPhone|iPad|Opera Mini/i.test(navigator.userAgent);
  if (!isMobile) {
    ignoreNextFocus = true;
    inputRef.value?.focus({ preventScroll: true });
    setTimeout(() => {
      ignoreNextFocus = false;
    }, 0);
  }
});

// Only a press elsewhere in the page dismisses the menu. Leaving the window does
// not: you looked a word up in order to use it somewhere else, so the list has to
// still be there when you come back.
onClickOutside(searchBarRef, closeMenu);

// A key typed (or pasted) without a click still opens the menu that explains it; `grammar:` also needs the catalog.
watch(
  () => trailing.value?.kind,
  (kind) => {
    if (!kind) return;
    openMenu();
    if (kind === 'grammar') void grammarCatalog.load();
  },
);

const grammarChipLabel = (slug: string): string => grammarCatalog.bySlug.value.get(slug)?.pattern ?? slug;
const tokenLabel = (token: SearchToken): string => {
  if (token.kind === 'grammar') return token.word ? `${token.word} + ${grammarChipLabel(token.value)}` : grammarChipLabel(token.value);
  if (token.kind !== 'len') return token.value;
  // A named length reads by its name, with the range for a reader who wants the number: `Cortas (≤ 20)`.
  const preset = lengthPreset(token.value);
  return preset ? `${t(preset.label)} (${lengthLabel(token.value)})` : lengthLabel(token.value);
};

/** Picking a length from the list: its chip replaces the typed `len:`, and on the search page the search runs. */
const pickLength = async (value: string) => {
  if (trailing.value?.kind === 'len') query.value = trailing.value.before;
  addToken({ kind: 'len', value });
  if (isOnSearchPage.value) {
    await submitSearch();
    return;
  }
  activeOptionId.value = null;
  await focusAtEnd();
};

/**
 * Navigate to the search route carrying the current box text plus active chips (`?match=contains`, `?grammar=...`).
 * When `options.scope` is supplied (re-running a recent search), the title scope becomes that recent's own; its chips
 * are already in the bar by then (`runRecent`).
 *
 * `scope` replaces whatever title the current URL is filtered to -- including
 * replacing it with nothing. A recent carries its own scope, so a general 食べる
 * clicked from inside a show has to leave that show, and one recorded inside a
 * show has to go back to it from anywhere. The episode goes with it either way:
 * it narrowed a search the reader had already decided on.
 */
const navigateSearchSentence = async (
  options: { scope?: string | null; fromRecent?: boolean } = {},
) => {
  const { query: _query, hideLangs: _, blurLangs: __, ...restOfQuery } = route.value.query;
  const built = buildSearchTerm(query.value, tokens.value);
  // Curly double quotes fold to the straight form before the URL is built so an
  // exact-phrase search matches the same lines as if the reader had typed them
  // by hand. See `normalizeSearchQuery`.
  const term = normalizeSearchQuery(built.term);
  // Show what is about to be searched the way the bar reads it back from the URL: a `"…"` or `-word` typed by hand
  // becomes its chip too, even when the URL does not change and nothing re-seeds the bar.
  const reread = parseSearchState(
    term,
    built.contains ? 'CONTAINS' : null,
    built.grammar,
    built.grammarExclude,
    built.length,
    built.grammarWords,
  );
  query.value = reread.plain;
  tokens.value = reread.tokens;
  const keys = [...new Set(reread.tokens.map((token) => operatorLabel(token.kind, token.negated)))];
  filterUsage.record(
    options.fromRecent ? null : { keys, sources: Object.fromEntries(keys.map((key) => [key, pickedSources.get(key) ?? 'typed'])) },
  );
  pickedSources.clear();

  let nextQuery: Record<string, unknown> = { ...restOfQuery };
  if (options.scope !== undefined) {
    const { media: _m, mediaId: _mi, episode: _e, episodeId: _ei, ...unscoped } = nextQuery;
    nextQuery = options.scope ? { ...unscoped, media: options.scope } : unscoped;
  } else if (props.scopeMediaId && !restOfQuery.media && !restOfQuery.mediaId) {
    // Carry the page's own scope into the search URL, which is where the scope
    // has to live once the destination is `/search/<word>` rather than the title
    // page. Not applied when a recent search supplied its own (`options.scope`),
    // and not when the URL already names a title.
    nextQuery = { ...nextQuery, media: props.scopeMediaId };
    if (route.value.params?.episode != null) nextQuery.episode = route.value.params.episode;
  }

  if (built.contains) nextQuery.match = 'contains';
  else delete nextQuery.match;

  const grammarParam = serializeGrammarParam(built.grammar);
  if (grammarParam) nextQuery.grammar = grammarParam;
  else delete nextQuery.grammar;

  const grammarExcludeParam = serializeGrammarParam(built.grammarExclude);
  if (grammarExcludeParam) nextQuery.grammarExclude = grammarExcludeParam;
  else delete nextQuery.grammarExclude;

  const grammarWordParam = serializeGrammarWords(built.grammarWords);
  if (grammarWordParam) nextQuery.grammarWord = grammarWordParam;
  else delete nextQuery.grammarWord;

  if (built.length) nextQuery.len = formatLengthValue(built.length);
  else delete nextQuery.len;

  const remaining = Object.keys(nextQuery).length > 0 ? (nextQuery as typeof restOfQuery) : undefined;

  const target = {
    path: term ? localePath(`/search/${encodeURIComponent(term)}`) : localePath('/search'),
    query: remaining,
  };

  // If already at the target URL, skip navigation and signal SearchContainer to re-fetch.
  if (router.resolve(target).fullPath === route.value.fullPath) {
    forceSearchCounter.value++;
    return;
  }

  await navigateTo(target);
};

/**
 * Re-runs a remembered search: the row's text becomes the query, and the row's
 * own scope becomes the filter, rather than whichever one the page is wearing.
 */
const runRecent = (index: number) => {
  const item = recentItems.value[index];
  if (!item) return;

  // Stored as the bar's typed syntax, so its chips come back with it (`searchStateToText`).
  const state = searchTextToState(item.query);
  query.value = state.plain;
  tokens.value = state.tokens;
  closeMenu();
  navigateSearchSentence({ scope: item.media?.publicId ?? null, fromRecent: true });
};

/** Add a chip (`addSearchToken` keeps Exact and Contains exclusive); a grammar one only below the limit. */
const addToken = (token: SearchToken) => {
  if (token.kind === 'grammar' && grammarChipSlugs(Boolean(token.negated)).length >= MAX_GRAMMAR_FILTERS) return;
  const next = addSearchToken(query.value, tokens.value, token);
  query.value = next.plain;
  tokens.value = next.tokens;
  announce(t('searchFilters.announceAdded', { filter: chipName(token) }));
};

/**
 * Turn every `key:value` typed in the box into its chip: what Enter does before it searches. False when a `grammar:`
 * value names no single point (`grammar:n5`): that token stays text, and the menu lists what it narrows to with the
 * first one highlighted, so a second Enter picks it.
 */
const applyTypedOperators = async (): Promise<boolean> => {
  const extracted = extractOperatorTokens(query.value);
  query.value = extracted.plain;
  let unresolved: string | null = null;
  for (const token of extracted.tokens) {
    if (token.kind !== 'grammar') {
      addToken(token);
      continue;
    }
    await grammarCatalog.load();
    const slug = resolveGrammarValue(grammarCatalog.points.value, token.value);
    if (slug) addToken({ kind: 'grammar', value: slug, ...(token.word ? { word: token.word } : {}), ...(token.negated ? { negated: true } : {}) });
    else unresolved ??= token.value;
  }
  // A `len:` that did not read as a length stays in the text: rather than search for it, offer the named lengths.
  if (!unresolved && readTrailingOperator(query.value)?.kind === 'len') {
    openMenu();
    await nextTick();
    activeOptionId.value = navigableOptionIds.value[0] ?? null;
    return false;
  }
  if (!unresolved) return true;

  query.value = [query.value, `grammar:${unresolved}`].filter(Boolean).join(' ');
  openMenu();
  await nextTick();
  activeOptionId.value = navigableOptionIds.value[0] ?? null;
  return false;
};

/**
 * Commit just the key being typed, on Tab or a tap on its preview, and keep typing after it. Not on a space: a phrase's
 * value holds spaces (`exact:食べて いる`, `exclude:車 犬`). A `grammar:` value commits only when
 * it names one point; otherwise it stays text and the list stays open.
 */
const commitTrailingOperator = (): boolean => {
  const token = trailing.value;
  const value = token ? cleanOperatorValue(token.kind, token.value) : '';
  if (!token || !value) return false;
  if (token.kind === 'grammar') {
    const parsed = tokensFromValue('grammar', value, token.negated)[0];
    const slug = resolveGrammarValue(grammarCatalog.points.value, parsed?.value ?? value);
    if (!slug) return false;
    query.value = token.before;
    addToken({ kind: 'grammar', value: slug, ...(parsed?.word ? { word: parsed.word } : {}), ...(token.negated ? { negated: true } : {}) });
    return true;
  }
  // `exclude:車 犬` hides both words: one chip each.
  query.value = token.before;
  for (const made of tokensFromValue(token.kind, token.value)) addToken(made);
  return true;
};

/** A chip's remove button: drop it, and on the search page search again without it. */
/**
 * What a screen reader hears when the chips change: they are added by Enter, Tab or a click, removed by a button
 * that then disappears, and edited back into text -- none of which moves focus to say so itself. Cleared first so the
 * same message twice in a row is still announced.
 */
const announcement = ref('');
const announce = (message: string) => {
  announcement.value = '';
  void nextTick(() => {
    announcement.value = message;
  });
};

const removeToken = async (index: number) => {
  const removed = tokens.value[index];
  if (removed) announce(t('searchFilters.announceRemoved', { filter: chipName(removed) }));
  tokens.value = tokens.value.filter((_, at) => at !== index);
  if (isOnSearchPage.value) {
    await navigateSearchSentence();
    return;
  }
  inputRef.value?.focus();
};

/**
 * Editing a chip, as clicking one in Discord does: it leaves the bar and its text goes to the end of the box, caret
 * after it, where the menu picks it up again (a `grammar:` value lists its points). The search does not change until
 * Enter.
 */
const editToken = async (index: number, openGrammarEditor = true) => {
  const token = tokens.value[index];
  if (!token) return;
  if (openGrammarEditor && token.kind === 'grammar' && !token.negated) {
    editingGrammarSlug.value = token.value;
    typingGrammarWord.value = Boolean(token.word);
    if (trailing.value?.kind === 'grammar') query.value = trailing.value.before;
    openMenu();
    await grammarCatalog.load();
    if (typingGrammarWord.value) {
      focusGrammarWordPill();
    } else {
      await focusAtEnd();
    }
    return;
  }
  tokens.value = tokens.value.filter((_, at) => at !== index);
  const editableToken =
    token.kind === 'grammar'
      ? { ...token, value: grammarCatalog.bySlug.value.get(token.value)?.name ?? token.value }
      : token;
  query.value = [query.value.trimEnd(), tokenAsText(editableToken)].filter(Boolean).join(' ');
  openMenu();
  announce(t('searchFilters.announceEditing', { filter: chipName(token) }));
  await focusAtEnd();
};

const chipTitle = (token: SearchToken) =>
  t(`searchFilters.chip.${token.negated ? 'grammarExclude' : token.kind}`);
const chipName = (token: SearchToken) =>
  tokenLabel(token) ? `${chipTitle(token)}: ${tokenLabel(token)}` : chipTitle(token);

const removeFilterLabel = (token: SearchToken): string => t('searchFilters.removeFilter', { filter: chipName(token) });
const editFilterLabel = (token: SearchToken): string => t('searchFilters.editFilter', { filter: chipName(token) });

/** Tapping the chip-to-be in the menu: what Tab does, for a phone that has none. */
const applyTypedValue = async () => {
  if (commitTrailingOperator()) await focusAtEnd();
};

const submitSearch = async (source?: 'sentence_enter' | 'sentence_button') => {
  if (!(await applyTypedOperators())) return;
  if (source) finishSuggestions(source);
  closeMenu();
  await navigateSearchSentence();
};

/**
 * Picking a key writes it into the box (`exact:`, or `exact:食べる` around the word just typed) rather than acting
 * out of sight, so the reader sees the syntax they could have typed and Enter applies it. Picking an active one turns
 * it off.
 */
const handleSelectFilter = async (kind: SearchOperatorKind) => {
  editingGrammarSlug.value = null;
  const containsAt = tokens.value.findIndex((token) => token.kind === 'contains');
  if (kind === 'contains' && containsAt >= 0) {
    await removeToken(containsAt);
    return;
  }
  if (kind === 'exact' && isExactWrapped(query.value)) {
    query.value = unwrapExact(query.value);
    await focusAtEnd();
    return;
  }
  query.value = insertOperator(query.value, kind, !filtersOpen.value);
  pickedSources.set(kind, 'menu');
  activeOptionId.value = null;
  await focusAtEnd();
};

const toggleGrammarPoint = async (point: SearchableGrammarPoint) => {
  const slug = point.searchSlug;
  // A locked point is shown, not picked: its banner says how to unlock it.
  if (lockedGrammarSlugs.value.has(slug)) return;
  const negated = pickingExcluded.value;
  if (trailing.value?.kind === 'grammar') query.value = trailing.value.before;
  if (grammarChipSlugs(negated).includes(slug)) {
    tokens.value = tokens.value.filter(
      (token) => !(token.kind === 'grammar' && token.value === slug && Boolean(token.negated) === negated),
    );
  } else if (grammarChipSlugs(negated).length < MAX_GRAMMAR_FILTERS) {
    trackRepeat('picker');
    addToken({ kind: 'grammar', value: slug, ...(negated ? { negated: true } : {}) });
  } else {
    return;
  }

  if (!negated) {
    editingGrammarSlug.value = grammarSlugs.value.includes(slug) ? slug : null;
    typingGrammarWord.value = false;
    openMenu();
    activeOptionId.value = null;
    await focusAtEnd();
    return;
  }
  if (isOnSearchPage.value) {
    await submitSearch();
    return;
  }
  activeOptionId.value = null;
  await focusAtEnd();
};

const applyGrammarSelection = async () => {
  editingGrammarSlug.value = null;
  typingGrammarWord.value = false;
  if (trailing.value?.kind === 'grammar') query.value = trailing.value.before;
  await submitSearch();
};

const toggleGrammarNegated = async () => {
  const current = trailing.value;
  if (current?.kind !== 'grammar') return;
  const nextKey = current.negated ? 'grammar:' : '-grammar:';
  const before = current.before ? `${current.before} ` : '';
  query.value = `${before}${nextKey}${current.value}`;
  activeOptionId.value = null;
  await focusAtEnd();
};

function chooseSuggestion(item: SearchSuggestion, method: 'click' | 'keyboard' = 'click') {
  trackSuggestion(item, method);
  if (item.kind === 'grammar') {
    if (item.locked) {
      if (user.isLoggedIn) {
        trackLockedPoint('suggestions', method);
        closeMenu();
        showGrammarLimit.value = true;
        trackLimitShown('dialog');
        return;
      }
      // Guests can sign in through the grammar picker.
      query.value = `grammar:${item.point.slug}`;
      activeOptionId.value = null;
      void focusAtEnd();
      return;
    }
    trackRepeat('suggestions');
    query.value = '';
    pickedSources.set('grammar', 'menu');
    addToken({ kind: 'grammar', value: item.point.searchSlug });
    closeMenu();
    void focusAtEnd();
    return;
  }
  if (item.kind === 'media') {
    closeMenu();
    void router.push(localePath(mediaBrowsePath(item.media)));
    return;
  }
  query.value = item.word.headword;
  void submitSearch();
}

const activateCurrentOption = (): boolean => {
  const current = activeOptionId.value;
  if (!current) return false;
  const suggestion = suggestions.value.find((item) => item.id === current);
  if (suggestion) {
    chooseSuggestion(suggestion, 'keyboard');
    return true;
  }

  if (menuMode.value === 'grammar') {
    const point = filteredGrammarPoints.value.find((item) => grammarOptionId(item.slug) === current);
    if (point) {
      void toggleGrammarPoint(point);
      return true;
    }
    return false;
  }

  if (menuMode.value === 'length') {
    const option = lengthOptions.value.find((item) => lengthOptionId(item.value) === current);
    if (option) void pickLength(option.value);
    return Boolean(option);
  }

  const filter = filterOptions.value.find((opt) => opt.enabled && filterOptionId(opt.kind) === current);
  if (filter) {
    void handleSelectFilter(filter.kind);
    return true;
  }

  const recentIdx = recentItems.value.findIndex((_, index) => recentOptionId(index) === current);
  if (recentIdx >= 0) {
    runRecent(recentIdx);
    return true;
  }

  return false;
};

/**
 * Enter never picks an option unless the reader arrowed onto one: nothing is preselected, so Enter on a typed query
 * submits that query.
 */
const submitFromInput = () => {
  if (activateCurrentOption()) return;
  void submitSearch('sentence_enter');
};

const submitFromSearchButton = () => {
  void submitSearch('sentence_button');
};

const forgetRecent = (index: number) => {
  const item = recentItems.value[index];
  if (!item) return;

  activeOptionId.value = null;
  recents.forget(item);
};

const clearRecents = async () => {
  await recents.clear();
  activeOptionId.value = null;
};

const onInputFocus = () => {
  if (ignoreNextFocus || restoringWindowFocus) {
    ignoreNextFocus = false;
    restoringWindowFocus = false;
    return;
  }
  openMenu();
};

const onInputKeydown = (event: KeyboardEvent) => {
  // A key the IME is still holding is not navigation: 229 is the legacy
  // spelling of "this went to the IME, not to you", as in `useEnterSubmit`.
  if (event.isComposing || event.keyCode === 229) return;

  // Backspace into a chip turns it back into the text it came from, to edit rather than lose: the search it filters
  // does not change until the reader presses Enter again.
  if (event.key === 'Backspace' && unwrapPendingKey(event)) return;
  if (event.key === 'Backspace' && !query.value && hasActiveChips.value) {
    event.preventDefault();
    void editToken(tokens.value.length - 1, false);
    return;
  }

  if (event.key === 'Escape') {
    if (!isMenuOpen.value) return;
    event.preventDefault();
    closeMenu();
    return;
  }

  if (event.key === 'Tab') {
    // Tab completes: a half-typed key to the first one it matches, a typed `key:value` to its chip or syntax.
    const firstSuggested = isMenuOpen.value && !filtersOpen.value ? suggested.value?.[0] : undefined;
    if (firstSuggested) {
      event.preventDefault();
      query.value = insertOperator(query.value, firstSuggested);
      void focusAtEnd();
      return;
    }
    if (trailing.value?.value) {
      event.preventDefault();
      if (commitTrailingOperator()) void focusAtEnd();
      else activeOptionId.value = navigableOptionIds.value[0] ?? null;
      return;
    }
    closeMenu();
    return;
  }

  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

  if (!isMenuOpen.value) {
    openMenu();
    return;
  }

  const ids = navigableOptionIds.value;
  if (ids.length === 0) return;

  // Otherwise the caret jumps to either end of the query being edited.
  event.preventDefault();

  const currentIdx = activeOptionId.value ? ids.indexOf(activeOptionId.value) : -1;
  if (event.key === 'ArrowDown') {
    activeOptionId.value = currentIdx >= ids.length - 1 ? null : (ids[currentIdx + 1] ?? null);
  } else {
    activeOptionId.value = currentIdx <= -1 ? (ids[ids.length - 1] ?? null) : (ids[currentIdx - 1] ?? null);
  }
};

// Keep the highlighted option visible as suggestions push filters further down the menu.
watch(activeOptionId, (id) => {
  if (id) document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
}, { flush: 'post' });

// Enter submits, except when it is confirming an IME conversion -- see #399.
const enterSubmit = useEnterSubmit(submitFromInput);

/**
 * One merged handler set rather than `v-on` plus a second `@keydown`, so the
 * order the two see a key in is stated here instead of falling out of the
 * template: the menu's own keys are handled first, and `useEnterSubmit` still
 * owns Enter.
 */
const inputHandlers = {
  ...enterSubmit,
  focus: onInputFocus,
  paste: onInputPaste,
  scroll: syncInputScroll,
  compositionstart: () => {
    composing.value = true;
  },
  compositionend: (event: CompositionEvent) => {
    composing.value = false;
    openMenu();
    query.value = inputHead.value + (event.target as HTMLInputElement).value;
    void nextTick(syncInputScroll);
  },
  keydown: (event: KeyboardEvent) => {
    onInputKeydown(event);
    enterSubmit.keydown(event);
  },
};

// A typed key changes what the menu is showing, so a row highlighted before it
// is no longer the row Enter would take.
watch(query, () => {
  filtersOpen.value = false;
  activeOptionId.value = null;
}, { flush: 'sync' });

const inputPlaceholder = computed(() => {
  if (ghostHint.value) return ghostHint.value;
  if (grammarSlugs.value.length > 0 && !query.value) {
    return t('searchFilters.placeholderWithGrammar');
  }
  return t('searchSuggestions.placeholder');
});

const showBatchModal = ref(false);
</script>
<template>
  <SearchModalBatch :open="showBatchModal" @close="showBatchModal = false" />

  <div class="yomitan-ignore">
    <div
      ref="searchBarRef"
      :class="{ 'z-[41]': showMenu }"
      class="relative flex space-x-3 rounded-lg shadow-gray-100 dark:border-neutral-500"
    >
      <div class="relative flex-[1_0_0%] self-start">
        <label for="sentence-search-input" class="block text-sm text-ink font-medium"><span
            class="sr-only">{{ $t('searchSuggestions.placeholder') }}</span></label>
        <!--
          Unified search box: active filter chips sit beside the real native `<input>` so the IME is never disturbed,
          and the box gives up its bottom corners while the command menu unfurls beneath it.
        -->
        <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: clicking box padding focuses the native input -->
        <div
          :class="[showMenu ? 'rounded-b-none' : '', barAccentClass, hasActiveChips ? 'pr-3' : 'pr-36']"
          @copy="onBarCopy"
          class="flex min-h-[50px] w-full cursor-text flex-wrap items-center gap-1.5 rounded-lg border border-hairline bg-input-background py-1.5 pl-3 text-base text-ink transition-[border-radius,border-color] duration-200 ease-out focus-within:border-open motion-reduce:transition-none md:pr-24"
          @click="inputRef?.focus()"
        >
          <!-- Every applied filter is one `key: value` block, its key in the colour of the menu's pill for it. -->
          <template
            v-for="(token, index) in tokens"
            :key="`${token.negated ? '-' : ''}${token.kind}\u0000${token.value}`"
          >
            <!-- Discord-style inline edit: the grammar chip itself expands to accept the optional word, zero duplication. -->
            <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: inner input owns focus; wrapper only stops click bubbling to the search bar -->
            <span
              v-if="typingGrammarWord && editingGrammarSlug === token.value && token.kind === 'grammar' && !token.negated"
              data-testid="grammar-word-inline-pill"
              class="inline-flex max-w-full shrink-0 items-center gap-1 rounded-md bg-lift-strong py-0.5 pl-2 pr-1 text-sm leading-6 ring-1 ring-[color-mix(in_srgb,var(--op)_55%,transparent)]"
              :style="{ '--op': OPERATOR_HUES.grammar }"
              @click.stop
            >
              <span class="shrink-0 font-semibold text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">{{ chipTitle(token) }}:</span>
              <span class="shrink-0 text-ink" lang="ja">{{ tokenLabel({ ...token, word: undefined }) }}</span>
              <span class="shrink-0 text-ink-faint">+</span>
              <span class="relative inline-grid items-center">
                <span
                  aria-hidden="true"
                  class="invisible col-start-1 row-start-1 whitespace-pre px-0.5 text-base sm:text-sm"
                  lang="ja"
                >{{ token.word || t('searchFilters.grammarWordPlaceholder') }}</span>
                <GrammarWordInput
                  :id="`grammar-word-${token.value}`"
                  :model-value="token.word ?? ''"
                  size="1"
                  maxlength="100"
                  enterkeyhint="search"
                  autocapitalize="none"
                  autocorrect="off"
                  data-testid="search-grammar-word"
                  :data-slug="token.value"
                  :data-word-slug="token.value"
                  :aria-label="`${t('searchFilters.grammarWordLabel')} (${t('searchFilters.grammarWordOptional')})`"
                  :aria-invalid="/\s/u.test(token.word ?? '') || undefined"
                  :placeholder="t('searchFilters.grammarWordPlaceholder')"
                  class="col-start-1 row-start-1 w-full min-w-[1ch] [field-sizing:content] bg-transparent px-0.5 text-base text-ink placeholder:text-ink-muted/65 focus:outline-none sm:text-sm"
                  @update:model-value="updateGrammarWord(token.value, $event)"
                  @apply="!/\s/u.test(token.word ?? '') && applyGrammarSelection()"
                  @exit="stopEditingGrammar"
                />
              </span>
              <button
                type="button"
                data-testid="grammar-word-pill-clear"
                class="inline-flex size-5 shrink-0 touch-manipulation select-none items-center justify-center rounded text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
                :aria-label="t('searchFilters.grammarBack')"
                @click="updateGrammarWord(token.value, ''); typingGrammarWord = false; focusAtEnd()"
              >
                <UiBaseIcon :path="mdiClose" w="w-3.5" h="h-3.5" size="14" />
              </button>
            </span>
            <SearchFilterChip
              v-else
              :kind="token.kind"
              :negated="token.negated"
              :filter-title="chipTitle(token)"
              :label="tokenLabel(token)"
              :remove-label="removeFilterLabel(token)"
              :edit-label="editFilterLabel(token)"
              :locked="isTokenLocked(token)"
              :locked-label="t('searchFilters.grammarChipLocked')"
              :data-testid="`search-chip-${token.negated ? 'not-' : ''}${token.kind}`"
              :data-value="token.value"
              @remove="removeToken(index)"
              @edit="editToken(index)"
            />
          </template>

          <span class="flex min-w-[7rem] flex-1 items-center self-stretch"
            :class="{ 'max-md:basis-full max-md:pr-[8.25rem]': hasActiveChips }">
          <!-- The words typed before the key being typed; Backspace through the value and the key reaches them. -->
          <span
            v-if="pendingKey?.before"
            data-testid="search-pending-before"
            class="shrink-0 whitespace-pre py-1.5 pl-1 pr-1.5 text-base text-ink"
          >{{ pendingKey.before }}</span>
          <!--
            One box holds the key being typed and the input, so the pair reads as the chip it will become (the same
            tile as an applied filter's): the value is typed straight after the key. The input never changes parent.
          -->
          <span
            class="flex min-w-0 items-center"
            :class="
              pendingKey
                ? 'h-7 max-w-full flex-none gap-1 rounded-md bg-lift-strong pl-2 pr-2 text-sm'
                : 'flex-1 self-stretch'
            "
            :style="pendingKey ? { '--op': OPERATOR_HUES[pendingKey.negated ? 'exclude' : pendingKey.kind] } : undefined"
          >
          <span
            v-if="pendingKey"
            data-testid="search-pending-key"
            :data-operator="pendingKey.kind"
            class="shrink-0 font-semibold leading-6 text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]"
          >{{ operatorLabel(pendingKey.kind, pendingKey.negated) }}:</span>
          <span class="relative flex min-w-0 items-center" :class="pendingKey ? 'flex-none' : 'flex-1 self-stretch'">
          <span
            v-if="showTypedPaint"
            aria-hidden="true"
            data-testid="search-typed-paint"
            class="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre py-1.5 pl-1 text-base"
          >
            <span :style="{ transform: `translateX(${-inputScrollLeft}px)` }">
              <span
                v-for="(part, index) in parts"
                :key="index"
                :style="part.kind ? { '--op': OPERATOR_HUES[part.negated ? 'exclude' : part.kind] } : undefined"
                :class="part.part === 'key' ? 'text-[color-mix(in_srgb,var(--op)_72%,var(--ink))]' : 'text-ink'"
                :data-part="part.part"
              >{{ part.text }}</span>
            </span>
          </span>
          <input
            ref="inputRef"
            id="sentence-search-input"
            data-testid="search-input"
            :value="inputText"
            @input="onInputText"
            v-on="inputHandlers"
            role="combobox"
            aria-autocomplete="list"
            :aria-expanded="showMenu"
            :aria-controls="ariaControls"
            :aria-activedescendant="activeOptionId ?? undefined"
            autocomplete="off"
            @pointerdown="editingGrammarSlug = null; typingGrammarWord = false; openMenu()"
            class="relative min-w-0 border-0 outline-none caret-[color:var(--ink)] placeholder:text-ink-faint focus:ring-0"
            :class="[
              showTypedPaint ? 'text-transparent' : 'text-ink',
              pendingKey
                ? 'w-auto min-w-[4ch] bg-transparent p-0 text-base leading-6 [field-sizing:content] sm:text-sm sm:leading-6'
                : 'w-full bg-transparent py-1.5 pl-1 text-base',
            ]"
            :placeholder="inputPlaceholder"
          />
          </span>
          </span>
          </span>
        </div>
        <span class="sr-only" role="status" aria-live="polite" data-testid="search-chip-announcement">{{ announcement }}</span>

        <!--
          The menu unrolls out of the bar's bottom edge, top first, its content still: a clip that opens downwards, so
          nothing is laid out again per frame. The side and bottom insets leave room for its shadow.
        -->
        <Transition
          enter-active-class="transition-[clip-path,opacity] duration-[130ms] ease-out motion-reduce:transition-none"
          enter-from-class="opacity-70 motion-reduce:opacity-100 [clip-path:inset(0_-3rem_100%_-3rem)]"
          enter-to-class="[clip-path:inset(0_-3rem_-3rem_-3rem)]"
          leave-active-class="transition-[clip-path] duration-100 ease-[cubic-bezier(0.4,0,1,1)] motion-reduce:transition-none"
          leave-from-class="[clip-path:inset(0_-3rem_-3rem_-3rem)]"
          leave-to-class="[clip-path:inset(0_-3rem_100%_-3rem)]"
        >
          <SearchCommandMenu
            v-if="showMenu"
            :mode="menuMode"
            :suggestions="suggestions"
            :term="suggestionTerm"
            @suggestion-visible="noteSuggestion"
            @select-suggestion="chooseSuggestion"
            @limit-visible="trackLimitShown"
            @limit-cta="trackLimitCta"
            @locked-point="trackLockedPoint('picker', 'click')"
            :filter-options="filterOptions"
            :recents="recentItems"
            :recent-rows="recentRows"
            :show-recents-section="showRecentsSection"
            :grammar-points="filteredGrammarPoints"
            :grammar-loading="grammarCatalog.loading.value"
            :grammar-failed="grammarCatalog.failed.value"
            :selected-grammar-slugs="pickedGrammarSlugs"
            :grammar-word-tokens="grammarWordTokens"
            :editing-grammar-slug="editingGrammarSlug"
            :typing-grammar-word="typingGrammarWord"
            :grammar-word-suggestion="grammarWordSuggestion"
            @start-grammar-word="startTypingGrammarWord"
            @update-grammar-word="updateGrammarWord"
            @apply-grammar="applyGrammarSelection"
            :grammar-negated="pickingExcluded"
            @toggle-grammar-negated="toggleGrammarNegated"
            :grammar-quota="grammarAccess.quota.value"
            :grammar-combo-gate="grammarComboGate"
            :locked-grammar-slugs="[...lockedGrammarSlugs]"
            @sign-in="openLoginModal('grammar_combo')"
            :value-hint="valueHint"
            :length-options="lengthOptions"
            :selected-length="selectedLength"
            @pick-length="pickLength"
            :active-option-id="activeOptionId"
            :recents-loading="recents.loading.value"
            :recents-clearing="recents.clearing.value"
            :show-see-all="user.isLoggedIn"
            :accented="isWindowFocused"
            @select-filter="handleSelectFilter"
            @select-recent="runRecent"
            @forget-recent="forgetRecent"
            @clear-recents="clearRecents"
            @toggle-grammar="toggleGrammarPoint"
            @exit-grammar="exitGrammarSubmenu"
            @clear-grammar="clearCurrentGrammar"
            @apply-value="applyTypedValue"
            @activate="activeOptionId = $event"
            @deactivate="activeOptionId = null"
          />
        </Transition>

        <div class="absolute end-2 flex items-center md:gap-x-2 pointer-events-none"
          :class="hasActiveChips ? 'bottom-2 md:inset-y-0' : 'inset-y-0'">
          <button
            v-if="hasAnyContent"
            type="button"
            data-testid="search-clear"
            :aria-label="$t('common.clearSearch')"
            :title="$t('common.clearSearch')"
            class="pointer-events-auto cursor-pointer inline-flex justify-center items-center rounded-md p-1.5 text-ink-faint hover:text-ink hover:bg-control transition-colors motion-reduce:transition-none"
            @click="clearAll">
            <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" size="20" />
          </button>
          <button
            type="button"
            data-testid="search-filters-toggle"
            :aria-label="filterButtonLabel"
            :title="filterButtonLabel"
            :aria-expanded="filtersVisible"
            :aria-controls="filtersVisible ? SEARCH_COMMAND_LISTBOX_ID : undefined"
            class="relative pointer-events-auto inline-flex cursor-pointer items-center justify-center rounded-md p-1.5 transition-colors hover:bg-control motion-reduce:transition-none"
            :class="filtersVisible || activeFilterCount ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'"
            @mousedown.prevent
            @click="toggleFilters">
            <UiBaseIcon :path="mdiTuneVariant" w="w-5" h="h-5" size="20" />
            <span v-if="activeFilterCount" aria-hidden="true" data-testid="search-filter-count"
              class="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-button-accent-main px-1 text-[11px] font-bold leading-none text-on-accent">
              {{ activeFilterCount }}
            </span>
          </button>
          <!--
            Normal search, below `md` only, where the full-size search button is
            gone. The keyboard's Go key still submits, but it is only there while
            the keyboard is up: a reader who pasted a query, took one off the
            history, or simply put the keyboard away had nothing left to press.
            Inboard of simultaneous search, so the two keep the order they have
            above `md` and that button does not move from where it already sits.
          -->
          <button
            type="button"
            data-testid="search-inline"
            :aria-label="$t('common.search')"
            :title="$t('common.search')"
            class="md:hidden pointer-events-auto cursor-pointer inline-flex justify-center items-center rounded-md p-1.5 text-ink-faint hover:text-ink hover:bg-control transition-colors motion-reduce:transition-none"
            @click="submitFromSearchButton">
            <UiBaseIcon :path="mdiMagnify" w="w-5" h="h-5" size="20" />
          </button>
          <!--
            Simultaneous search, below `md` only. Its standalone button went with
            the search button when the pair was dropped for the keyboard's Go
            key, and it took the feature with it: Go replaces "search", but
            nothing replaced "search several at once", so on a phone there was no
            way in at all. It lands in this strip because the strip is already
            here and already reserved for by the box's padding -- and outboard
            of the clear button, so it keeps one position whether or not there is
            a query to clear.
          -->
          <button
            type="button"
            data-testid="search-batch-inline"
            :aria-label="$t('batchSearch.title')"
            :title="$t('batchSearch.title')"
            class="md:hidden pointer-events-auto cursor-pointer inline-flex justify-center items-center rounded-md p-1.5 text-ink-faint hover:text-ink hover:bg-control transition-colors motion-reduce:transition-none"
            @click="showBatchModal = true">
            <UiBaseIcon :path="mdiTextSearch" w="w-5" h="h-5" size="20" />
          </button>
        </div>

      </div>
      <!--
        Gone below `md`, where two full-size buttons cost a third of the bar. The
        input column takes the width back, and the menu is anchored to that
        column (`inset-x-0` in SearchCommandMenu), so it runs the full width of
        the bar without being repositioned. Neither action is lost with them:
        the strip inside the field carries both at icon size.
      -->
      <div class="hidden md:grid grid-cols-2 gap-2">
        <button type="button"
          data-testid="search-button"
          :aria-label="$t('common.search')"
          :title="$t('common.search')"
          class="col-span-1 py-4 px-4 border border-hairline inline-flex justify-center items-center text-sm font-semibold rounded-lg bg-button-primary-main text-ink hover:bg-button-primary-hover disabled:opacity-50 disabled:pointer-events-none"
          @click="submitFromSearchButton">
          <svg aria-hidden="true" class="flex-shrink-0 size-5" xmlns="http://www.w3.org/2000/svg" width="24" height="24"
            viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
            stroke-linejoin="round">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </button>

        <button type="button"
          :aria-label="$t('batchSearch.title')"
          :title="$t('batchSearch.title')"
          class="col-span-1 py-4 px-4 border border-hairline inline-flex justify-center items-center text-sm font-semibold rounded-lg bg-button-primary-main text-ink hover:bg-button-primary-hover disabled:opacity-50 disabled:pointer-events-none"
          @click="showBatchModal = true">
          <UiBaseIcon :path="mdiTextSearch" w="w-5 md:w-5" h="h-5 md:h-5" size="20" class="" />
        </button>
      </div>
    </div>
    <CommonBaseModal v-if="showGrammarLimit" :open="showGrammarLimit" labelledby="grammar-limit-title"
      z-index-class="z-90" overlay-class="items-center justify-center bg-fixed-scrim/60 px-4"
      panel-class="relative w-full max-w-sm rounded-xl border border-hairline bg-background p-6 shadow-xl"
      @close="showGrammarLimit = false">
      <button type="button" class="absolute right-4 top-4 rounded p-1 text-ink-muted hover:text-ink"
        :aria-label="t('common.close')" @click="showGrammarLimit = false">
        <UiBaseIcon :path="mdiClose" size="18" w="w-5" h="h-5" />
      </button>
      <h2 id="grammar-limit-title" class="pr-6 font-semibold text-ink">{{ t('searchFilters.grammarTitle') }}</h2>
      <p class="my-4 text-sm text-ink-muted">{{ t('searchFilters.grammarComboLockedPatreon') }}</p>
      <NuxtLink :to="localePath('/plus')" @click="trackLimitCta('dialog')" class="inline-flex rounded-md bg-button-accent-main px-4 py-2 text-sm font-semibold text-on-accent">
        {{ t('searchFilters.grammarComboSeePatreon') }}
      </NuxtLink>
    </CommonBaseModal>
  </div>
</template>
