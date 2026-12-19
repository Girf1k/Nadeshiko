// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { computed, nextTick, reactive, ref, shallowRef } from 'vue';
import type { SearchableGrammarPoint } from '~/utils/grammar';

const route = reactive({ path: '/search/word', params: { query: 'word' }, query: {} as Record<string, unknown> });
const push = vi.fn();
const navigateTo = vi.fn();
const narrow = vi.fn();
const forget = vi.fn();
const clear = vi.fn();
const loadGrammar = vi.fn();
const grammarPoints = ref<SearchableGrammarPoint[]>([
  {
    slug: 'te-mo-ii',
    searchSlug: 'te-mo-ii',
    name: 'てもいい',
    pattern: '〜てもいい',
    meaning: 'may, it is fine to',
    level: 'N5',
    sentences: 400,
  },
  {
    slug: 'kara-because',
    searchSlug: 'kara-because',
    name: 'から',
    pattern: 'から',
    meaning: 'because',
    level: 'N5',
    sentences: 900,
  },
]);

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
const dictionary = vi.fn().mockResolvedValue({ entry: null, others: [] });
vi.stubGlobal('$fetch', dictionary);
const searchMedia = vi.fn().mockResolvedValue({ media: [] });
vi.stubGlobal('useNadeshikoSdk', () => ({ searchMedia }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (m: { nameEn: string }) => m.nameEn }));
vi.stubGlobal('useHiddenMedia', () => ({ isMediaHidden: () => false }));
vi.stubGlobal('useHiddenCategories', () => ({ visibleCategories: ref(['ANIME']) }));
vi.stubGlobal('useRoute', () => route);
// `currentRoute`, not `useRoute()`: this component reads the router's own ref so
// it updates when a navigation is CONFIRMED rather than when it starts.
vi.stubGlobal('useRouter', () => ({
  push,
  replace: vi.fn(),
  resolve: (target: { path: string; query?: Record<string, unknown> }) => ({
    fullPath: `${target.path}${target.query ? `?${new URLSearchParams(target.query as Record<string, string>).toString()}` : ''}`,
  }),
  currentRoute: shallowRef(route),
}));
vi.stubGlobal('navigateTo', navigateTo);
// Keyed, as Nuxt's is: the bar and the search share state through it (`useSearchFilterUsage`).
const states = new Map<string, ReturnType<typeof ref>>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
const useEventListener = vi.fn();
vi.stubGlobal('useEventListener', useEventListener);
vi.stubGlobal('onClickOutside', vi.fn());
vi.stubGlobal('useDebounceFn', (fn: unknown) => fn);
vi.stubGlobal('navigateSearchSentence', vi.fn());
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));
const user = reactive({ isLoggedIn: true, preferences: {} });
vi.stubGlobal('userStore', () => user);
const openLoginModal = vi.fn();
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
import { useGrammarAccess } from '~/composables/useGrammarAccess';
// The real one, over the stubbed `useState` and `userStore`: what it was told decides what the list locks.
vi.stubGlobal('useGrammarAccess', useGrammarAccess);
vi.stubGlobal('useSearchRecents', () => ({
  recents: ref([]),
  loading: ref(false),
  clearing: ref(false),
  isRecording: ref(false),
  load: vi.fn(),
  remember: vi.fn(),
  forget,
  clear,
  narrow,
}));
vi.stubGlobal('useSearchGrammarCatalog', () => ({
  points: grammarPoints,
  loaded: ref(true),
  loading: ref(false),
  failed: ref(false),
  bySlug: computed(() => new Map(grammarPoints.value.map((p) => [p.slug, p]))),
  load: loadGrammar,
}));

import { useEnterSubmit } from '~/composables/useEnterSubmit';
// The real one: Enter here has to survive an IME confirming a conversion, which
// is the whole reason that composable exists (#399).
vi.stubGlobal('useEnterSubmit', useEnterSubmit);
import { useSearchFilterUsage } from '~/composables/useSearchFilterUsage';
// The real one, over the stubbed `useState`: the tests read back what a search reported.
vi.stubGlobal('useSearchFilterUsage', useSearchFilterUsage);

import InputSegment from './InputSegment.vue';

const recent = (query: string) => ({ query, media: null });

const mounted: { unmount: () => void }[] = [];

