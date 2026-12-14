// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';

const route = { query: {} as Record<string, string>, hash: '' };
const replace = vi.fn();
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => ({ replace }));
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (k: string) => k }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useLocalePath', () => (p: string) => p);
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());

const overview = ref<any>(null);
const wordSets = ref<any[]>([]);
const unmatched = ref<any[]>([]);
const loading = ref(false);
const working = ref(false);
const ankiProgress = ref<any>(null);
const hasProfile = ref(false);

const loadOverview = vi.fn();
const loadWordSets = vi.fn();
const loadUnmatched = vi.fn();
const setBootstrapRank = vi.fn();
const subscribeWordSet = vi.fn();
const markWord = vi.fn();
const markWordsBulk = vi.fn();
const importJitenFile = vi.fn();
const importTextList = vi.fn();
const importJpdb = vi.fn();
const importWaniKani = vi.fn();
const importFromAnkiConnect = vi.fn();
const saveAlias = vi.fn();
const dismissNonWordUnmatched = vi.fn();
const clearSource = vi.fn();
const resetAll = vi.fn();

vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview,
    wordSets,
    unmatched,
    loading,
    working,
    ankiProgress,
    hasProfile,
    loadOverview,
    loadWordSets,
    loadUnmatched,
    setBootstrapRank,
    subscribeWordSet,
    markWord,
    markWordsBulk,
    importJitenFile,
    importTextList,
    importJpdb,
    importWaniKani,
    importFromAnkiConnect,
    saveAlias,
    dismissNonWordUnmatched,
    clearSource,
    resetAll,
  }),
}));

import VocabularyPage from './vocabulary.vue';

function makeOverview(over: Record<string, unknown> = {}) {
  return {
    enabled: true,
    revision: 2,
    frequencyBootstrapRank: 800,
    counts: { known: 450, learning: 30, ignored: 10, leeches: 4, manualMarks: 5, activeWordSets: 1 },
    sources: [
      { source: 'anki', count: 400, updatedAt: '2026-12-05T00:00:00Z' },
      { source: 'manual', count: 5, updatedAt: '2026-12-05T00:00:00Z' },
    ],
    ankiConfig: {
      decks_query: 'deck:Mining',
      note_type: 'Kaishi',
      word_field: 'Word',
      reading_field: 'Reading',
      mature_interval_days: 21,
      include_suspended: false,
      last_refresh_at: new Date().toISOString(),
      last_full_read_at: new Date().toISOString(),
    },
    unmatchedByReason: { no_match: 2 },
    access: { unlimited: true },
    ...over,
  };
}