function render(items: ReturnType<typeof recent>[] = []) {
  narrow.mockReturnValue(items);
  const wrapper = mount(InputSegment, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        SearchCommandMenu: {
          name: 'SearchCommandMenu',
          props: [
            'mode',
            'filterOptions',
            'suggestions',
            'recents',
            'recentRows',
            'showRecentsSection',
            'grammarPoints',
            'grammarNegated',
            'grammarWordTokens',
            'grammarWordSuggestion',
            'valueHint',
            'lengthOptions',
            'selectedLength',
            'grammarComboGate',
            'lockedGrammarSlugs',
            'activeOptionId',
          ],
          emits: [
            'select-filter',
            'select-recent',
            'toggle-grammar',
            'update-grammar-word',
            'apply-grammar',
            'exit-grammar',
            'clear-grammar',
            'apply-value',
            'pick-length',
            'sign-in',
          ],
          template: `<div data-testid="command-menu" :data-mode="mode" :data-active-id="activeOptionId ?? ''"
            :data-negated="grammarNegated" :data-gate="grammarComboGate ?? ''">
            <button data-testid="stub-sign-in" @click="$emit('sign-in')" />
            <button v-if="valueHint" data-testid="stub-apply" @click="$emit('apply-value')" />
            <ul v-if="mode === 'length'" data-testid="length-list">
              <li v-for="o in lengthOptions" :key="o.value" :data-length="o.value" :data-custom="o.custom"
                @click="$emit('pick-length', o.value)">{{ o.value }}</li>
            </ul>
            <output data-testid="stub-recent-rows">{{ JSON.stringify(recentRows ?? []) }}</output>
            <ul data-testid="filters">
              <li v-for="f in filterOptions" :key="f.kind" :data-filter="f.kind" :data-enabled="f.enabled"
                :data-active="activeOptionId === 'search-filter-' + f.kind"
                @click="$emit('select-filter', f.kind)">{{ f.kind }}</li>
            </ul>
            <ul v-if="showRecentsSection && recents.length" data-testid="recents">
              <li v-for="(it, i) in recents" :key="i" :data-recent="i"
                :data-active="activeOptionId === 'search-recent-' + i"
                @click="$emit('select-recent', i)">{{ it.query }}</li>
            </ul>
            <button v-if="mode === 'grammar'" data-testid="search-grammar-apply" @click="$emit('apply-grammar')">Apply</button>
            <button v-if="mode === 'grammar'" data-testid="stub-clear-grammar" @click="$emit('clear-grammar')" />
            <input v-for="g in grammarWordTokens" :key="g.value" :data-word-slug="g.value" :value="g.word ?? ''" @input="$emit('update-grammar-word',g.value,$event.target.value)" />
            <ul v-if="mode === 'grammar'" data-testid="grammar-list">
              <li v-for="g in grammarPoints" :key="g.slug" :data-grammar="g.slug"
                :data-locked="(lockedGrammarSlugs ?? []).includes(g.searchSlug)"
                @click="$emit('toggle-grammar', g)">{{ g.pattern }}</li>
            </ul>
          </div>`,
        },
        CommonBaseModal: { template: '<div role="dialog"><slot /></div>' },
        SearchModalBatch: true,
        SearchFilterChip: {
          props: ['kind', 'negated', 'label', 'removeLabel', 'editLabel', 'locked', 'lockedLabel'],
          emits: ['remove', 'edit'],
          template: `<span :data-operator="kind" :data-locked="locked"><button data-testid="search-chip-edit" :aria-label="editLabel"
            @click.stop="$emit('edit')">{{ negated ? '-' : '' }}{{ kind }}: {{ label }}</button><button data-testid="search-chip-remove"
            :aria-label="removeLabel" @click.stop="$emit('remove')" /></span>`,
        },
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}

const input = (w: ReturnType<typeof render>) => w.get('[data-testid="search-input"]');
/** The row a screen reader would announce as current, or null for the input. */
const activeRow = (w: ReturnType<typeof render>) => input(w).attributes('aria-activedescendant') ?? null;
const rowsShown = (w: ReturnType<typeof render>) => w.findAll('[data-recent]').map((n) => n.text());
/**
 * The box's whole text as the reader reads it: the words before a key being typed, that key's chip and the input.
 */
const value = (w: ReturnType<typeof render>) => {
  const typed = (input(w).element as HTMLInputElement).value;
  const key = w.find('[data-testid="search-pending-key"]');
  if (!key.exists()) return typed;
  const before = w.find('[data-testid="search-pending-before"]');
  return `${before.exists() ? `${before.text()} ` : ''}${key.text()}${typed}`;
};
/** Let the async handlers (submit, focus at end) run to the end. */
const flush = async () => {
  for (let i = 0; i < 4; i++) await nextTick();
};
const lastTarget = () =>
  navigateTo.mock.calls.at(-1)?.[0] as { path: string; query?: Record<string, unknown> } | undefined;

async function arrow(w: ReturnType<typeof render>, key: 'ArrowDown' | 'ArrowUp') {
  await input(w).trigger('keydown', { key });
}

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  user.isLoggedIn = true;
  route.path = '/search/word';
  route.params = { query: 'word' };
  route.query = {};
  narrow.mockReturnValue([]);
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('word and title suggestions', () => {
  const media = [{ publicId: 'death-note', slug: 'death-note', category: 'ANIME', nameEn: 'Death Note' }];
  const answer = {
    entry: { headword: '死', reading: 'シ', entries: [{ senses: [{ definitions: [{ lang: 'en', text: 'death' }] }] }] },
    others: [],
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test.each(['death note', 'DEATH N', 'Death Note!'])('prioritizes a title for %s', async (term) => {
    dictionary.mockResolvedValue(answer);
    searchMedia.mockResolvedValueOnce({ media });
    route.params = { query: '' };
    const wrapper = render([recent('death note')]);
    await input(wrapper).setValue(term);
    await vi.advanceTimersByTimeAsync(250);
    expect(rowsShown(wrapper)).toEqual([]);
    const menu = wrapper.getComponent({ name: 'SearchCommandMenu' });
    expect(menu.props('suggestions')[0].kind).toBe('media');
    dictionary.mockResolvedValue({ entry: null, others: [] });
  });

  test('a sentence with no matches leaves Enter in charge', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('今日はいい天気ですね。')]);
    await input(wrapper).setValue('今日はいい天気ですね。');
    await vi.advanceTimersByTimeAsync(250);
    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
    expect(dictionary).not.toHaveBeenCalled();
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()?.path).toBe(`/search/${encodeURIComponent('今日はいい天気ですね。')}`);
  });

  test('a grammar pattern outranks a word but plain Enter still searches sentences', async () => {
    dictionary.mockResolvedValueOnce({ entry: { headword: 'から' }, others: [] });
    const wrapper = render();
    await input(wrapper).setValue('から');
    await vi.advanceTimersByTimeAsync(250);
    expect(wrapper.getComponent({ name: 'SearchCommandMenu' }).props('suggestions')).toMatchObject([
      { kind: 'grammar', locked: false, point: { searchSlug: 'kara-because' } },
      { kind: 'word', word: { headword: 'から' } },
    ]);
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()?.path).toBe(`/search/${encodeURIComponent('から')}`);
  });

  test('an explicit selection replaces romaji with a chip and keeps existing filters', async () => {
    route.query = { len: '5-20' };
    const wrapper = render();
    await input(wrapper).setValue('temoii');
    await arrow(wrapper, 'ArrowDown');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(value(wrapper)).toBe('');
    expect(wrapper.get('[data-testid="search-chip-grammar"]').attributes('data-value')).toBe('te-mo-ii');
    expect(wrapper.get('[data-testid="search-filter-count"]').text()).toBe('2');
    expect(navigateTo).not.toHaveBeenCalled();
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()?.query).toMatchObject({ grammar: 'te-mo-ii', len: '5-20' });
  });

  test('counts the visible limit once per opening across typing and separates the inline CTA', async () => {
    useGrammarAccess().record('limited-patreon', 'other|');
    const wrapper = render();
    await input(wrapper).setValue('てもいい');
    const menu = () => wrapper.getComponent({ name: 'SearchCommandMenu' });
    expect(capture).not.toHaveBeenCalled();
    menu().vm.$emit('limit-visible', 'suggestions');
    await input(wrapper).setValue('から');
    menu().vm.$emit('limit-visible', 'suggestions');
    menu().vm.$emit('limit-cta', 'suggestions');
    expect(capture.mock.calls).toEqual([
      ['grammar_paywall_shown', { source: 'suggestions' }],
      ['grammar_paywall_cta_clicked', { source: 'suggestions' }],
    ]);
    await input(wrapper).trigger('keydown', { key: 'Escape' });
    await input(wrapper).setValue('てもいい');
    menu().vm.$emit('limit-visible', 'suggestions');
    expect(capture).toHaveBeenCalledTimes(3);
  });

  test('records a repeat without sending the pattern or showing a dialog', async () => {
    useGrammarAccess().record('trial', 'te-mo-ii|');
    useGrammarAccess().record('limited-patreon', 'other|');
    const wrapper = render();
    await input(wrapper).setValue('てもいい');
    await arrow(wrapper, 'ArrowDown');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(capture.mock.calls.filter(([name]) => name.startsWith('grammar_'))).toEqual([
      ['grammar_repeat_selected', { source: 'suggestions' }],
    ]);
    expect(capture).toHaveBeenCalledWith('search_suggestion_selected', {
      type: 'grammar',
      position: 1,
      category_position: 1,
      method: 'keyboard',
      query_length: 4,
      locked: false,
    });
  });

  test('only opens the Plus dialog when an exhausted reader chooses a locked suggestion', async () => {
    useGrammarAccess().record('limited-patreon', 'other|');
    const wrapper = render();
    await input(wrapper).setValue('てもいい');
    await arrow(wrapper, 'ArrowDown');
    expect(wrapper.find('#grammar-limit-title').exists()).toBe(false);
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(wrapper.get('[role="dialog"]').text()).toContain('searchFilters.grammarComboSeePatreon');
    expect(wrapper.find('[data-testid="search-chip-grammar"]').exists()).toBe(false);
    expect(value(wrapper)).toBe('てもいい');
    await wrapper.get('[role="dialog"] a').trigger('click');
    expect(capture).toHaveBeenCalledWith(
      'search_suggestion_selected',
      expect.objectContaining({ type: 'grammar', locked: true }),
    );
    expect(capture.mock.calls.filter(([name]) => name.startsWith('grammar_'))).toEqual([
      ['grammar_locked_point_selected', { source: 'suggestions', method: 'keyboard' }],
      ['grammar_paywall_shown', { source: 'dialog' }],
      ['grammar_paywall_cta_clicked', { source: 'dialog' }],
    ]);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('a locked suggestion opens the access explanation without adding a chip', async () => {
    user.isLoggedIn = false;
    const wrapper = render();
    await input(wrapper).setValue('てもいい');
    await arrow(wrapper, 'ArrowDown');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-gate')).toBe('locked-sign-in');
    expect(wrapper.find('[data-testid="search-chip-grammar"]').exists()).toBe(false);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('groups visible categories across edits, then counts a word click once without query text', async () => {
    dictionary.mockResolvedValueOnce(answer);
    searchMedia.mockResolvedValueOnce({ media });
    const wrapper = render();
    await input(wrapper).setValue('から');
    wrapper.getComponent({ name: 'SearchCommandMenu' }).vm.$emit('suggestion-visible', 'grammar');
    await input(wrapper).setValue('death');
    await vi.advanceTimersByTimeAsync(250);
    const menu = wrapper.getComponent({ name: 'SearchCommandMenu' });
    menu.vm.$emit('suggestion-visible', 'media');
    menu.vm.$emit('suggestion-visible', 'media');
    expect(capture).not.toHaveBeenCalled();
    menu.vm.$emit('select-suggestion', menu.props('suggestions')[0]);
    await flush();
    expect(capture.mock.calls).toEqual([
      ['search_suggestions_shown', { types: ['grammar', 'media', 'word'], outcome: 'selected', selected_type: 'word' }],
      [
        'search_suggestion_selected',
        { type: 'word', position: 1, category_position: 1, query_length: 5, method: 'click', locked: false },
      ],
    ]);
  });

  test('counts dismissals once per opening even if a suggestion scrolls back into view', async () => {
    const wrapper = render();
    for (const term of ['から', 'てもいい']) {
      await input(wrapper).setValue(term);
      const menu = wrapper.getComponent({ name: 'SearchCommandMenu' });
      menu.vm.$emit('suggestion-visible', 'grammar');
      menu.vm.$emit('suggestion-visible', 'grammar');
      await input(wrapper).trigger('keydown', { key: 'Escape' });
    }
    expect(capture.mock.calls).toEqual(
      Array(2).fill(['search_suggestions_shown', { types: ['grammar'], outcome: 'closed', selected_type: null }]),
    );
  });

  test('plain Enter submits the typed term even when both sources answer', async () => {
    dictionary.mockResolvedValueOnce(answer);
    searchMedia.mockResolvedValueOnce({ media });
    const wrapper = render();
    await input(wrapper).setValue('death');
    await vi.advanceTimersByTimeAsync(250);
    const menu = wrapper.getComponent({ name: 'SearchCommandMenu' });
    expect(menu.props('suggestions')).toMatchObject([
      { kind: 'word', word: { headword: '死', reading: 'し' } },
      { kind: 'media', title: 'Death Note' },
    ]);
    menu.vm.$emit('suggestion-visible', 'word');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()?.path).toBe('/search/death');
    expect(capture.mock.calls).toEqual([
      ['search_suggestions_shown', { types: ['word'], outcome: 'sentence_enter', selected_type: null }],
    ]);
  });

  test('the keyboard can pick a title when the dictionary fails', async () => {
    dictionary.mockRejectedValueOnce(new Error('unavailable'));
    searchMedia.mockResolvedValueOnce({ media });
    const wrapper = render();
    await input(wrapper).setValue('death');
    await vi.advanceTimersByTimeAsync(250);
    await arrow(wrapper, 'ArrowDown');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(push).toHaveBeenCalledWith('/media/death-note');
    expect(capture).toHaveBeenCalledWith('search_suggestion_selected', {
      type: 'media',
      position: 1,
      category_position: 1,
      query_length: 5,
      method: 'keyboard',
      locked: false,
    });
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('a late title response cannot replace suggestions for the next term', async () => {
    let finish!: (response: { media: typeof media }) => void;
    searchMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const wrapper = render();
    await input(wrapper).setValue('death');
    await vi.advanceTimersByTimeAsync(250);
    await input(wrapper).setValue('猫');
    await vi.advanceTimersByTimeAsync(250);
    finish({ media });
    await flush();
    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('neither IME text nor a grammar operator starts a lookup', async () => {
    const wrapper = render();
    await input(wrapper).trigger('compositionstart');
    await input(wrapper).setValue('た');
    await vi.advanceTimersByTimeAsync(250);
    await input(wrapper).trigger('compositionend');
    await input(wrapper).setValue('grammar:n5');
    await vi.advanceTimersByTimeAsync(250);
    expect(searchMedia).not.toHaveBeenCalled();
    expect(dictionary).not.toHaveBeenCalled();
  });
});

describe('the box itself', () => {
  test('starts from the query in the URL', () => {
    expect((input(render()).element as HTMLInputElement).value).toBe('word');
  });

  test('follows the URL when the reader navigates', async () => {
    const wrapper = render();
    route.params = { query: 'other' };
    await nextTick();

    expect((input(wrapper).element as HTMLInputElement).value).toBe('other');
  });

  test('the clear button empties text and active chips', async () => {
    route.query = { match: 'contains', grammar: 'te-mo-ii' };
    const wrapper = render();

    await wrapper.get('[data-testid="search-clear"]').trigger('click');

    expect((input(wrapper).element as HTMLInputElement).value).toBe('');
    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="search-chip-grammar"]').exists()).toBe(false);
  });

  test('renders chips from the URL; Backspace on an empty box turns the last one back into its text', async () => {
    route.params = { query: '' };
    route.query = { match: 'contains', grammar: 'te-mo-ii' };
    const wrapper = render();

    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="search-chip-grammar"]').text()).toContain('〜てもいい');

    await input(wrapper).trigger('keydown', { key: 'Backspace' });
    expect(wrapper.find('[data-testid="search-chip-grammar"]').exists()).toBe(false);
    expect(value(wrapper)).toBe('grammar:てもいい');
    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(true);

    // Backspace at the start of the value takes the colon, as in plain text; then the reader clears the rest.
    (input(wrapper).element as HTMLInputElement).setSelectionRange(0, 0);
    await input(wrapper).trigger('keydown', { key: 'Backspace' });
    expect(value(wrapper)).toBe('grammarてもいい');
    await input(wrapper).setValue('');
    await input(wrapper).trigger('keydown', { key: 'Backspace' });
    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(false);
    expect(value(wrapper)).toBe('contains:');
    // Editing a chip is not a new search.
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('a chip’s × removes it and searches again', async () => {
    route.query = { match: 'contains', grammar: 'te-mo-ii' };
    const wrapper = render();

    expect(wrapper.get('[data-testid="search-filter-count"]').text()).toBe('2');
    await wrapper.get('[data-testid="search-chip-grammar"] [data-testid="search-chip-remove"]').trigger('click');
    await flush();
    expect(wrapper.get('[data-testid="search-filter-count"]').text()).toBe('1');
    expect(lastTarget()?.query).toEqual({ match: 'contains' });

    await wrapper.get('[data-testid="search-chip-contains"] [data-testid="search-chip-remove"]').trigger('click');
    await flush();
    expect(wrapper.find('[data-testid="search-filter-count"]').exists()).toBe(false);
    expect(lastTarget()?.query).toBeUndefined();
  });
});

describe('typed operators', () => {
  beforeEach(() => {
    route.params = { query: '' };
  });

  test('a search in the URL reads back as text plus one chip per filter', () => {
    route.params = { query: encodeURIComponent('食べる "て いる" -車') };
    route.query = { grammar: 'te-mo-ii' };
    const wrapper = render();

    expect(value(wrapper)).toBe('食べる');
    expect(wrapper.get('[data-testid="search-chip-exact"]').text()).toContain('exact: て いる');
    expect(wrapper.get('[data-testid="search-chip-exclude"]').text()).toContain('exclude: 車');
    expect(wrapper.get('[data-testid="search-chip-grammar"]').text()).toContain('grammar: 〜てもいい');
  });

  test('every chip can be removed, and says which filter its button removes', async () => {
    route.params = { query: encodeURIComponent('食べる -車') };
    const wrapper = render();

    const remove = wrapper.get('[data-testid="search-chip-exclude"] [data-testid="search-chip-remove"]');
    expect(remove.attributes('aria-label')).toBe('searchFilters.removeFilter');
    await remove.trigger('click');
    await flush();

    expect(lastTarget()?.path).toBe(`/search/${encodeURIComponent('食べる')}`);
  });

  test('a phrase typed by hand in quotes becomes its chip when searched', async () => {
    const wrapper = render();
    await input(wrapper).setValue('"食べる"');

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(value(wrapper)).toBe('');
    expect(wrapper.get('[data-testid="search-chip-exact"]').attributes('data-value')).toBe('食べる');
  });

  test('Backspace into a chip with spaces quotes its value back', async () => {
    route.params = { query: encodeURIComponent('"て いる"') };
    const wrapper = render();

    await input(wrapper).trigger('keydown', { key: 'Backspace' });

    expect(value(wrapper)).toBe('exact:"て いる"');
  });

  test('picking a key from the menu writes it into the box, around the word just typed', async () => {
    route.params = { query: '食べる' };
    const wrapper = render();
    await input(wrapper).trigger('focus');

    await wrapper.get('[data-testid="search-filters-toggle"]').trigger('click');
    await wrapper.get('[data-filter="exact"]').trigger('click');
    await flush();

    expect(value(wrapper)).toBe('exact:食べる');
    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-mode')).toBe('value');
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('the active include polarity drops the grammar token', async () => {
    const wrapper = render();
    await input(wrapper).setValue('食べる grammar:te-mo-ii');
    await flush();

    await wrapper.get('[data-testid="stub-clear-grammar"]').trigger('click');
    await flush();

    expect(value(wrapper)).toBe('食べる');
    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('picking grammar starts a grammar: token and lists the points', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');

    await wrapper.get('[data-testid="search-filters-toggle"]').trigger('click');
    await wrapper.get('[data-filter="grammar"]').trigger('click');
    await flush();

    expect(value(wrapper)).toBe('grammar:');
    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-mode')).toBe('grammar');
    expect(loadGrammar).toHaveBeenCalled();
  });

  test('Tab completes a half-typed key without listing filters', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('gr');

    expect(wrapper.findAll('[data-filter]')).toHaveLength(0);
    await input(wrapper).trigger('keydown', { key: 'Tab' });
    await flush();

    expect(value(wrapper)).toBe('grammar:');
  });

  test('Enter applies every token, wherever it sits, then searches', async () => {
    const wrapper = render();
    await input(wrapper).setValue('食べる grammar:te-mo-ii exclude:車');

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(lastTarget()).toEqual({
      path: `/search/${encodeURIComponent('食べる -車')}`,
      query: { grammar: 'te-mo-ii' },
    });
  });

  test('exact: becomes quotes and contains: the inside-words chip', async () => {
    const wrapper = render();
    await input(wrapper).setValue('exact:食べる');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()?.path).toBe(`/search/${encodeURIComponent('"食べる"')}`);

    await input(wrapper).setValue('contains:糊');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()).toEqual({ path: `/search/${encodeURIComponent('糊')}`, query: { match: 'contains' } });
  });

  test('Tab commits the key being typed and keeps typing after it', async () => {
    const wrapper = render();
    await input(wrapper).setValue('contains:糊');

    await input(wrapper).trigger('keydown', { key: 'Tab' });
    await flush();

    expect(value(wrapper)).toBe('');
    expect(wrapper.get('[data-testid="search-chip-contains"]').attributes('data-value')).toBe('糊');
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('a space is part of a phrase: two words make one exact chip, and each excluded word its own', async () => {
    const wrapper = render();
    await input(wrapper).setValue('exact:食べて いる');
    await input(wrapper).trigger('keydown', { key: ' ' });
    expect(value(wrapper)).toBe('exact:食べて いる');

    await input(wrapper).trigger('keydown', { key: 'Tab' });
    await flush();
    expect(wrapper.get('[data-testid="search-chip-exact"]').attributes('data-value')).toBe('食べて いる');

    await input(wrapper).setValue('exclude:車 犬');
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(wrapper.findAll('[data-testid="search-chip-exclude"]').map((c) => c.attributes('data-value'))).toEqual([
      '車',
      '犬',
    ]);
    expect(lastTarget()?.path).toBe(`/search/${encodeURIComponent('"食べて いる" -車 -犬')}`);
  });

  test('exclude works with no word at all: every sentence except those', async () => {
    const wrapper = render();
    await input(wrapper).setValue('exclude:車');

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(lastTarget()?.path).toBe(`/search/${encodeURIComponent('-車')}`);
  });

  test('a space inside a quoted exact value is just a space', async () => {
    const wrapper = render();
    await input(wrapper).setValue('exact:"食べ');

    await input(wrapper).trigger('keydown', { key: ' ' });

    expect(value(wrapper)).toBe('exact:"食べ');
    expect(wrapper.find('[data-testid="search-chip-contains"]').exists()).toBe(false);
  });

  test('a grammar value naming one point becomes its chip, typed with the IME’s full-width colon', async () => {
    const wrapper = render();
    await input(wrapper).setValue('文法：から');

    await input(wrapper).trigger('keydown', { key: 'Tab' });
    await flush();

    expect(value(wrapper)).toBe('');
    expect(wrapper.get('[data-testid="search-chip-grammar"]').attributes('data-value')).toBe('kara-because');
  });

  test('Enter on a grammar value naming several points does not search: it highlights the first to pick', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('grammar:n5');

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(navigateTo).not.toHaveBeenCalled();
    expect(value(wrapper)).toBe('grammar:n5');
    expect(activeRow(wrapper)).toBe('search-grammar-te-mo-ii');

    // A second Enter selects it, then Apply commits the selection and optional word.
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(navigateTo).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="search-grammar-apply"]').trigger('click');
    await flush();
    expect(lastTarget()).toEqual({ path: '/search', query: { grammar: 'te-mo-ii' } });
  });

  test('a key the IME is still composing is left alone', async () => {
    const wrapper = render();
    await input(wrapper).setValue('contains:糊');

    await input(wrapper).trigger('keydown', { key: ' ', isComposing: true });

    expect(value(wrapper)).toBe('contains:糊');
  });
});

describe('typing, copying and pasting a search', () => {
  const clipboard = (text = '') => ({ getData: vi.fn(() => text), setData: vi.fn() });

  test('a key becomes a chip the moment its colon goes in, and the input asks for its value', async () => {
    route.params = { query: '' };
    const wrapper = render();
    await input(wrapper).setValue('食べる grammar:');
    await flush();

    expect(wrapper.get('[data-testid="search-pending-before"]').text()).toBe('食べる');
    expect(wrapper.get('[data-testid="search-pending-key"]').text()).toBe('grammar:');
    expect((input(wrapper).element as HTMLInputElement).value).toBe('');
    expect(input(wrapper).attributes('placeholder')).toBe('searchFilters.ghost.grammar');

    await input(wrapper).setValue('から');
    await flush();
    expect(value(wrapper)).toBe('食べる grammar:から');
    expect(input(wrapper).attributes('placeholder')).not.toBe('searchFilters.ghost.grammar');
  });

  test('Backspace at the start of the value turns the key chip back into its word', async () => {
    route.params = { query: '' };
    const wrapper = render();
    await input(wrapper).setValue('exact:');
    await flush();
    (input(wrapper).element as HTMLInputElement).setSelectionRange(0, 0);
    await input(wrapper).trigger('keydown', { key: 'Backspace' });
    await flush();

    expect(wrapper.find('[data-testid="search-pending-key"]').exists()).toBe(false);
    expect(value(wrapper)).toBe('exact');
  });

  test('a key typed earlier keeps its colour; an IME mid-composition draws its own text', async () => {
    route.params = { query: '' };
    const wrapper = render();
    await input(wrapper).setValue('食べる');
    expect(wrapper.find('[data-testid="search-typed-paint"]').exists()).toBe(false);

    await input(wrapper).setValue('grammar:から 食べ');
    await flush();
    expect(wrapper.get('[data-testid="search-typed-paint"] [data-part="key"]').text()).toBe('grammar:');
    expect(input(wrapper).classes()).toContain('text-transparent');
    await input(wrapper).trigger('compositionstart');
    expect(input(wrapper).classes()).not.toContain('text-transparent');
    await input(wrapper).trigger('compositionend');
    expect(input(wrapper).classes()).toContain('text-transparent');
  });

  test('pasting a typed search turns its keys into chips at once', async () => {
    route.params = { query: '' };
    const wrapper = render();
    const clipboardData = clipboard('食べる grammar:から exclude:車');
    await input(wrapper).trigger('paste', { clipboardData });
    await flush();

    expect(value(wrapper)).toBe('食べる');
    expect(wrapper.get('[data-testid="search-chip-grammar"]').attributes('data-value')).toBe('kara-because');
    expect(wrapper.get('[data-testid="search-chip-exclude"]').attributes('data-value')).toBe('車');
    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('pasting plain words is left to the input', async () => {
    route.params = { query: '' };
    const wrapper = render();
    const clipboardData = clipboard('食べる');
    await input(wrapper).trigger('paste', { clipboardData });
    await flush();
    expect(wrapper.findAll('[data-testid^="search-chip-"][data-value]')).toHaveLength(0);
  });

  test('copying the whole box copies the chips too, as the text that types them', async () => {
    route.params = { query: '食べる' };
    route.query = { grammar: 'te-mo-ii' };
    const wrapper = render();
    const el = input(wrapper).element as HTMLInputElement;
    el.setSelectionRange(0, el.value.length);
    const clipboardData = clipboard();
    await input(wrapper).trigger('copy', { clipboardData });

    expect(clipboardData.setData).toHaveBeenCalledWith('text/plain', '食べる grammar:te-mo-ii');
  });

  test('copying part of the words is left to the input', async () => {
    route.params = { query: '食べる' };
    route.query = { grammar: 'te-mo-ii' };
    const wrapper = render();
    (input(wrapper).element as HTMLInputElement).setSelectionRange(0, 1);
    const clipboardData = clipboard();
    await input(wrapper).trigger('copy', { clipboardData });

    expect(clipboardData.setData).not.toHaveBeenCalled();
  });
});

describe('opening the contextual command menu', () => {
  test('an empty box stays closed without history', async () => {
    route.params = { query: '' };
    const wrapper = render();
    await input(wrapper).trigger('focus');
    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('focusing the box offers recents without filters', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('猫'), recent('犬')]);

    await input(wrapper).trigger('focus');

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-filter]')).toHaveLength(0);
    expect(rowsShown(wrapper)).toEqual(['猫', '犬']);
  });

  test('no empty menu while waiting for suggestions without history', async () => {
    const wrapper = render([]);

    await input(wrapper).trigger('focus');

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="recents"]').exists()).toBe(false);
  });

  test('typing grammar:n5 switches to the grammar submenu and loads catalog', async () => {
    route.params = { query: '' };
    const wrapper = render([]);
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('grammar:n5');
    await nextTick();

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-mode')).toBe('grammar');
    expect(loadGrammar).toHaveBeenCalled();
    expect(wrapper.findAll('[data-grammar]').map((n) => n.attributes('data-grammar'))).toEqual([
      'te-mo-ii',
      'kara-because',
    ]);
  });

  describe('coming back to the tab', () => {
    const windowHandler = (name: 'focus' | 'blur') => {
      const calls = vi.mocked(useEventListener).mock.calls as unknown as [unknown, string, () => void][];
      const call = calls.find(([target, event]) => target === window && event === name);
      if (!call) throw new Error(`no window ${name} listener`);
      return call[2];
    };

    test('the browser handing focus back to the box does not open it', async () => {
      route.params = { query: '' };
      const wrapper = render([recent('猫')]);
      (input(wrapper).element as HTMLInputElement).focus();
      await new Promise((r) => setTimeout(r, 0));

      windowHandler('blur')();
      windowHandler('focus')();
      await input(wrapper).trigger('focus');

      expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
    });

    test('a real focus afterwards still opens it', async () => {
      route.params = { query: '' };
      const wrapper = render([recent('猫')]);
      (input(wrapper).element as HTMLInputElement).focus();
      await new Promise((r) => setTimeout(r, 0));

      windowHandler('blur')();
      windowHandler('focus')();
      await new Promise((r) => setTimeout(r, 0));
      await input(wrapper).trigger('focus');

      expect(rowsShown(wrapper)).toEqual(['猫']);
    });
  });

  test('the filter button toggles an exclusive menu and preserves the typed term', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('猫')]);
    await input(wrapper).setValue('gr');
    const toggle = wrapper.get('[data-testid="search-filters-toggle"]');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.findAll('[data-filter]')).toHaveLength(5);
    expect(rowsShown(wrapper)).toEqual([]);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(value(wrapper)).toBe('gr');
    await toggle.trigger('click');
    await wrapper.get('[data-filter="exact"]').trigger('click');
    await flush();
    expect(value(wrapper)).toBe('exact:gr');
  });

  test('back from the grammar submenu returns to the filters', async () => {
    const wrapper = render();
    await input(wrapper).setValue('猫 grammar:n5');
    await flush();
    wrapper.getComponent({ name: 'SearchCommandMenu' }).vm.$emit('exit-grammar');
    await flush();
    expect(value(wrapper)).toBe('猫');
    expect(wrapper.findAll('[data-filter]')).toHaveLength(5);
  });

  test('an arrow opens it too', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('猫')]);

    await arrow(wrapper, 'ArrowDown');

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(true);
  });
});

describe('keyboard navigation across filters and recents', () => {
  async function open(items: ReturnType<typeof recent>[]) {
    route.params = { query: '' };
    const wrapper = render(items);
    await input(wrapper).trigger('focus');
    return wrapper;
  }

  test('nothing is preselected, so Enter submits what was typed', async () => {
    // A preselected first row turns Enter into "search something else".
    const wrapper = await open([recent('猫'), recent('犬')]);

    expect(activeRow(wrapper)).toBeNull();
  });

  test('down walks only the visible filters and returns to typing at the end', async () => {
    // Not a wrap to the first row: the query is a position in this list, and
    // skipping past it means the box can never be got back to with the keyboard.
    const wrapper = await open([recent('猫')]);

    await wrapper.get('[data-testid="search-filters-toggle"]').trigger('click');
    expect(rowsShown(wrapper)).toEqual([]);
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-exact');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-contains');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-exclude');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-grammar');
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBe('search-filter-len');
    await arrow(wrapper, 'ArrowDown');

    expect(activeRow(wrapper)).toBeNull();
  });

  test('up from typing lands on the last row', async () => {
    const wrapper = await open([recent('猫'), recent('犬')]);

    await arrow(wrapper, 'ArrowUp');

    expect(activeRow(wrapper)).toBe('search-recent-1');
  });

  test('typing clears the highlight', async () => {
    const wrapper = await open([recent('猫'), recent('犬')]);
    await arrow(wrapper, 'ArrowDown');
    expect(activeRow(wrapper)).toBeTruthy();

    await input(wrapper).setValue('ね');
    await nextTick();

    expect(activeRow(wrapper)).toBeNull();
  });

  test('Escape shuts the menu', async () => {
    const wrapper = await open([recent('猫')]);

    await input(wrapper).trigger('keydown', { key: 'Escape' });

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('Tab shuts it too', async () => {
    const wrapper = await open([recent('猫')]);

    await input(wrapper).trigger('keydown', { key: 'Tab' });

    expect(wrapper.find('[data-testid="command-menu"]').exists()).toBe(false);
  });

  test('a key the IME is still holding is not navigation', async () => {
    // 229 is the legacy spelling of "this went to the IME, not to you", and
    // arrowing through conversion candidates must not move this list.
    const wrapper = await open([recent('猫'), recent('犬')]);

    await input(wrapper).trigger('keydown', { key: 'ArrowDown', keyCode: 229 });

    expect(activeRow(wrapper)).toBeNull();
  });
});