function mountPage() {
  return mount(VocabularyPage, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        CommonConfirmModal: true,
        SearchDropdownContainer: { template: '<div><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { template: '<button type="button"><slot /></button>' },
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  loading.value = false;
  working.value = false;
  ankiProgress.value = null;
  hasProfile.value = true;
  overview.value = makeOverview();
  wordSets.value = [
    { id: 1, slug: 'jlpt-n5', name: 'JLPT N5', description: 'Basic', wordCount: 800, subscriptionState: 'known' },
    { id: 2, slug: 'jlpt-n4', name: 'JLPT N4', description: 'Elem', wordCount: 700, subscriptionState: null },
  ];
  unmatched.value = [
    {
      id: 10,
      source: 'anki',
      noteId: 1,
      raw: 'ねこ',
      reason: 'no_match',
      candidates: [1001],
      candidateDetails: [{ wordId: 1001, headword: '猫', reading: 'ねこ', gloss: 'cat', rank: 500 }],
      createdAt: '2026-12-05T00:00:00Z',
    },
  ];
  loadOverview.mockResolvedValue(overview.value);
  loadWordSets.mockResolvedValue(wordSets.value);
  loadUnmatched.mockResolvedValue(unmatched.value);
  fetchMock.mockResolvedValue({
    words: [
      {
        wordId: 1001,
        headword: '猫',
        reading: 'ねこ',
        gloss: 'cat',
        rank: 500,
        jlpt: 'N5',
        state: 'known',
        source: 'anki',
        sourceLabel: null,
        lapses: 0,
      },
      {
        wordId: 1002,
        headword: '犬',
        reading: 'いぬ',
        gloss: 'dog',
        rank: 600,
        jlpt: 'N5',
        state: 'learning',
        source: 'manual',
        sourceLabel: null,
        lapses: 6,
        isLeech: true,
        cardCount: 2,
        suspendedCount: 1,
      },
    ],
    total: 2,
  });
});

describe('studio/vocabulary.vue', () => {
  test('opens related forms from the vocabulary tabs', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper
      .get('nav')
      .findAll('button')
      .find((b) => b.text().includes('mining.menu.preferences'))!
      .trigger('click');
    expect(wrapper.find('[data-testid="derivation-groups"]').exists()).toBe(true);
    expect(replace).toHaveBeenCalledWith({ query: { tab: 'preferences' }, hash: '' });
    wrapper.unmount();
  });

  test('opens preferences from a bookmark before importing words', async () => {
    route.query = { tab: 'preferences' };
    hasProfile.value = false;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-testid="derivation-groups"]').exists()).toBe(true);
    await wrapper.get('nav').findAll('button')[1]!.trigger('click');
    await wrapper.get('nav button').trigger('click');
    expect(wrapper.text()).toContain('vocabulary.onboarding.subtitle');
    wrapper.unmount();
  });

  test('renders onboarding when user has no profile and applies a preset', async () => {
    hasProfile.value = false;
    overview.value = makeOverview({
      frequencyBootstrapRank: null,
      counts: { known: 0, learning: 0, ignored: 0, manualMarks: 0, activeWordSets: 0 },
      sources: [],
    });

    const wrapper = mountPage();
    await flushPromises();

    expect(loadOverview).toHaveBeenCalled();
    expect(wrapper.text()).toContain('accountSettings.tabs.vocabulary');

    const presetBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.presets.n5Title'));
    if (presetBtn) {
      await presetBtn.trigger('click');
      await flushPromises();
      expect(setBootstrapRank).toHaveBeenCalledWith(800);
    }
  });

  test('renders My Words, Word Sets, and Sources tabs with loaded data', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.text()).toContain('猫');
    expect(wrapper.text()).toContain('犬');
    expect(wrapper.text()).toContain('vocabulary.wordsTable.partialSuspended');

    // Switch to Word Sets tab
    const setsTab = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.tabs.wordSets'));
    expect(setsTab).toBeTruthy();
    await setsTab!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('JLPT N5');
    expect(wrapper.text()).toContain('JLPT N4');

    // Switch to Sources tab
    const sourcesTab = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.tabs.sources'));
    expect(sourcesTab).toBeTruthy();
    await sourcesTab!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Anki');

    // Open each import tile drawer to exercise source forms
    for (const label of [
      'Anki',
      'JPDB',
      'WaniKani',
      'Jiten',
      'vocabulary.sources.frequency',
      'vocabulary.sources.text',
    ]) {
      const tile = wrapper.findAll('button').find((b) => b.text().includes(label));
      if (tile) {
        await tile.trigger('click');
        await flushPromises();
      }
    }
  });

  test('opens export, add-words, and review-queue flows and switches word filters', async () => {
    const wrapper = mountPage();
    await flushPromises();

    // Filter tabs: known, learning, ignored, leeches, needsReview
    for (const key of [
      'vocabulary.counts.known',
      'vocabulary.counts.learning',
      'vocabulary.counts.ignored',
      'vocabulary.wordsTable.leeches',
      'vocabulary.wordsTable.needsReview',
    ]) {
      const btn = wrapper.findAll('button').find((b) => b.text().includes(key));
      if (btn) {
        await btn.trigger('click');
        await flushPromises();
      }
    }

    // Open Export modal
    const exportBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.header.export'));
    expect(exportBtn).toBeTruthy();
    await exportBtn!.trigger('click');
    await flushPromises();

    // Open Add Words modal
    const addBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.header.addWords'));
    expect(addBtn).toBeTruthy();
    await addBtn!.trigger('click');
    await flushPromises();
  });
});

test('opens the Studio vocabulary search and state in the first request', async () => {
  route.query = { q: '鼓動', state: 'learning' };
  const page = mountPage();
  await flushPromises();
  const params = new URL(fetchMock.mock.calls[0]![0], 'https://example.org').searchParams;
  expect(params.get('q')).toBe('鼓動');
  expect(params.get('state')).toBe('learning');
  page.unmount();
});

test('opens the add words dialog from Studio and consumes the action', async () => {
  route.query = { add: '1' };
  const page = mountPage();
  await flushPromises();
  expect(page.text()).toContain('vocabulary.addModal.title');
  expect(replace).toHaveBeenCalledWith({ query: { add: undefined }, hash: '' });
  page.unmount();
});