describe('ruling a grammar point out', () => {
  beforeEach(() => {
    route.params = { query: '' };
  });

  test('-grammar: lists the points to rule out and makes a struck chip, searched as ?grammarExclude=', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('-grammar:');
    await flush();

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-negated')).toBe('true');
    await wrapper.get('[data-grammar="kara-because"]').trigger('click');
    await flush();

    expect(lastTarget()).toEqual({ path: '/search', query: { grammarExclude: 'kara-because' } });
    expect(wrapper.get('[data-testid="search-chip-not-grammar"]').attributes('data-value')).toBe('kara-because');
  });

  test('a ruled-out point in the URL reads back as its chip', () => {
    route.query = { grammarExclude: 'te-mo-ii' };
    const wrapper = render();

    expect(wrapper.get('[data-testid="search-chip-not-grammar"]').text()).toContain('〜てもいい');
  });
});

describe('editing a chip', () => {
  test('clicking a chip puts it back into the box as text, after what is typed, without searching', async () => {
    route.params = { query: encodeURIComponent('食べる -車') };
    const wrapper = render();

    await wrapper.get('[data-testid="search-chip-exclude"] [data-testid="search-chip-edit"]').trigger('click');
    await flush();

    expect(wrapper.find('[data-testid="search-chip-exclude"]').exists()).toBe(false);
    expect(value(wrapper)).toBe('食べる exclude:車');
    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-mode')).toBe('value');
    expect(navigateTo).not.toHaveBeenCalled();
  });
});

describe('telling a screen reader', () => {
  const announced = (w: ReturnType<typeof render>) => w.get('[data-testid="search-chip-announcement"]').text();

  test('says when a chip is added, edited and removed', async () => {
    route.params = { query: '' };
    const wrapper = render();
    expect(wrapper.get('[data-testid="search-chip-announcement"]').attributes('aria-live')).toBe('polite');

    await input(wrapper).setValue('contains:糊');
    await input(wrapper).trigger('keydown', { key: 'Tab' });
    await flush();
    expect(announced(wrapper)).toBe('searchFilters.announceAdded');

    await wrapper.get('[data-testid="search-chip-contains"] [data-testid="search-chip-edit"]').trigger('click');
    await flush();
    expect(announced(wrapper)).toBe('searchFilters.announceEditing');
  });

  test('says when one is removed', async () => {
    route.params = { query: encodeURIComponent('食べる -車') };
    const wrapper = render();

    await wrapper.get('[data-testid="search-chip-exclude"] [data-testid="search-chip-remove"]').trigger('click');
    await flush();

    expect(announced(wrapper)).toBe('searchFilters.announceRemoved');
  });
});

describe('recent searches keep their chips', () => {
  test('each row shows its filters as chips', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('食べる grammar:te-mo-ii -grammar:kara-because')]);
    await input(wrapper).trigger('focus');

    expect(JSON.parse(wrapper.get('[data-testid="stub-recent-rows"]').text())).toEqual([
      {
        plain: '食べる',
        chips: [
          { kind: 'grammar', negated: false, label: '〜てもいい' },
          { kind: 'grammar', negated: true, label: 'から' },
        ],
      },
    ]);
  });

  test('running one brings its chips back and searches with them', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('食べる exact:"て いる" grammar:te-mo-ii')]);
    await input(wrapper).trigger('focus');

    await wrapper.get('[data-recent="0"]').trigger('click');
    await flush();

    expect(lastTarget()).toEqual({
      path: `/search/${encodeURIComponent('食べる "て いる"')}`,
      query: { grammar: 'te-mo-ii' },
    });
    expect(wrapper.get('[data-testid="search-chip-exact"]').attributes('data-value')).toBe('て いる');
  });
});

describe('on a phone', () => {
  test('tapping the chip-to-be adds it, as Tab would', async () => {
    route.params = { query: '' };
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('exclude:車');

    await wrapper.get('[data-testid="stub-apply"]').trigger('click');
    await flush();

    expect(value(wrapper)).toBe('');
    expect(wrapper.get('[data-testid="search-chip-exclude"]').attributes('data-value')).toBe('車');
    expect(navigateTo).not.toHaveBeenCalled();
  });
});

describe('the placeholder', () => {
  test('is the plain one on an empty bar', () => {
    route.params = { query: '' };
    expect(input(render()).attributes('placeholder')).toBe('searchSuggestions.placeholder');
  });
});

describe('reporting how filters were made', () => {
  const reported = () => (states.get('search-filter-usage')?.value ?? null) as Record<string, unknown> | null;

  test('a key picked from the menu and one typed are told apart', async () => {
    route.params = { query: '食べる' };
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await wrapper.get('[data-testid="search-filters-toggle"]').trigger('click');
    await wrapper.get('[data-filter="exact"]').trigger('click');
    await flush();
    await input(wrapper).setValue(`${value(wrapper)} grammar:te-mo-ii`);

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(reported()).toEqual({ keys: ['exact', 'grammar'], sources: { exact: 'menu', grammar: 'typed' } });
  });

  test('re-running a recent search reports nothing: no filter was made', async () => {
    route.params = { query: '' };
    const wrapper = render([recent('食べる grammar:te-mo-ii')]);
    await input(wrapper).trigger('focus');

    await wrapper.get('[data-recent="0"]').trigger('click');
    await flush();

    expect(reported()).toBeNull();
  });
});

describe('sentence length', () => {
  beforeEach(() => {
    route.params = { query: '' };
  });

  test('len: becomes a chip read as a range and searches with ?len=', async () => {
    route.params = { query: '食べる' };
    const wrapper = render();
    await input(wrapper).setValue('食べる len:<15');

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(lastTarget()).toEqual({ path: `/search/${encodeURIComponent('食べる')}`, query: { len: '-14' } });
    expect(wrapper.get('[data-testid="search-chip-len"]').text()).toContain('len: ≤ 14');
  });

  test('a length in the URL reads back as its chip', () => {
    route.query = { len: '5-20' };
    const wrapper = render();

    expect(wrapper.get('[data-testid="search-chip-len"]').text()).toContain('len: 5–20');
  });

  test('a length that does not read as one stays text for the reader to fix', async () => {
    const wrapper = render();
    await input(wrapper).setValue('len:abc');

    await input(wrapper).trigger('keydown', { key: ' ' });

    expect(value(wrapper)).toBe('len:abc');
    expect(wrapper.find('[data-testid="search-chip-len"]').exists()).toBe(false);
  });
});

describe('picking a length by name', () => {
  beforeEach(() => {
    route.params = { query: '' };
  });

  const lengths = (w: ReturnType<typeof render>) =>
    w.findAll('[data-length]').map((n) => [n.attributes('data-length'), n.attributes('data-custom') ?? null]);

  test('choosing len from the menu offers the named lengths', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');

    await wrapper.get('[data-testid="search-filters-toggle"]').trigger('click');
    await wrapper.get('[data-filter="len"]').trigger('click');
    await flush();

    expect(value(wrapper)).toBe('len:');
    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-mode')).toBe('length');
    expect(lengths(wrapper)).toEqual([
      ['-10', null],
      ['-20', null],
      ['21-40', null],
      ['41-', null],
    ]);
  });

  test('picking one adds its chip by name and searches with it', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('len:');

    await wrapper.get('[data-length="-20"]').trigger('click');
    await flush();

    expect(lastTarget()).toEqual({ path: '/search', query: { len: '-20' } });
    expect(wrapper.get('[data-testid="search-chip-len"]').text()).toContain('searchFilters.lenShort (≤ 20)');
  });

  test('a range typed by hand is offered first, to use as it is', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('len:<15');

    expect(lengths(wrapper)[0]).toEqual(['-14', 'true']);
  });

  test('Enter on a length that does not read as one does not search: it highlights the first name', async () => {
    const wrapper = render();
    await input(wrapper).trigger('focus');
    await input(wrapper).setValue('len:abc');

    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();

    expect(navigateTo).not.toHaveBeenCalled();
    expect(activeRow(wrapper)).toBe('search-len--10');
    // A second Enter picks it.
    await input(wrapper).trigger('keydown', { key: 'Enter' });
    await flush();
    expect(lastTarget()).toEqual({ path: '/search', query: { len: '-10' } });
  });
});

describe('combining grammar points: a patron feature, with one free try a day', () => {
  const inGrammarList = async (w: ReturnType<typeof render>) => {
    await input(w).trigger('focus');
    await input(w).setValue('grammar:');
    await flush();
  };

  beforeEach(() => {
    route.params = { query: '' };
    route.query = { grammar: 'te-mo-ii' };
  });

  test('grammar search prompts signed-out readers to sign in for their 5 free daily searches', async () => {
    user.isLoggedIn = false;
    route.query = {};
    const wrapper = render();
    await inGrammarList(wrapper);

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-gate')).toBe('locked-sign-in');
    expect(wrapper.get('[data-grammar="te-mo-ii"]').attributes('data-locked')).toBe('true');
  });

  test('a second point is locked for a reader who is not signed in, and the lock offers sign-in', async () => {
    user.isLoggedIn = false;
    const wrapper = render();
    await inGrammarList(wrapper);

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-gate')).toBe('locked-sign-in');
    expect(wrapper.get('[data-grammar="kara-because"]').attributes('data-locked')).toBe('true');

    await wrapper.get('[data-grammar="kara-because"]').trigger('click');
    await flush();
    expect(wrapper.findAll('[data-testid="search-chip-grammar"]')).toHaveLength(1);

    await wrapper.get('[data-testid="stub-sign-in"]').trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('grammar_combo');
  });

  test('a signed-in reader is offered today\u2019s free combination, and it searches whole', async () => {
    const wrapper = render();
    await inGrammarList(wrapper);

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-gate')).toBe('trial-available');
    await wrapper.get('[data-grammar="kara-because"]').trigger('click');
    await flush();

    await wrapper.get('[data-testid="search-grammar-apply"]').trigger('click');
    await flush();
    expect(lastTarget()?.query).toEqual({ grammar: 'te-mo-ii,kara-because' });
  });

  test('once today\u2019s free allowance is spent, a new combination is locked', async () => {
    useGrammarAccess().record('limited-patreon', 'node,te-mo-ii|');
    const wrapper = render();
    await inGrammarList(wrapper);

    expect(wrapper.get('[data-testid="command-menu"]').attributes('data-gate')).toBe('locked-patreon');
    expect(wrapper.get('[data-grammar="kara-because"]').attributes('data-locked')).toBe('true');
  });

  test('the chips the last search did not apply show locked', () => {
    route.query = { grammar: 'te-mo-ii,kara-because' };
    useGrammarAccess().record('limited-patreon', 'kara-because,te-mo-ii|');
    const wrapper = render();

    expect(wrapper.findAll('[data-testid="search-chip-grammar"]').map((c) => c.attributes('data-locked'))).toEqual([
      'true',
      'true',
    ]);
  });

  test('a single grammar chip also shows locked when the backend limited it', () => {
    route.query = { grammar: 'te-mo-ii', grammarWord: 'te-mo-ii:食べる' };
    useGrammarAccess().record('limited-sign-in', 'te-mo-ii|');
    const wrapper = render();

    expect(wrapper.get('[data-testid="search-chip-grammar"]').attributes('data-locked')).toBe('true');
    expect(wrapper.find('[data-testid="search-filter-count"]').exists()).toBe(false);
  });
});

test('applies and restores a word inside the grammar chip while keeping the general query separate', async () => {
  route.params = { query: '猫' };
  route.query = { grammar: 'te-mo-ii', grammarWord: 'te-mo-ii:食べる' };
  const wrapper = render();
  await flush();
  expect(wrapper.get('[data-testid="search-chip-grammar"]').text()).toContain('食べる +');
  await wrapper.get('[data-testid="search-chip-grammar"] [data-testid="search-chip-edit"]').trigger('click');
  await flush();
  await wrapper.get('[data-word-slug="te-mo-ii"]').setValue('歩く');
  await wrapper.get('[data-testid="search-grammar-apply"]').trigger('click');
  await flush();
  expect(lastTarget()).toEqual({
    path: '/search/%E7%8C%AB',
    query: { grammar: 'te-mo-ii', grammarWord: ['te-mo-ii:歩く'] },
  });
});
