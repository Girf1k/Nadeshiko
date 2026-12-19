// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import type { HealthSession } from '~/utils/liveLeeches';
import { clearMemoryLeechUndos, saveLeechUndo, listLeechUndos } from '~/utils/leechUndoStore';

enableAutoUnmount(afterEach);

const quotaMock = vi.hoisted(() => vi.fn());
vi.mock('~/utils/cardRescueQuota', () => ({ requestRescueQuota: quotaMock }));
const fetchWordMock = vi.hoisted(() => vi.fn());
vi.mock('~/utils/wordLookup', () => ({ fetchWord: fetchWordMock }));
const freeQuota = { allowed: true, unlimited: false, remaining: 1, limit: 10, resetAtUtc: '2026-12-14T00:00:00.000Z' };

const findNotes = vi.fn();
const isUrgency = (params: object) => /rated:30:1|prop:due<=7/.test((params as { query?: string }).query ?? '');
const batchResponse = vi.fn();
const fetchMock = vi.fn();
const previewMock = vi.fn();
const hidePlayerMock = vi.fn();
const markWordMock = vi.fn();
const loadOverviewMock = vi.fn();
const ankiConnectMock = vi.fn();
const ankiGetSnapshotMock = vi.fn();
const ankiRestoreOriginalMock = vi.fn();
const ankiUpdateLeechNoteMock = vi.fn();
const ankiRevertLeechNoteMock = vi.fn();
const ankiGuiBrowseMock = vi.fn();

const activeProfile = ref({
  id: 'p1',
  name: 'Default',
  deck: 'Mining',
  model: 'Lapis',
  key: 'Expression',
  serverAddress: 'http://127.0.0.1:8765',
  fields: [
    { key: 'Expression', value: '{word}' },
    { key: 'Sentence', value: '{sentence-jp}' },
    { key: 'SentenceAudio', value: '{sentence-audio}' },
    { key: 'Picture', value: '{image}' },
  ],
});

const isTokenTooltipOpen = ref(false);
const openDropdownId = ref<string | null>(null);
vi.stubGlobal('useRoute', () => ({ fullPath: '/tools/card-health', params: {}, query: {} }));
const openModals = ref<string[]>([]);
vi.stubGlobal('useModalState', () => ({ openModals, isAnyModalOpen: ref(true) }));
vi.stubGlobal('useRouter', () => ({ push: vi.fn() }));
import SearchSegmentActionsContainer from '~/components/search/segment/SegmentActionsContainer.vue';
import SearchDropdownContainer from '~/components/search/dropdown/DropdownContainer.vue';
import SearchDropdownMainButton from '~/components/search/dropdown/DropdownMainButton.vue';
import UiSelectMenu from '~/components/ui/SelectMenu.vue';
import UiButtonPrimaryAction from '~/components/ui/ButtonPrimaryAction.vue';
vi.stubGlobal('useLoginModal', () => ({ openLoginModal: vi.fn() }));
vi.stubGlobal('useSignupNudge', () => ({}));
vi.stubGlobal('useNadeshikoSdk', () => ({}));
vi.stubGlobal('useCollectionOptions', () => ({ collections: ref([]), restoreLastCollection: vi.fn() }));
vi.stubGlobal('useAddQuickAction', () => ({
  quickAction: ref('menu'),
  restoreQuickAction: vi.fn(),
  setQuickAction: vi.fn(),
}));
vi.stubGlobal('useMotionPreference', () => ({ scrollBehavior: () => 'auto' }));
vi.stubGlobal('useHiddenMedia', () => ({ isMediaHidden: () => false }));
vi.stubGlobal('useTranslationVisibility', () => ({ modeFor: () => 'visible' }));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: ref(['EN', 'ES']) }));
vi.stubGlobal('useYoutubeSegmentPlayer', () => ({ activeSegmentId: ref(null) }));
vi.stubGlobal('useSegmentConcatenation', () => ({ concatenatedResult: ref(null), isConcatenated: () => false }));
vi.stubGlobal('storeToRefs', () => ({ currentResult: ref(null), isPlaying: ref(false) }));
vi.stubGlobal('useDropdownState', () => ({
  openDropdownId,
  isTokenTooltipOpen,
  openDropdown: (id: string) => {
    openDropdownId.value = id;
  },
  closeDropdown: (id: string) => {
    if (openDropdownId.value === id) openDropdownId.value = null;
  },
}));
const reader = { userId: 'reader', isLoggedIn: false };
vi.stubGlobal('userStore', () => reader);
const batchClips = vi.fn();
const samples = [{ publicId: 'seg-101', textJa: '勇気を出して' }];
vi.stubGlobal('$fetch', (url: string, options: { body?: { headwords?: string[] } }) =>
  options?.body?.headwords ? batchClips(options.body.headwords) : fetchMock(url, options),
);

async function availability(page: Parameters<typeof attentionMenu>[0], filter: string) {
  const menu = page.findAllComponents(UiSelectMenu).find((c) => c.props('testId') === 'availability-filter');
  if (!menu) throw new Error('no availability filter');
  menu.vm.$emit('update:modelValue', filter);
  await flushPromises();
}
vi.stubGlobal('useI18n', () => ({
  t: (k: string, args?: { n?: number | string; when?: string; left?: number; limit?: number }) =>
    (args?.n ?? args?.when) == null ? k : `${k} ${args?.n ?? args?.when}`,
  locale: ref('es'),
}));
vi.stubGlobal('useLocalePath', () => (p: string) => `/es${p}`);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatUsdWhole: (n: number) => `$${n}`,
  formatDate: () => 'date',
  formatRelativeTime: () => 'soon',
}));
vi.stubGlobal('useMediaName', () => ({ mediaName: (m: { nameEn?: string }) => m.nameEn ?? 'Anime' }));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.stubGlobal('useToastSuccess', toastSuccess);
vi.stubGlobal('useToastError', toastError);
vi.stubGlobal('useToastInfo', vi.fn());
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));

const knownCount = ref(0);
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview: ref({
      counts: { known: knownCount.value },
      ankiConfig: { decks_query: 'deck:Mining', word_field: 'Expression' },
    }),
    loadOverview: loadOverviewMock,
    markWord: markWordMock,
  }),
}));

vi.mock('~/stores/player', () => ({
  usePlayerStore: () => ({
    isPlaying: false,
    currentResult: null,
    get isPreview() {
      return previewMock.mock.calls.length > hidePlayerMock.mock.calls.length;
    },
    playPreview: previewMock,
    hidePlayer: hidePlayerMock,
  }),
}));

vi.mock('~/stores/anki', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/stores/anki')>();
  return {
    ...actual,
    ankiStore: () => ({
      executeAction: vi.fn(async (action: string, params: object) => {
        // Urgency searches only reorder the loaded queue.
        if (action === 'findNotes' && isUrgency(params)) return { result: [] };
        const batch = batchResponse(action, params);
        if (batch) return batch;
        if (action === 'findNotes') return { result: await findNotes() };
        if (action === 'notesInfo')
          return {
            result: [
              {
                noteId: 999888,
                cards: [111],
                tags: ['leech'],
                modelName: 'Lapis',
                fields: { Expression: { value: '勇気' }, Sentence: { value: 'private sentence' } },
              },
            ],
          };
        if (action === 'cardsInfo')
          return { result: [{ note: 999888, cardId: 111, deckName: 'Mining', queue: -1, lapses: 12 }] };
        return { result: { 111: [{ type: 1, ease: 1, id: Date.now() }] } };
      }),
      profiles: [activeProfile.value],
      get activeProfile() {
        return activeProfile.value;
      },
      requestPermission: ankiConnectMock,
      getNoteSnapshot: ankiGetSnapshotMock,
      findNoteForLeech: vi.fn(),
      restoreOriginalNote: ankiRestoreOriginalMock,
      updateLeechNote: ankiUpdateLeechNoteMock,
      revertLeechNote: ankiRevertLeechNoteMock,
      guiBrowse: ankiGuiBrowseMock,
      retrieveMediaDataUrl: vi.fn().mockResolvedValue('data:image/webp;base64,AAAA'),
    }),
  };
});

import LeechesPage from './card-health.vue';

function makeLeechResponse(overrides: Record<string, unknown> = {}) {
  return {
    total: 1,
    hasAnkiSource: true,
    hasWatchedMedia: true,
    spoilerGuardEnabled: true,
    busy: false,
    items: [
      {
        wordId: 500,
        headword: '勇気',
        reading: 'ゆうき',
        gloss: 'courage',
        rank: 1200,
        jlpt: 'N3',
        state: 'learning',
        lapses: 7,
        isLeech: true,
        cardCount: 1,
        suspendedCount: 1,
        ankiNoteId: 999888,
        clips: [
          {
            watchedMatch: true,
            matchTier: 'i1',
            result: {
              segment: {
                publicId: 'seg-101',
                episode: 2,
                position: 10,
                startTimeMs: 1000,
                endTimeMs: 3000,
                textJa: { content: '勇気を出して', tokens: [] },
                textEn: { content: 'Be brave' },
                textEs: { content: 'Ten valor' },
                urls: {
                  audioUrl: 'https://cdn.nadeshiko.co/seg-101.opus',
                  imageUrl: 'https://cdn.nadeshiko.co/seg-101.webp',
                },
              },
              media: {
                publicId: 'media-42',
                nameEn: 'Bocchi the Rock',
                nameJa: 'ぼっち・ざ・ろっく',
                nameRomaji: 'Bocchi the Rock',
                category: 'ANIME',
              },
            },
          },
        ],
      },
    ],
    ...overrides,
  };
}

/** Open one of the /search-style dropdowns (by its trigger's test id) and pick the item with this text. */
// Leeches and frequent lapses are a filter menu on the Needs attention list.
function attentionMenu(page: {
  findAllComponents: (
    c: typeof UiSelectMenu,
  ) => { props: (k: string) => unknown; vm: { $emit: (e: string, v: string) => void } }[];
}) {
  const menu = page.findAllComponents(UiSelectMenu).find((c) => c.props('testId') === 'attention-filter');
  if (!menu) throw new Error('no attention filter');
  return menu;
}
async function setFilter(page: Parameters<typeof attentionMenu>[0], id: 'cards' | 'leeches' | 'risk') {
  attentionMenu(page).vm.$emit('update:modelValue', id);
  await flushPromises();
}
function filterLabel(page: Parameters<typeof attentionMenu>[0], id: string) {
  const options = attentionMenu(page).props('options') as { value: string; label: string }[];
  return options.find((option) => option.value === id)?.label ?? '';
}

async function pickFromMenu(
  page: { get: (selector: string) => { trigger: (event: string) => Promise<unknown> } },
  testId: string,
  text: string,
) {
  await page.get(`[data-testid="${testId}"]`).trigger('click');
  await flushPromises();
  const item = [...document.body.querySelectorAll<HTMLButtonElement>('[data-testid="dropdown-menu"] button')].find(
    (button) => button.textContent?.trim() === text,
  );
  if (!item) throw new Error(`no menu item ${text}`);
  item.click();
  await flushPromises();
}

/** Rescue options sit on the chosen sentence and apply to the open card only. */
async function setRescueOption(page: VueWrapper, testid: string, value: boolean) {
  const option = page.get<HTMLInputElement>(`[data-testid="${testid}"]`);
  if (option.element.checked !== value) await option.setValue(value);
  await flushPromises();
}

function mountPage(
  count = ref<number | null>(null),
  view: 'cards' | 'leeches' = 'leeches',
  cardHealthSession = shallowRef<HealthSession | null>(null),
) {
  const page = mount(LeechesPage, {
    global: {
      components: {
        SearchSegmentActionsContainer,
        SearchDropdownContainer,
        SearchDropdownMainButton,
        UiSelectMenu,
        UiButtonPrimaryAction,
      },
      provide: { cardHealthCount: count, cardHealthSession },
      mocks: { $t: (k: string) => k, formatMs: () => '0:01' },
      stubs: {
        UiBaseIcon: true,
        SearchSegmentTokenText: {
          props: ['tokens', 'highlight', 'disablePrefetch'],
          template:
            '<span class="dictionary" :highlight="highlight" :disableprefetch="disablePrefetch"><span v-for="token in tokens">{{ token.s }}</span></span>',
        },
        BaseModal: { props: ['open'], template: '<div v-if="open" data-testid="expanded-comparison"><slot /></div>' },
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        SearchModalContext: {
          props: ['sentence'],
          template: '<div v-if="sentence" data-testid="context-modal">{{ sentence.segment.publicId }}</div>',
        },
        SearchDropdownContent: { template: '<div><slot /></div>' },
        SearchDropdownItem: {
          props: ['text'],
          emits: ['click'],
          template: '<button type="button" @click="$emit(\'click\')">{{ text }}</button>',
        },
        SearchModalAnkiNotes: true,
        SearchModalSegmentEdit: true,
        SearchModalReport: true,
        CommonYomitanStop: true,
      },
    },
  });
  // Tests of the queue's actions explicitly visit the Leeches tab.
  if (view === 'leeches') attentionMenu(page).vm.$emit('update:modelValue', 'leeches');
  return page;
}

beforeEach(() => {
  batchClips.mockReset().mockImplementation(async (words: string[]) => ({
    results: words.map((word) => ({ word, samples, busy: false })),
  }));
  openDropdownId.value = null;
  isTokenTooltipOpen.value = false;
  openModals.value = [];
  vi.clearAllMocks();
  quotaMock.mockReset().mockResolvedValue({ ...freeQuota, unlimited: true, remaining: null });
  sessionStorage.clear();
  localStorage.removeItem('nd:health:rescues:' + JSON.stringify(['reader', 'p1', activeProfile.value.serverAddress]));
  findNotes.mockReset();
  batchResponse.mockReset();
  clearMemoryLeechUndos();
  knownCount.value = 0;
  loadOverviewMock.mockResolvedValue(null);
  ankiConnectMock.mockResolvedValue('granted');
  fetchWordMock.mockResolvedValue({ candidates: [] });
  ankiGetSnapshotMock.mockResolvedValue({
    noteId: 999888,
    modelName: 'Lapis',
    fields: {
      Expression: '勇気',
      Sentence: '古い例文',
      SentenceAudio: '[sound:old.mp3]',
      Picture: '<img src="old.webp">',
    },
    tags: ['leech'],
    cards: [111],
    suspendedCardIds: [111],
  });
  ankiUpdateLeechNoteMock.mockResolvedValue({
    noteId: 999888,
    wordId: 500,
    headword: '勇気',
    previousFields: { Sentence: '古い例文', SentenceAudio: '[sound:old.mp3]', Picture: '<img src="old.webp">' },
    removedLeechTag: true,
    unsuspendedCardIds: [111],
    segmentPublicId: 'seg-101',
    updatedAt: Date.now(),
  });
  ankiRevertLeechNoteMock.mockResolvedValue(true);
});

describe('/tools/card-health', () => {
  test('keeps the first-load placeholder when the import fails before local permission arrives', async () => {
    vi.useFakeTimers();
    try {
      let grant!: (value: string) => void;
      ankiConnectMock.mockReturnValueOnce(
        new Promise<string>((resolve) => {
          grant = resolve;
        }),
      );
      fetchMock.mockRejectedValueOnce(new Error('import unavailable'));
      findNotes.mockReturnValue([]);
      const page = mountPage(ref(null), 'cards');
      await vi.advanceTimersByTimeAsync(1600);
      expect(page.find('[data-testid=health-first-read]').exists()).toBe(true);
      expect(page.text()).not.toContain('mining.leeches.loadError');
      expect(page.text()).not.toContain('mining.leeches.ankiOffline');
      expect(page.find('[data-testid=leeches-no-anki]').exists()).toBe(false);
      grant('granted');
      await vi.advanceTimersByTimeAsync(10);
      expect(page.find('[data-testid=health-first-read]').exists()).toBe(false);
      expect(page.find('[data-testid=health-empty]').exists()).toBe(true);
      expect(page.text()).not.toContain('cardHealth.failed');
      page.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not request imported data while a granted local search is still running', async () => {
    vi.useFakeTimers();
    try {
      let resolveSearch!: (ids: number[]) => void;
      findNotes
        .mockReturnValueOnce(
          new Promise<number[]>((resolve) => {
            resolveSearch = resolve;
          }),
        )
        .mockReturnValue([]);
      const page = mountPage(ref(null), 'cards');
      await vi.advanceTimersByTimeAsync(2300);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(page.get('[data-testid=health-first-read]').attributes('aria-busy')).toBe('true');
      resolveSearch([]);
      await vi.advanceTimersByTimeAsync(10);
      expect(page.find('[data-testid=health-empty]').exists()).toBe(true);
      page.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('guides a disconnected first visit through retry and missing mapping without duplicate warnings', async () => {
    const model = activeProfile.value.model;
    activeProfile.value.model = '';
    try {
      ankiConnectMock.mockResolvedValueOnce(null).mockResolvedValue('granted');
      fetchMock.mockResolvedValue(makeLeechResponse({ total: 0, hasAnkiSource: false, items: [] }));
      findNotes.mockReturnValue([]);
      const page = mountPage(ref(null), 'cards');
      await flushPromises();
      const setup = page.get('[data-testid=leeches-no-anki]');
      expect(setup.get('a').attributes('href')).toBe('/es/tools/anki');
      expect(page.find('[data-testid=health-mapping]').exists()).toBe(false);
      expect(page.find('[role=alert]').exists()).toBe(false);
      // Nothing to filter beside the setup steps.
      expect(page.find('[data-testid=attention-filter]').exists()).toBe(false);
      await setup.get('button').trigger('click');
      await flushPromises();
      expect(page.find('[data-testid=leeches-no-anki]').exists()).toBe(false);
      expect(page.get('[data-testid=health-mapping]').text()).toContain('cardHealth.needMapping');
      expect(ankiConnectMock).toHaveBeenCalledTimes(2);
      page.unmount();
    } finally {
      activeProfile.value.model = model;
    }
  });

  test('a failed local queue hands off to the imported page without a second scan error', async () => {
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: [1] };
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo')
        return { result: params.notes.map((noteId: number) => ({ noteId, cards: [1], fields: {} })) };
      if (action === 'cardsInfo') return { result: null, error: 'offline' };
    });
    fetchMock.mockResolvedValue(makeLeechResponse());
    const page = mountPage(ref(null), 'cards');
    await flushPromises();
    expect(page.find('[data-testid=leech-row-500]').exists()).toBe(true);
    expect(page.text()).not.toContain('cardHealth.failed');
    expect(page.find('[data-testid=health-first-read]').exists()).toBe(false);
    page.unmount();
  });

  test('does not report a partial queue count as the collection total', async () => {
    findNotes.mockReturnValue(Array.from({ length: 21 }, (_, i) => i + 1));
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'notesInfo') {
        const result = params.notes.map((noteId: number) => ({
          noteId,
          cards: [noteId],
          tags: noteId === 21 ? ['leech'] : [],
          fields: { Expression: { value: '勇気' } },
        }));
        return params.notes.length === 1 ? wait.then(() => ({ result })) : { result };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((note: number) => ({
            note,
            cardId: note,
            lapses: 10,
            deckName: 'Mining',
          })),
        };
    });
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const count = ref<number | null>(null);
    const page = mountPage(count);
    await flushPromises();
    expect(count.value).toBeNull();
    expect(page.find('[data-testid="leeches-empty"]').exists()).toBe(false);
    expect(page.text()).toContain('20 / 21');
    finish();
    await flushPromises();
    expect(count.value).toBeNull();
    expect(filterLabel(page, 'risk')).toContain('20');
    expect(page.find('[data-testid="leech-row--21"]').exists()).toBe(true);
  });

  test('opens Needs attention, shares the complete count before the last batch and reads each note once', async () => {
    const queueIds = Array.from({ length: 25 }, (_, i) => i + 1);
    let completeQueue!: () => void;
    let completeAll!: () => void;
    const queueGate = new Promise<void>((resolve) => {
      completeQueue = resolve;
    });
    const allGate = new Promise<void>((resolve) => {
      completeAll = resolve;
    });
    const reads: number[] = [];
    const reviewed: number[] = [];
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? queueIds : [...queueIds, 26] };
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        reads.push(...params.notes);
        const result = params.notes.map((id: number) => ({
          noteId: id,
          modelName: 'Lapis',
          cards: [id],
          tags: id <= 25 ? ['leech'] : [],
          fields: { Expression: { value: '語' + id }, Sentence: { value: '例文' + id } },
        }));
        if (params.notes[0] === 21) return queueGate.then(() => ({ result }));
        if (params.notes[0] === 26) return allGate.then(() => ({ result }));
        return { result };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: 9,
            queue: 0,
            deckName: 'Mining',
          })),
        };
      if (action === 'getReviewsOfCards') {
        reviewed.push(...params.cards);
        return {
          result: Object.fromEntries(
            params.cards.map((id: number) => [id, [{ type: 1, ease: 1, id: Date.now() - (26 - id) * 86400000 }]]),
          ),
        };
      }
    });
    fetchMock.mockResolvedValue({ words: [] });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    expect(page.get('[data-testid=tab-cards]').attributes('aria-pressed')).toBe('true');
    expect(page.get('[data-testid=tab-all]').text()).toContain('26');
    expect(page.get('[data-testid=health-progress]').text()).toBe('20 / 26');
    expect(count.value).toBeNull();
    expect(page.findAll('[role=status]')).toHaveLength(1);
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(20);
    expect(reads).toContain(26);
    expect(reviewed).toHaveLength(20);
    expect(page.get('[data-testid=leeches-list] > li[data-note] [data-testid=row-last]').text()).not.toContain('—');
    expect(page.find('[data-testid=scan]').exists()).toBe(false);
    completeQueue();
    await flushPromises();
    expect(page.findAll('[role=status]')).toHaveLength(1);
    expect(reviewed).toHaveLength(20);
    completeAll();
    await flushPromises();
    expect(page.find('[data-testid=health-progress]').exists()).toBe(false);
    expect(page.get('[data-testid=tab-all]').text()).toContain('26');
    expect(reads.sort((a, b) => a - b)).toEqual([...queueIds, 26]);
    expect(count.value).toBe(25);
    await setFilter(page, 'leeches');
    await pickFromMenu(page, 'order-filter', 'mining.leeches.recent');
    await flushPromises();
    expect(reviewed).toHaveLength(25);
    expect(page.get('[data-testid=leeches-list] > li[data-note]').attributes('data-note')).toBe('25');
  });

  test('with no leeches, shows the first page and the full total before media and remaining notes arrive', async () => {
    const ids = Array.from({ length: 45 }, (_, i) => i + 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? [] : ids };
      if (action === 'getMediaFilesNames') return gate.then(() => ({ result: [] }));
      if (action === 'notesInfo')
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id],
            fields: { Expression: { value: '語' + id } },
          })),
        };
      if (action === 'cardsInfo') return { result: [] };
    });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    await page.get('[data-testid=tab-all]').trigger('click');
    await flushPromises();
    expect(count.value).toBeNull();
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(20);
    expect(page.get('[data-note="1"]').text()).toContain('語1');
    release();
    await flushPromises();
    expect(page.get('[data-testid=tab-all]').text()).toContain('45');
    // The issue filter belongs to Needs attention, not to All cards.
    expect(() => attentionMenu(page)).toThrow();
    await page.get('[data-testid=tab-cards]').trigger('click');
    await flushPromises();
    expect(filterLabel(page, 'leeches')).toContain('0');
    expect(page.find('[data-testid=health-progress]').exists()).toBe(false);
    await setFilter(page, 'leeches');
    expect(count.value).toBe(0);
  });

  test('can search the next page of notes before the final batch arrives', async () => {
    const ids = Array.from({ length: 321 }, (_, i) => i + 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? [] : ids };
      if (action === 'getMediaFilesNames' || action === 'cardsInfo') return { result: [] };
      if (action !== 'notesInfo') return;
      const result = params.notes.map((noteId: number) => ({
        noteId,
        modelName: 'Lapis',
        cards: [noteId],
        fields: { Expression: { value: '語' + noteId } },
      }));
      return params.notes[0] === 321 ? gate.then(() => ({ result })) : { result };
    });
    const page = mountPage(ref(null), 'cards');
    await flushPromises();
    await page.get('[data-testid=tab-all]').trigger('click');
    await flushPromises();
    await page.get('input[type=search]').setValue('語319');
    expect(page.get('[data-note="319"]').text()).toContain('語319');
    expect(page.find('[data-testid=health-progress]').exists()).toBe(true);
    release();
    await flushPromises();
    expect(page.get('[data-note="319"]').text()).toContain('語319');
    expect(page.find('[data-testid=health-progress]').exists()).toBe(false);
    page.unmount();
  });

  test('reads 5555 notes once and avoids rereading unchanged fields and scheduling data on return', async () => {
    const ids = Array.from({ length: 5555 }, (_, i) => i + 1);
    const notes: number[] = [];
    const cards: number[] = [];
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') {
        if (params.query.includes('rated:2')) return { result: [] };
        return { result: params.query.includes('tag:leech') ? ids.slice(0, 2232) : ids };
      }
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        notes.push(params.notes.length);
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id],
            tags: id <= 319 ? ['leech'] : [],
            fields: { Expression: { value: '単語' + id }, Sentence: { value: '例文' + id } },
          })),
        };
      }
      if (action === 'cardsInfo') {
        cards.push(params.cards.length);
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: 8,
            queue: 0,
            deckName: 'Mining',
          })),
        };
      }
      if (action === 'getReviewsOfCards') return { result: {} };
    });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    await vi.waitFor(() => expect(page.find('[data-testid=health-progress]').exists()).toBe(false), { timeout: 5000 });
    expect(count.value).toBe(2232);
    expect(filterLabel(page, 'leeches')).toContain('319');
    expect(filterLabel(page, 'risk')).toContain('1913');
    expect(notes.reduce((a, b) => a + b, 0)).toBe(5555);
    expect(cards.reduce((a, b) => a + b, 0)).toBe(2232);
    expect(notes.length + cards.length).toBeLessThanOrEqual(34);
    notes.length = cards.length = 0;
    batchResponse.mockClear();
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    await vi.waitFor(() => expect(page.find('[data-testid=health-progress]').exists()).toBe(false), { timeout: 5000 });
    expect(batchResponse.mock.calls.filter(([action]) => action === 'findNotes')).toHaveLength(3);
    expect(notes).toEqual([]);
    expect(cards).toEqual([]);
    expect(count.value).toBe(2232);
  }, 12000);

  test('on focus only reloads changed notes, while manual refresh rechecks everything', async () => {
    const reads: number[] = [];
    let edited = false;
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') {
        if (params.query.includes('rated:2')) return { result: [2, 4] };
        return { result: params.query.includes('tag:leech') ? [1, 2] : [1, 2, 3, 4] };
      }
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        reads.push(...params.notes);
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id],
            tags: id < 3 ? ['leech'] : [],
            fields: {
              Expression: { value: '語' + id },
              Sentence: { value: edited && id === 4 ? '新しい例文' : '例文' + id },
            },
          })),
        };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: 9,
            queue: 0,
            deckName: 'Mining',
          })),
        };
    });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    await page.get('[data-testid=tab-all]').trigger('click');
    await flushPromises();
    expect(count.value).toBe(2);
    expect(reads.sort()).toEqual([1, 2, 3, 4]);
    reads.length = 0;
    edited = true;
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(reads.sort()).toEqual([2, 4]);
    expect(page.get('[data-note="4"]').text()).toContain('新しい例文');
    expect(count.value).toBe(2);
    reads.length = 0;
    await page.get('header button').trigger('click');
    await flushPromises();
    expect(reads.sort()).toEqual([1, 2, 3, 4]);
  });

  test('keeps high lapses without the leech tag in their own queue', async () => {
    const item = makeLeechResponse().items[0]!;
    fetchMock.mockResolvedValue(
      makeLeechResponse({
        total: 3,
        items: [
          { ...item, lapses: 1 },
          { ...item, wordId: 501, ankiNoteId: 501, isLeech: false, lapses: 8 },
          { ...item, wordId: 502, ankiNoteId: 502, isLeech: false, lapses: 5 },
        ],
      }),
    );
    const page = mountPage();
    await flushPromises();
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(1);
    expect(page.find('[data-testid="leech-row-500"]').exists()).toBe(true);
    await setFilter(page, 'risk');
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(1);
    expect(page.find('[data-testid="leech-row-501"]').exists()).toBe(true);
  });

  test('uses the same table and rescue session for All cards, Leeches and Frequent lapses', async () => {
    const base = makeLeechResponse().items[0]!;
    fetchMock.mockResolvedValue(
      makeLeechResponse({
        total: 2,
        items: [base, { ...base, wordId: 501, ankiNoteId: 501, headword: '猫', isLeech: false, lapses: 8 }],
      }),
    );
    const page = mountPage();
    await flushPromises();
    expect(page.findAll('nav button').map((button) => button.attributes('data-testid'))).toEqual([
      'tab-cards',
      'tab-all',
      'tab-rescued',
      'tab-issues',
    ]);
    expect((attentionMenu(page).props('options') as { value: string }[]).map((option) => option.value)).toEqual([
      'cards',
      'leeches',
      'risk',
    ]);
    batchResponse.mockImplementation((action: string) => {
      if (action === 'findNotes') return { result: [999888, 502] };
      if (action === 'notesInfo')
        return {
          result: [999888, 502].map((noteId) => ({
            noteId,
            modelName: 'Lapis',
            fields: {
              Expression: { value: '勇気' },
              Sentence: { value: '勇気を出した。' },
              SentenceAudio: { value: '[sound:test.mp3]' },
              Picture: { value: '' },
            },
          })),
        };
    });
    await page.get('[data-testid=tab-cards]').trigger('click');
    await flushPromises();
    expect(page.findAll('[data-testid=leeches-list]')).toHaveLength(1);
    // A card with only a missing image is cleanup, not something to rescue.
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(2);
    expect(page.find('[data-note="502"]').exists()).toBe(false);
    const leech = page.get('[data-note="999888"]');
    expect(leech.attributes('data-lapses')).toBe('7');
    expect(leech.get('[data-testid=row-meta]').text()).toContain('vocabulary.wordsTable.leechBadge');
    expect(leech.text()).toContain('勇気を出した。');
    expect(leech.get('[data-testid=status-details]').attributes('aria-label')).toContain('cardHealth.image');
    expect(page.get('[data-note="501"]').attributes('data-lapses')).toBe('8');
    expect(page.get('[data-note="501"] [data-testid=row-status]').text()).toContain('mining.leeches.frequentLapses');
    expect(page.get('[data-testid=tab-cards]').text()).toContain('2');
    const issues = page.get('[data-testid=tab-issues]');
    // Cleanup shows how many cards wait for it, so they are not forgotten.
    expect(issues.text()).toBe('cardHealth.cleanup 2');
    await issues.trigger('click');
    expect(page.get('[data-testid=tab-cards]').text()).toContain('2');
    expect(page.find('[data-note="501"]').exists()).toBe(false);
    expect(page.get('[data-testid=issue-image]').text()).toContain('2');
    await flushPromises();
    expect(page.get('[data-note="502"]').text()).not.toContain('vocabulary.wordsTable.leechBadge');
    expect(page.get('[data-testid=availability-filter]').attributes('data-value')).toBe('ready');
    await availability(page, 'all');
    expect(page.get('[data-note="502"]').text()).not.toContain('cardHealth.availability.ready');
    await page.get('[data-note="502"] [data-testid=row-preview]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=health-preview]').text()).not.toContain('cardHealth.availability.ready');
    await page.get('[data-testid=health-preview] header button').trigger('click');
    expect(page.find('[data-note="502"] [data-testid=rescue-again]').exists()).toBe(true);
    const query = page.get('input[type=search]');
    await query.setValue('勇気[ゆうき] を、出した');
    expect(page.find('[data-note="502"]').exists()).toBe(true);
    await query.setValue('他の文章');
    expect(page.find('[data-note="502"]').exists()).toBe(false);
    await query.setValue('');
    await availability(page, 'empty');
    expect(page.find('[data-note="502"]').exists()).toBe(false);
    expect(page.get('[data-testid=tab-cards]').text()).toContain('2');
    await page.get('[data-testid=tab-cards]').trigger('click');
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(2);
    await page.get('[data-note="999888"] [data-testid=row-preview]').trigger('click');
    await flushPromises();
    expect(page.find('[data-testid=health-preview]').exists()).toBe(true);
    await page.get('[data-testid=health-preview] header button').trigger('click');
    await page.get('[data-note="999888"] .row-primary').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=leech-inspector]').text()).toContain('勇気');
    await page.get('button[aria-label="adminLayout.close"]').trigger('click');
    await setFilter(page, 'risk');
    expect(page.findAll('[data-testid=leeches-list]')).toHaveLength(1);
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(1);
    expect(page.get('[data-testid=leeches-list] > li[data-note]').attributes('data-note')).toBe('501');
  });

  test('starts frequent lapses at half of the lowest leech threshold in Anki', async () => {
    const queries: string[] = [];
    let leechFails: number[] | null = [16, 10];
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') {
        queries.push(params.query);
        return { result: [] };
      }
      if (action === 'deckNames') return leechFails && { result: leechFails.map((_, i) => `Deck ${i}`) };
      if (action === 'multi')
        return { result: leechFails?.map((n) => ({ result: { lapse: { leechFails: n } }, error: null })) };
    });
    const page = mountPage();
    try {
      await flushPromises();
      expect(queries.at(-1)).toContain('tag:leech OR prop:lapses>=5');
      await page.get('[data-testid=tab-settings]').trigger('click');
      expect(page.get('[data-testid=minimum-lapses]').text()).toBe('5');
      expect(page.text()).toContain('mining.leeches.minimumLapsesHint');
      page.unmount();
      // Without deck options, Anki's threshold is taken as 12.
      leechFails = null;
      const next = mountPage();
      await flushPromises();
      await next.get('[data-testid=tab-settings]').trigger('click');
      expect(queries.at(-1)).toContain('prop:lapses>=6');
      expect(next.get('[data-testid=minimum-lapses]').text()).toBe('6');
      next.unmount();
    } finally {
      localStorage.clear();
    }
  });

  test('falls back while permission is pending and releases the refresh button on timeout', async () => {
    vi.useFakeTimers();
    try {
      ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
      fetchMock.mockResolvedValue(makeLeechResponse());
      const wrapper = mountPage();
      await vi.advanceTimersByTimeAsync(1600);
      expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(true);
      await vi.advanceTimersByTimeAsync(2500);
      expect(wrapper.text()).toContain('mining.leeches.ankiOffline');
      expect(wrapper.get('header button').attributes('disabled')).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a slow imported page cannot overwrite a newer live result', async () => {
    vi.useFakeTimers();
    try {
      let connect!: (permission: string) => void;
      let finishPage!: (page: ReturnType<typeof makeLeechResponse>) => void;
      ankiConnectMock.mockReturnValueOnce(
        new Promise((resolve) => {
          connect = resolve;
        }),
      );
      fetchMock.mockReturnValueOnce(
        new Promise((resolve) => {
          finishPage = resolve;
        }),
      );
      findNotes.mockReturnValue([]);
      const wrapper = mountPage();
      await vi.advanceTimersByTimeAsync(1600);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      connect('granted');
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
      finishPage(makeLeechResponse());
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('offers retry if both Anki and the server stop answering', async () => {
    vi.useFakeTimers();
    try {
      ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
      fetchMock.mockReturnValueOnce(new Promise(() => {}));
      const wrapper = mountPage();
      await vi.advanceTimersByTimeAsync(14000);
      expect(wrapper.text()).toContain('mining.leeches.loadError');
      findNotes.mockReturnValue([]);
      await wrapper.get('button.mt-4').trigger('click');
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('discovers local notes before a click without any vocabulary import and restores a read-only summary', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const wrapper = mountPage();
    await flushPromises();
    const row = wrapper.get('[data-testid="leech-row--999888"]');
    expect(row.text()).toContain('勇気');
    expect(row.get('[data-testid=row-word]').text()).not.toContain('Mining');
    expect(row.get('strong').attributes('title')).toContain('Mining');
    expect(row.text()).toContain('12');
    expect(fetchMock.mock.calls.some(([url]) => url === '/v1/user/vocabulary/leeches')).toBe(false);
    await row.trigger('click');
    await flushPromises();
    expect(ankiGetSnapshotMock).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('private sentence');
    expect(
      Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.getItem(sessionStorage.key(i)!)).join(''),
    ).not.toContain('private sentence');
    wrapper.unmount();

    ankiConnectMock.mockResolvedValue(null);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const offline = mountPage();
    await flushPromises();
    expect(offline.text()).toContain('勇気');
    expect(offline.text()).toContain('cardHealth.limitedTitle');
    expect(offline.text()).toContain('cardHealth.limitedBody');
    expect(offline.text()).toContain('cardHealth.reconnect');
    expect(offline.text()).toContain('mining.leeches.ankiOffline');
    expect(offline.text()).not.toContain('private sentence');
    expect(offline.find('button[aria-label*="mining.leeches.review"]').exists()).toBe(false);
    await offline.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    expect(offline.find('[data-testid="leech-new-card"]').exists()).toBe(false);
    const preview = offline.get('[data-testid="health-preview"]');
    expect(preview.text()).toContain('勇気');
    expect(preview.text()).toContain('mining.leeches.searchExamples');
    expect(preview.text()).not.toContain('mining.leeches.openInAnki');
  });

  test('loads the actual visible cards and dates before the rest of a cached collection', async () => {
    const ids = Array.from({ length: 55 }, (_, i) => i + 1);
    const batches: number[][] = [];
    let pause = false;
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: ids };
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        batches.push(params.notes);
        const result = params.notes.map((id: number) => ({
          noteId: id,
          modelName: 'Lapis',
          cards: [id],
          tags: ['leech'],
          fields: {
            Expression: { value: '語' + id },
            Sentence: { value: '例文' + id },
            SentenceAudio: { value: '[sound:audio.mp3]' },
            Picture: { value: '<img src="pic.webp">' },
          },
        }));
        if (pause && batches.length > 1) return gate.then(() => ({ result }));
        return { result };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: id,
            queue: 0,
            deckName: 'Mining',
          })),
        };
      if (action === 'getReviewsOfCards')
        return {
          result: Object.fromEntries(params.cards.map((id: number) => [id, [{ type: 1, ease: 1, id: Date.now() }]])),
        };
    });
    const first = mountPage(undefined, 'cards');
    await flushPromises();
    first.unmount();
    batches.length = 0;
    pause = true;
    const page = mountPage(undefined, 'cards');
    await flushPromises();
    expect(batches[0]).toEqual(ids.slice(-20).reverse());
    expect(page.find('[data-testid=health-progress]').exists()).toBe(true);
    const top = page.get('[data-note="55"]');
    expect(top.text()).toContain('例文55');
    expect(top.get('[data-testid=row-last]').text()).toContain('hoy');
    expect(top.find('img').exists()).toBe(true);
    expect(top.get('[data-testid=sound-sentenceAudio]').attributes('disabled')).toBeUndefined();
    finish();
    await flushPromises();
    expect(batches.flat().sort((a, b) => a - b)).toEqual(ids);
    expect(top.get('[data-testid=row-last]').text()).toContain('hoy');
  });

  test('restores the table, thumbnails and lapse dates in settings before Anki responds', async () => {
    const session = shallowRef<HealthSession | null>(null);
    const count = ref<number | null>(null);
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? [999888] : [999888, 2] };
      if (action === 'getMediaFilesNames') return { result: ['pic.webp', 'audio.mp3'] };
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((cardId: number) => ({
            cardId,
            note: cardId === 111 ? 999888 : 2,
            lapses: cardId === 111 ? 12 : 0,
            deckName: 'Mining',
          })),
        };
      if (action === 'notesInfo')
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id === 999888 ? 111 : 2],
            tags: id === 2 ? [] : ['leech'],
            fields: {
              Expression: { value: '語' + id },
              Sentence: { value: '例文' + id },
              SentenceAudio: { value: '[sound:audio.mp3]' },
              Picture: { value: '<img src="pic.webp">' },
            },
          })),
        };
    });
    const first = mountPage(count, 'cards', session);
    await flushPromises();
    expect(first.get('[data-note="999888"]').text()).toContain('hoy');
    expect(first.find('[data-note="999888"] img').exists()).toBe(true);
    first.unmount();
    ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
    batchResponse.mockClear();
    const page = mountPage(count, 'cards', session);
    await flushPromises();
    expect(batchResponse).not.toHaveBeenCalled();
    expect(page.get('[data-note="999888"]').text()).toContain('hoy');
    expect(page.find('[data-note="999888"] img').exists()).toBe(true);
    expect(page.get('[data-note="999888"]').text()).toContain('例文999888');
    await page.get('[data-testid=tab-all]').trigger('click');
    await flushPromises();
    expect(page.get('[data-note="2"]').text()).toContain('例文2');
    expect(page.find('[aria-busy=true]').exists()).toBe(false);
    expect(
      Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.getItem(sessionStorage.key(i)!)).join(''),
    ).not.toContain('例文');
    page.unmount();
  });

  test('cached rows check availability first and fetch ranked clips only when the drawer opens', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const first = mountPage();
    await flushPromises();
    first.unmount();
    const key = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i)!).find((k) =>
      k.startsWith('nd:leeches:1:'),
    )!;
    const index = JSON.parse(sessionStorage.getItem(key)!);
    Object.assign(index.rows[0], { headword: '鼓動', reading: '鼓動[こどう]' });
    sessionStorage.setItem(key, JSON.stringify(index));
    findNotes.mockReturnValueOnce(new Promise(() => {}));
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?')
        ? { words: [{ wordId: 10, headword: '鼓動', reading: 'こどう', gloss: 'heartbeat' }] }
        : { clips: makeLeechResponse().items[0]!.clips },
    );
    const page = mountPage();
    await flushPromises();
    const row = page.get('[data-testid="leech-row--999888"]');
    expect(row.get('[data-testid=row-word]').text()).not.toContain('heartbeat');
    expect(row.get('strong').attributes('title')).toContain('heartbeat');
    expect(row.text()).not.toContain('鼓動[こどう]');
    expect(row.attributes('aria-busy')).toBe('true');
    expect(row.find('.health-placeholder').exists()).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/clips'))).toBe(false);
    await row.trigger('click');
    await flushPromises();
    expect(batchClips).toHaveBeenCalledWith(['鼓動']);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/clips'))).toBe(true);
    expect(page.text()).not.toContain('mining.leeches.findSentence');
    expect(page.text()).not.toContain('mining.leeches.desktopOfflineHint');
    expect(page.get('[data-testid="leech-old-card"]').text()).toContain('古い例文');
    expect(page.get('[data-testid="leech-update-anki-btn"]').attributes('disabled')).toBeDefined();
    page.unmount();
  });

  test('refreshes on focus and removes notes that no longer qualify', async () => {
    findNotes.mockReturnValueOnce([999888]).mockReturnValue([]);
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('勇気');
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
  });

  test('returning from Anki keeps the parts skipped in the open note', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    await setRescueOption(wrapper, 'rescue-part-sentence', false);
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    // One queue search per visit and a cheap change query on return; the skipped sentence stays skipped.
    expect(findNotes).toHaveBeenCalledTimes(3);
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('private sentence');
  });

  test('compares both faces and recomputes the proposal without writing to Anki', async () => {
    findNotes.mockReturnValue([999888]);
    batchResponse.mockImplementation((action: string) => {
      if (action === 'multi')
        return {
          result: [
            {
              Basic: { Front: '{{Expression}}', Back: '{{Sentence}} {{Picture}}' },
              Reverse: { Front: 'Reverse {{Sentence}}', Back: '{{Expression}}' },
            },
            { css: '.card { color: teal }' },
          ],
        };
      if (action === 'notesInfo')
        return {
          result: [
            {
              noteId: 999888,
              modelName: 'Lapis',
              tags: ['leech'],
              cards: [111],
              fields: {
                Expression: { value: 'word' },
                Sentence: { value: 'private sentence' },
                SentenceAudio: { value: '' },
              },
            },
          ],
        };
    });
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    // The dialog says why the card is here: its review state and what the content checks found.
    const problems = page.get('[data-testid="card-problems"]');
    expect(problems.text()).toContain('cardHealth.why.leech 12');
    expect(problems.find('[data-problem="status"]').text()).toContain('vocabulary.wordsTable.leechBadge');
    // What the content checks found is a problem too: it sits beside the status, never in the facts below.
    expect(problems.find('[data-problem="sentenceAudio"]').text()).toContain('cardHealth.sentenceAudio');
    expect(problems.find('[data-problem="sentenceAudio"]').text()).toContain('cardHealth.why.sentenceAudio');
    expect(page.find('[data-testid="card-facts"]').exists()).toBe(false);
    expect(
      page.get('[data-testid="leech-row--999888"] [data-testid=status-details]').attributes('aria-label'),
    ).toContain('cardHealth.sentenceAudio');
    ankiGetSnapshotMock.mockResolvedValueOnce(null);
    await page.get('[data-testid="compare-rescue"]').trigger('click');
    await flushPromises();
    const comparison = () => page.get('[data-testid="rescue-comparison"]');
    const faces = () =>
      comparison()
        .findAll('iframe')
        .map((frame) => frame.attributes('srcdoc'));
    expect(faces()[0]).toContain('private sentence');
    expect(faces()[1]).toContain('勇気を出して');
    // Parts are chosen on the sentence in Examples; Preview then shows the card that keeps Anki's sentence.
    await page.get('[aria-label="cardHealth.compare"] button').trigger('click');
    await setRescueOption(page, 'rescue-part-sentence', false);
    await page.get('[data-testid="compare-rescue"]').trigger('click');
    await flushPromises();
    const preview = comparison();
    // The new face keeps the sentence Anki has now.
    expect(faces()[1]).toContain('古い例文');
    expect(faces()[1]).not.toContain('勇気を出して');
    await preview.get('button').trigger('click');
    expect(faces().every((html) => html?.includes('word') && !html.includes('private sentence'))).toBe(true);
    expect(preview.findAll('[data-testid="anki-preview-controls"]')).toHaveLength(1);
    expect(preview.findAll('select')).toHaveLength(1);
    await preview.get('select').setValue('1');
    expect(faces().every((html) => html?.includes('Reverse'))).toBe(true);
    const dark = () => faces().map((html) => html?.includes('nightMode night_mode'));
    const previous = dark()[0];
    await preview.get('button[aria-label^="navbar.buttons."]').trigger('click');
    expect(dark()).toEqual([!previous, !previous]);
    await preview.get('button[aria-label="accountSettings.anki.fullscreen"]').trigger('click');
    expect(preview.findAll('[data-testid="expanded-comparison"] iframe')).toHaveLength(2);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await preview.get('button[aria-label="adminLayout.close"]').trigger('click');
    expect(preview.find('[data-testid="expanded-comparison"]').exists()).toBe(false);
    expect(dark()).toEqual([!previous, !previous]);
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
  });

  test('shows a field comparison when Anki has no template', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    await page.get('[data-testid="compare-rescue"]').trigger('click');
    await flushPromises();
    const comparison = page.get('[data-testid="rescue-comparison"]');
    expect(comparison.text()).toContain('accountSettings.anki.previewHint');
    expect(comparison.text()).toContain('\u53e4\u3044\u4f8b\u6587');
    expect(comparison.text()).toContain('\u52c7\u6c17\u3092\u51fa\u3057\u3066');
    expect(comparison.find('iframe').exists()).toBe(false);
  });

  test('restores tab, deck and order during a slow refresh', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockResolvedValue({ words: [] });
    const first = mountPage();
    await flushPromises();
    await pickFromMenu(first, 'order-filter', 'mining.leeches.least');
    await pickFromMenu(first, 'deck-filter', 'Mining');
    first.unmount();
    ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
    const next = mountPage(ref(null), 'cards');
    await flushPromises();
    expect(attentionMenu(next).props('modelValue')).toBe('leeches');
    expect(next.get('[data-testid="order-filter"]').text()).toContain('mining.leeches.least');
    expect(next.get('[data-testid="deck-filter"]').text()).toContain('Mining');
    // The header shows only the Anki status button, never the last sync time.
    expect(next.find('[data-testid="health-updated"]').exists()).toBe(false);
    expect(next.text()).not.toContain('connections.tracker.lastSynced');
  });

  test('keeps older rescues in history without hiding repeat leeches or offering expired undo', async () => {
    const key = 'nd:health:rescues:' + JSON.stringify(['reader', 'p1', activeProfile.value.serverAddress]);
    localStorage.setItem(key, JSON.stringify({ 999888: Date.now() - 10 * 86400000 }));
    findNotes.mockReturnValue([999888]);
    fetchMock.mockResolvedValue({ words: [] });
    const page = mountPage();
    await flushPromises();
    expect(page.find('[data-testid="leech-row--999888"]').exists()).toBe(true);
    await page.get('[data-testid="tab-rescued"]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid="rescue-outcome"]').text()).toContain('cardHealth.again');
    const tiles = page.get('[data-testid=rescue-summary]');
    expect(tiles.findAll('button')).toHaveLength(1);
    expect(tiles.classes()).toContain('basis-full');
    expect(tiles.element.parentElement?.querySelector('input[type=search]')).toBeTruthy();
    const filter = tiles.get('[data-testid=filter-attention]');
    expect(filter.text()).toContain('cardHealth.attention');
    expect(filter.text()).toContain('1');
    await filter.trigger('click');
    expect(filter.attributes('aria-pressed')).toBe('true');
    await filter.trigger('click');
    expect(filter.attributes('aria-pressed')).toBe('false');
    expect(page.get('[data-testid=row-word] strong').text()).not.toContain('cardHealth.again');
    expect(page.find('[data-testid="undo-rescue"]').exists()).toBe(false);
    await page.get('[data-testid=tab-cards]').trigger('click');
    await flushPromises();
    expect(page.findAll('[data-note="999888"]')).toHaveLength(1);
  });

  test('reopens a saved note, excludes its current clip and restores the previous rescue on undo', async () => {
    const since = Date.now() - 86400000;
    const previous = {
      scope: 'nd:health:rescues:' + JSON.stringify(['reader', 'p1', activeProfile.value.serverAddress]),
      noteId: 999888,
      wordId: -999888,
      headword: '勇気',
      segmentPublicId: 'seg-old',
      updatedAt: since,
      removedLeechTag: true,
      unsuspendedCardIds: [],
      previousFields: { Sentence: '元の例文' },
    };
    await saveLeechUndo(previous);
    findNotes.mockReturnValue([]);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid=tab-rescued]').trigger('click');
    await flushPromises();
    await page.get('[data-testid=rescue-again]').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/user/vocabulary/leeches/clips',
      expect.objectContaining({ body: expect.objectContaining({ excludeSegmentIds: ['seg-old'] }) }),
    );
    expect(page.get('[data-testid=leech-update-anki-btn]').attributes('disabled')).toBeUndefined();
    await page.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).toHaveBeenCalledOnce();
    expect((await listLeechUndos())[0]?.previousRescueAt).toBe(since);
    await page.get('[data-testid=leech-undo-btn]').trigger('click');
    await flushPromises();
    expect(ankiRevertLeechNoteMock).toHaveBeenCalledOnce();
    expect(await listLeechUndos()).toEqual([previous]);
  });

  test('compares the analyzed example to each suggestion excluding the target', async () => {
    knownCount.value = 10;
    const clips = makeLeechResponse().items[0]!.clips;
    const next = structuredClone(clips[0]!);
    next.result.segment.publicId = 'new';
    Object.assign(next.result.segment, { comprehension: { unknownCount: 0, unknownWords: [] } });
    Object.assign(clips[0]!.result.segment, { comprehension: { unknownCount: 2, unknownWords: ['勇気', '出す'] } });
    findNotes.mockReturnValue([999888]);
    batchResponse.mockImplementation((action: string) => {
      if (action === 'notesInfo')
        return {
          result: [
            {
              noteId: 999888,
              cards: [111],
              tags: ['leech'],
              modelName: 'Lapis',
              fields: { Expression: { value: '勇気' }, Sentence: { value: '勇気を振り絞った。' } },
            },
          ],
        };
      return null;
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('card-health/examples')) return { results: [{ present: true, unknown: ['一', '二', '三'] }] };
      return url.includes('/search?') ? { words: [] } : { clips: [...clips, next] };
    });
    const page = mountPage(undefined, 'cards');
    await flushPromises();
    await page.get('[data-testid=leech-row--999888]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=current-unfamiliar]').text()).toContain('3');
    expect(page.find('[data-testid=difficulty-change]').exists()).toBe(false);
  });

  test('rescues and undoes a live note with no dictionary match', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    batchResponse.mockImplementation((action: string) =>
      action === 'getReviewsOfCards' ? { result: { 111: [{ type: 1, ease: 1, id: Date.now() + 1000 }] } } : null,
    );
    const count = ref<number | null>(null);
    const wrapper = mountPage(count, 'cards');
    await flushPromises();
    expect(count.value).toBe(1);
    await wrapper.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).toHaveBeenCalledWith(expect.objectContaining({ noteId: 999888 }));
    // The only example is now the current card, even if a later review failed.
    expect(count.value).toBe(0);
    await wrapper.get('[data-testid="tab-rescued"]').trigger('click');
    expect(wrapper.get('[data-testid="rescued-history"]').text()).toContain('勇気');
    await flushPromises();
    expect(wrapper.get('[data-testid="rescue-outcome"]').text()).toContain('cardHealth.again');
    await wrapper.get('[data-testid="rescued-history"] [data-testid="undo-rescue"]').trigger('click');
    await flushPromises();
    expect(count.value).toBe(1);
    expect(ankiRevertLeechNoteMock).toHaveBeenCalled();
    expect(findNotes).toHaveBeenCalledTimes(2);
  });

  test('an empty Anki result supersedes imported rows', async () => {
    findNotes.mockReturnValue([]);
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('shows onboarding CTA when no Anki vocabulary has been synced yet', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse({ total: 0, hasAnkiSource: false, items: [] }));

    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-testid="leeches-no-anki"]').exists()).toBe(true);
  });

  test('shows the daily balance beside the tabs and refreshes it on focus', async () => {
    quotaMock.mockResolvedValueOnce({ ...freeQuota, remaining: 3 });
    const wrapper = mountPage();
    await flushPromises();
    const allowance = () => wrapper.get('[data-testid=rescue-allowance]');
    expect(allowance().text()).toContain('cardHealth.allowance.left 3');
    expect(allowance().attributes('data-state')).toBe('left');
    expect(allowance().findAll('.allowance-dots .is-on')).toHaveLength(3);
    quotaMock.mockResolvedValueOnce({ ...freeQuota, remaining: 0 });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    // A finished day reads as done, never as a warning, and Plus waits in the popover.
    expect(allowance().attributes('data-state')).toBe('done');
    expect(allowance().text()).toContain('cardHealth.allowance.done 10');
    expect(wrapper.find('[data-testid=allowance-plus]').exists()).toBe(false);
    await allowance().trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-testid=allowance-plus]')?.getAttribute('href')).toBe('/es/plus');
    await allowance().trigger('click');
    quotaMock.mockResolvedValueOnce({ ...freeQuota, remaining: 10 });
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(allowance().text()).toContain('cardHealth.allowance.left 10');
  });

  test('hides the balance for unlimited accounts and when the quota is unavailable', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-testid=rescue-allowance]').exists()).toBe(false);
    quotaMock.mockRejectedValueOnce(new Error('offline'));
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(wrapper.find('[data-testid=rescue-allowance]').exists()).toBe(false);
  });

  async function openFreeCard(remaining = 1) {
    quotaMock.mockResolvedValue({ ...freeQuota, remaining });
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-testid=rescue-allowance]').attributes('data-state')).toBe(remaining ? 'left' : 'done');
    expect(wrapper.find('[data-testid=rescue-plus]').exists()).toBe(false);
    quotaMock.mockClear();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    return wrapper;
  }

  test('at the limit, the drawer still offers Plus and Enter cannot update Anki', async () => {
    const wrapper = await openFreeCard(0);
    // One quiet line, and Update card becomes See Plus; moving between cards still works.
    expect(wrapper.get('[data-testid=rescue-limit]').text()).toContain('cardHealth.allowance.drawerDone');
    expect(wrapper.get('[data-testid=rescue-plus]').attributes('href')).toBe('/es/plus');
    expect(wrapper.find('[data-testid=leech-update-anki-btn]').exists()).toBe(false);
    expect(wrapper.find('[data-testid=rescue-parts]').exists()).toBe(false);
    expect(wrapper.get('[data-testid=leech-skip-btn]').attributes('disabled')).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(quotaMock).toHaveBeenCalledTimes(1);
  });

  test('checks the server before writing when another device spent the last rescue', async () => {
    const wrapper = await openFreeCard();
    quotaMock.mockResolvedValueOnce({ ...freeQuota, allowed: false, remaining: 0 });
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid=rescue-plus]').exists()).toBe(true);
  });

  test('never writes on a quota timeout and cancels the same reservation', async () => {
    const wrapper = await openFreeCard();
    quotaMock.mockRejectedValueOnce(new Error('timeout'));
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(quotaMock).toHaveBeenLastCalledWith({ action: 'release', id: quotaMock.mock.calls[1]?.[0].id });
  });

  test('returns a failed write and keeps undo free after the last successful rescue', async () => {
    const wrapper = await openFreeCard();
    quotaMock.mockResolvedValueOnce({ ...freeQuota, remaining: 0 });
    ankiUpdateLeechNoteMock.mockResolvedValueOnce(null);
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    const id = quotaMock.mock.calls[1]?.[0].id;
    expect(quotaMock).toHaveBeenLastCalledWith({ action: 'release', id });
    quotaMock.mockResolvedValue({ ...freeQuota, remaining: 0 });
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(quotaMock).toHaveBeenLastCalledWith({ action: 'confirm', id: expect.any(String) });
    expect(quotaMock.mock.calls[3]?.[0].id).not.toBe(id);
    await wrapper.get('[data-testid=leech-undo-btn]').trigger('click');
    await flushPromises();
    expect(ankiRevertLeechNoteMock).toHaveBeenCalledTimes(1);
    expect(quotaMock).toHaveBeenCalledTimes(5);
    expect(wrapper.find('[data-testid=leeches-feed-end]').exists()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await flushPromises();
    expect(wrapper.find('[data-testid=rescue-plus]').exists()).toBe(true);
  });

  test('renders leech list, inspector, updates card in Anki, and offers 1-click Undo', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());

    const wrapper = mountPage();
    await flushPromises();

    const row = wrapper.get('[data-testid="leech-row-500"]');
    expect(row.get('[data-testid=row-word]').text()).not.toContain('Mining');
    expect(row.get('strong').attributes('title')).toContain('Mining');
    expect(row.text()).toContain('hoy');
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(false);
    await row.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-inspector"]').text()).toContain('勇気');
    expect(wrapper.find('[data-testid="leech-inspector"]').text()).toContain('古い例文');

    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();

    expect(ankiUpdateLeechNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({
        noteId: 999888,
        wordId: 500,
        headword: '勇気',
        mediaTitle: 'Bocchi the Rock',
        removeLeechTag: true,
        unsuspendCards: true,
      }),
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      '勇気 · mining.leeches.undoReady · mining.leeches.leechTagRemoved · mining.leeches.unsuspended',
      'top-right',
    );
    expect(wrapper.find('[data-testid="leech-undo-banner"]').exists()).toBe(false);

    await wrapper.get('[data-testid="leech-undo-btn"]').trigger('click');
    await flushPromises();

    expect(ankiRevertLeechNoteMock).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith('mining.leeches.revertSuccess', 'top-right');
    expect(wrapper.find('[data-testid=leech-undo-btn]').exists()).toBe(false);
  });

  test('filters watched-only suggestions and sorts by unknown word count', async () => {
    const response = makeLeechResponse();
    const clips = response.items[0]!.clips;
    const second = structuredClone(clips[0]!);
    second.watchedMatch = false;
    second.result.segment.publicId = 'easier-unwatched';
    second.result.segment.textJa.content = 'Easier clip';
    Object.assign(second.result.segment, { comprehension: { unknownCount: 0 } });
    Object.assign(clips[0]!.result.segment, {
      comprehension: { unknownCount: 3, unknownWords: ['a', 'b', 'c'] },
    });
    clips.push(second);
    fetchMock.mockResolvedValue(response);
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(page.findAll('[data-testid="segment-card"]').map((r) => r.attributes('id'))).toEqual([
      'seg-101',
      'easier-unwatched',
    ]);
    await pickFromMenu(page, 'clip-sort', 'cardHealth.sortFewestUnknown');
    expect(page.findAll('[data-testid="segment-card"]').map((r) => r.attributes('id'))).toEqual([
      'easier-unwatched',
      'seg-101',
    ]);
    await page.get('[data-testid="watched-only-filter"]').trigger('click');
    expect(page.findAll('[data-testid="segment-card"]').map((r) => r.attributes('id'))).toEqual(['seg-101']);
  });

  test('keeps the same preview switch and submit button while Anki loads the note', async () => {
    const snapshot = await ankiGetSnapshotMock();
    let finish!: () => void;
    ankiGetSnapshotMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(snapshot);
        }),
    );
    fetchMock.mockResolvedValue(makeLeechResponse());
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    const preview = page.get('[data-testid="compare-rescue"]');
    const submit = page.get('[data-testid="leech-update-anki-btn"]');
    expect(preview.attributes('disabled')).toBeDefined();
    expect(submit.attributes('disabled')).toBeDefined();
    expect(page.find('[data-testid="leech-old-card"] [role="status"]').exists()).toBe(true);
    finish();
    await flushPromises();
    expect(page.get('[data-testid="compare-rescue"]').element).toBe(preview.element);
    expect(page.get('[data-testid="leech-update-anki-btn"]').element).toBe(submit.element);
    expect(preview.attributes('disabled')).toBeUndefined();
    expect(submit.attributes('disabled')).toBeUndefined();
  });

  test('keeps hidden suggestions out of the sentence picker until revealed', async () => {
    const response = makeLeechResponse();
    const clip = response.items[0]!.clips[0]!;
    Object.assign(clip.result.segment, { contentRating: 'SENSITIVE' });
    fetchMock.mockResolvedValue(response);
    vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => true }));
    try {
      const page = mountPage();
      await flushPromises();
      await page.get('[data-testid="leech-row-500"]').trigger('click');
      await flushPromises();
      const picker = page.get('[data-testid="clip-picker"]');
      expect(picker.get('img').classes()).toContain('blur-[20px]');
      expect(picker.get('[data-testid="audio-play-button"]').attributes('disabled')).toBeDefined();
      await picker.get('.segment-visual button').trigger('click');
      expect(picker.get('img').classes()).not.toContain('blur-[20px]');
      expect(picker.get('[data-testid="audio-play-button"]').attributes('disabled')).toBeUndefined();
    } finally {
      vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));
    }
  });

  test.each(['.suggestion-list', '.rescue-viewport'])(
    'scrolling %s loads more without changing the selection',
    async (selector) => {
      const response = makeLeechResponse();
      const second = structuredClone(response.items[0]!.clips[0]!);
      second.result.segment.publicId = 'scrolled';
      fetchMock.mockResolvedValueOnce(response).mockResolvedValue({ clips: [second], busy: false });
      const page = mountPage();
      await flushPromises();
      await page.get('[data-testid="leech-row-500"]').trigger('click');
      await flushPromises();
      const list = page.get('.suggestion-list');
      const viewport = page.get(selector);
      Object.defineProperties(viewport.element, { clientHeight: { value: 500 }, scrollHeight: { value: 1200 } });
      await viewport.trigger('scroll');
      expect(list.findAll('[data-testid="segment-card"]')).toHaveLength(1);
      viewport.element.scrollTop = 550;
      await viewport.trigger('scroll');
      await flushPromises();
      expect(list.findAll('[data-testid="segment-card"]')).toHaveLength(2);
      expect(list.get('[data-selected="true"]').attributes('id')).toBe('seg-101');
      const target = list.get('[data-testid="segment-card"][id="scrolled"]');
      vi.spyOn(target.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 600, 300, 200));
      Object.defineProperty(target.element, 'offsetHeight', { value: 200 });
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      await flushPromises();
      expect(viewport.element.scrollTop).toBeGreaterThan(550);
      expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    },
  );

  test('prefetches more clips, deduplicates and advances only on demand without wrapping', async () => {
    const response = makeLeechResponse();
    const clips = response.items[0]!.clips;
    const makeClip = (id: string) => {
      const clip = structuredClone(clips[0]!);
      clip.result.segment.publicId = id;
      clip.result.segment.textJa.content = id;
      return clip;
    };
    clips.push(makeClip('second'), makeClip('third'), makeClip('fourth'));
    let finish!: () => void;
    fetchMock
      .mockResolvedValueOnce(response)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ clips: [makeClip('fourth'), makeClip('fifth'), makeClip('fifth')], busy: false });
          }),
      )
      .mockResolvedValue({ clips: [], busy: false });
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    const picker = page.get('[data-testid="clip-picker"]');
    const nextClip = async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      await flushPromises();
    };
    expect(picker.text()).not.toContain('mining.leeches.moreClips');
    await nextClip();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/v1/user/vocabulary/leeches/clips',
      expect.objectContaining({
        body: expect.objectContaining({ excludeSegmentIds: ['seg-101', 'second', 'third', 'fourth'] }),
      }),
    );
    expect(page.get('[data-testid="leech-new-card"]').text()).toContain('second');
    await nextClip();
    await nextClip();
    await nextClip();
    expect(picker.attributes('aria-busy')).toBe('true');
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/clips'))).toHaveLength(1);
    finish();
    await flushPromises();
    expect(picker.findAll('.choose-sentence')).toHaveLength(5);
    expect(page.get('[data-testid="leech-new-card"]').text()).toContain('fifth');
    await nextClip();
    expect(page.get('[data-testid="leech-new-card"]').text()).toContain('fifth');
  });

  test('a late batch preserves the clip the reader went back to', async () => {
    const response = makeLeechResponse();
    const clips = response.items[0]!.clips;
    const second = structuredClone(clips[0]!);
    second.result.segment.publicId = 'second';
    clips.push(second);
    const third = structuredClone(second);
    third.result.segment.publicId = 'third';
    let finish!: () => void;
    fetchMock.mockResolvedValueOnce(response).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ clips: [third], busy: false });
        }),
    );
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    const picker = page.get('[data-testid="clip-picker"]');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await flushPromises();
    finish();
    await flushPromises();
    const choices = picker.findAll('.choose-sentence');
    expect(choices).toHaveLength(3);
    expect(choices[0]!.attributes('aria-pressed')).toBe('true');
  });

  test('says why a leech from the queue is there', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    const status = page.get('[data-testid="card-problems"] [data-problem="status"]');
    expect(status.text()).toContain('vocabulary.wordsTable.leechBadge');
    expect(status.text()).toContain('cardHealth.why.leech 7');
  });

  test('switches suggested clips directly without changing the word or saved fields', async () => {
    const response = makeLeechResponse();
    const clips = response.items[0]!.clips;
    const second = structuredClone(clips[0]!);
    second.result.segment.publicId = 'second';
    second.result.segment.textJa.content = 'Another example';
    clips.push(second);
    fetchMock.mockResolvedValue(response);
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    const choices = wrapper.findAll('[data-testid="clip-picker"] .choose-sentence');
    expect(choices).toHaveLength(2);
    const rows = wrapper.findAll('[data-testid="segment-card"]');
    expect(rows[0]!.text()).toContain('勇気を出して');
    expect(rows[1]!.text()).toContain('Another example');
    expect(rows[0]!.find('[data-testid="share-button"]').exists()).toBe(false);
    expect(rows[0]!.find('[data-testid="copy-dropdown"]').exists()).toBe(false);
    // More stays, for expanding the sentence left/right before choosing it.
    expect(rows[0]!.find('[data-testid="more-dropdown"]').exists()).toBe(true);
    expect(rows[0]!.find('[data-testid="open-context"]').exists()).toBe(true);
    expect(choices[0]!.text()).toBe('cardHealth.selectedSentence');
    expect(choices[1]!.text()).toBe('cardHealth.useSentence');
    await rows[1]!.get('[data-testid="audio-play-button"]').trigger('click');
    expect(previewMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ segment: expect.objectContaining({ publicId: 'second' }) }),
    );
    await rows[1]!.get('[data-testid="open-context"]').trigger('click');
    expect(wrapper.get('[data-testid="context-modal"]').text()).toBe('second');
    openModals.value = ['rescue', 'context'];
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await flushPromises();
    openModals.value = ['rescue'];
    expect(choices[0]!.attributes('aria-pressed')).toBe('true');
    await choices[1]!.trigger('click');
    expect(choices[1]!.attributes('aria-pressed')).toBe('true');
    expect(rows[1]!.attributes('data-selected')).toBe('true');
    expect(rows[0]!.attributes('data-selected')).toBe('false');
    expect(rows[1]!.classes()).not.toContain('nd-row-active');
    expect(choices[0]!.attributes('aria-pressed')).toBe('false');
    expect(choices[0]!.text()).toBe('cardHealth.useSentence');
    expect(choices[1]!.text()).toBe('cardHealth.selectedSentence');
    // Only the button picks a sentence: a click on the card, its words or its image does not.
    await rows[0]!.trigger('click');
    await rows[0]!.get('[data-testid="segment-japanese-text"]').trigger('click');
    expect(rows[0]!.attributes('data-selected')).toBe('false');
    expect(rows[1]!.attributes('data-selected')).toBe('true');
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('Another example');
    expect(wrapper.get('[data-testid="leech-old-card"]').text()).not.toContain('Another example');
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
  });

  test('compares the word audio on the card with the dictionary recording and replaces it when asked', async () => {
    const fields = activeProfile.value.fields;
    activeProfile.value.fields = [...fields, { key: 'WordAudio', value: '{word-audio}' }];
    fetchWordMock.mockResolvedValue({
      candidates: [
        {
          id: 'w1',
          headword: '勇気',
          reading: 'ゆうき',
          pitch: [{ downstep: 1, audioUrl: 'https://cdn.example/yuuki.mp3' }],
        },
      ],
    });
    ankiGetSnapshotMock.mockResolvedValue({
      noteId: 999888,
      modelName: 'Lapis',
      fields: { Expression: '勇気', Sentence: '古い例文', WordAudio: '[sound:old-word.mp3]' },
      tags: [],
      cards: [111],
      suspendedCardIds: [],
    });
    try {
      fetchMock.mockResolvedValue(makeLeechResponse());
      const page = mountPage();
      await flushPromises();
      await page.get('[data-testid="leech-row-500"]').trigger('click');
      await flushPromises();
      // The card's word audio plays beside the word; the dictionary's beside the option that writes it.
      expect(page.find('[data-testid="rescue-word"] [data-testid="word-audio-current"]').exists()).toBe(true);
      expect(page.find('[data-testid="rescue-parts"] [data-testid="word-audio-new"]').exists()).toBe(true);
      // Off by default: the word audio is not part of the sentence.
      const option = page.get<HTMLInputElement>('[data-testid="rescue-word-audio"]');
      expect(option.element.checked).toBe(false);
      await option.setValue(true);
      await page.get('[data-testid="leech-update-anki-btn"]').trigger('click');
      await flushPromises();
      expect(ankiUpdateLeechNoteMock).toHaveBeenCalledWith(
        expect.objectContaining({
          wordAudio: {
            fieldKey: 'WordAudio',
            url: 'https://cdn.example/yuuki.mp3',
            filename: 'nadeshiko-word-ゆうき-1.mp3',
          },
        }),
      );
    } finally {
      activeProfile.value.fields = fields;
    }
  });

  test('offers Open in Anki directly and lets each card keep its leech tag and suspension', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(page.find('[data-testid="rescue-actions"]').exists()).toBe(false);
    expect(page.get('[data-testid="open-in-anki"]').attributes('aria-label')).toBe('mining.leeches.openInAnki');
    // What Update card changes sits beside it: the parts it replaces, then the leech tag and suspension.
    expect(page.find('[data-testid="rescue-settings"]').exists()).toBe(false);
    const options = page.get('[data-testid="rescue-parts"]');
    expect(page.find('[data-testid="leech-new-card"] [data-testid="rescue-parts"]').exists()).toBe(false);
    for (const id of ['rescue-part-sentence', 'rescue-remove-leech', 'rescue-unsuspend']) {
      expect(options.get(`[data-testid="${id}"]`).attributes('type')).toBe('checkbox');
    }
    await setRescueOption(page, 'rescue-remove-leech', false);
    await setRescueOption(page, 'rescue-unsuspend', false);
    await page.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({ removeLeechTag: false, unsuspendCards: false }),
    );
  });

  test.each([
    ['勇気', '勇気を出して', '<em>勇気</em>を出して'],
    ['出す', '勇気を<b class="nd-target">出して</b>', '勇気を<em>出して</em>'],
    ['勇気', '<ruby>勇気<rt>ゆうき</rt></ruby>を出して', '<em>勇気</em>を出して'],
  ])('highlights the current Anki example for %s in %s', async (headword, sentence, highlight) => {
    const response = makeLeechResponse();
    response.items[0]!.headword = headword;
    fetchMock.mockResolvedValue(response);
    ankiGetSnapshotMock.mockResolvedValue({
      noteId: 999888,
      modelName: 'Lapis',
      fields: { Expression: headword, Sentence: sentence },
      tags: ['leech'],
      cards: [111],
      suspendedCardIds: [],
    });
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid=leech-row-500]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=old-sentence] .dictionary').attributes('highlight')).toBe(highlight);
    page.unmount();
  });

  test('opens dictionary words without losing the rescue target or triggering editor shortcuts', async () => {
    const response = makeLeechResponse();
    const row = response.items[0]!;
    row.headword = '出す';
    const ja = row.clips[0]!.result.segment.textJa;
    Object.assign(ja, {
      tokens: [
        { s: '勇気', d: '勇気', r: 'ユウキ', b: 0, e: 2, p: '名詞' },
        { s: 'を', d: 'を', r: 'ヲ', b: 2, e: 3, p: '助詞' },
        { s: '出して', d: '出す', r: 'ダシテ', b: 3, e: 6, p: '動詞' },
      ],
    });
    fetchMock.mockResolvedValue(response);
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid="leech-word"] .dictionary').text()).toBe('出す');
    const original = page.get('[data-testid="old-sentence"] .dictionary');
    expect(original.text()).toBe('古い例文');
    expect(original.attributes('disableprefetch')).toBeDefined();
    const suggestion = page.get('[data-testid="leech-new-card"] .dictionary');
    expect(suggestion.attributes('highlight')).toBe('勇気を<em>出して</em>');
    isTokenTooltipOpen.value = true;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
  });

  test('shows the current Anki card next to the new one, keeping fields the reader unticks', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());

    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="leech-old-card"]').text()).toContain('古い例文');
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('勇気を出して');

    await setRescueOption(wrapper, 'rescue-part-sentence', false);
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('古い例文');
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(true);
    await setRescueOption(wrapper, 'rescue-part-audio', false);
    await setRescueOption(wrapper, 'rescue-part-image', false);
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('mining.leeches.unchanged');
  });

  test('advances after saving and undoes the previous edit without leaving the new word', async () => {
    const response = makeLeechResponse();
    const original = response.items[0]!;
    fetchMock.mockResolvedValue({
      ...response,
      total: 2,
      items: [original, { ...original, wordId: 501, headword: '今日', ankiNoteId: 999889 }],
    });
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="leech-word"]').text()).toContain('今日');
    await wrapper.get('[data-testid="leech-undo-btn"]').trigger('click');
    await flushPromises();
    expect(ankiRevertLeechNoteMock).toHaveBeenCalledWith(expect.objectContaining({ noteId: 999888 }));
    expect(wrapper.get('[data-testid="leech-word"]').text()).toContain('今日');
    wrapper.unmount();
  });

  test('steps one card at a time, showing cards without suggestions instead of skipping them', async () => {
    const base = makeLeechResponse().items[0]!;
    const items = [false, true, false, false, true, false].map((hasClips, i) => ({
      ...base,
      wordId: 500 + i,
      ankiNoteId: 999887 + i,
      headword: 'word' + i,
      lapses: 20 - i,
      clips: hasClips ? base.clips : [],
      busy: false,
    }));
    fetchMock.mockResolvedValue(makeLeechResponse({ items, total: items.length }));
    const page = mountPage();
    await flushPromises();
    await availability(page, 'all');
    await page.get('[data-testid="leech-row-501"]').trigger('click');
    await flushPromises();
    const prev = page.get('button[aria-label="mining.leeches.prevWord"]');
    const next = page.get('button[aria-label="mining.leeches.nextWord"]');
    const current = () => page.get('[data-testid="leech-word"]').text();
    const position = () => page.get('[data-testid="rescue-primary-actions"]').text();
    expect(current()).toContain('word1');
    expect(prev.attributes('disabled')).toBeUndefined();
    await next.trigger('click');
    await flushPromises();
    expect(current()).toContain('word2');
    expect(page.get('[data-testid="leech-new-card"] h3').text()).toBe('mining.leeches.findSentence');
    await next.trigger('click');
    await flushPromises();
    expect(current()).toContain('word3');
    await prev.trigger('click');
    await flushPromises();
    expect(current()).toContain('word2');
    expect(position()).toContain('mining.leeches.position');
    for (const id of [500, 502, 503, 505]) {
      expect(page.find(`[data-testid="leech-row-${id}"]`).exists()).toBe(true);
    }
    page.unmount();
  });

  function localQueue(count: number) {
    findNotes.mockReturnValue(Array.from({ length: count }, (_, i) => i + 1));
    batchResponse.mockImplementation((action, params) => {
      if (action === 'notesInfo')
        return {
          result: params.notes.map((noteId: number) => ({
            noteId,
            cards: [noteId],
            tags: ['leech'],
            modelName: 'Lapis',
            fields: { Expression: { value: 'word' + noteId }, Sentence: { value: 'old' + noteId } },
          })),
        };
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            note: id,
            cardId: id,
            deckName: 'Mining',
            queue: 0,
            lapses: 40 - id,
          })),
        };
    });
  }

  test('loads ranked clips on opening a sampled imported row', async () => {
    const item = makeLeechResponse().items[0]!;
    fetchMock
      .mockResolvedValueOnce(makeLeechResponse({ items: [{ ...item, clips: [], samples }] }))
      .mockResolvedValue({ clips: item.clips });
    const page = mountPage();
    await flushPromises();
    expect(batchClips).not.toHaveBeenCalled();
    await page.get('[data-testid=leech-row-500]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=leech-new-card]').text()).toContain('勇気を出して');
    page.unmount();
  });

  test('shows only alternatives by default and loads only the active and next result in the filtered rescue queue', async () => {
    localQueue(4);
    const clips = makeLeechResponse().items[0]!.clips;
    const same = structuredClone(samples);
    same[0]!.textJa = 'old2。';
    batchClips.mockImplementation(async (words: string[]) => ({
      results: words.map((word) => ({ word, samples: word === 'word2' ? same : word === 'word3' ? [] : samples })),
    }));
    fetchMock.mockResolvedValue({ words: [], clips });
    const page = mountPage(undefined, 'cards');
    await flushPromises();
    expect(page.find('[data-testid=leech-row--2]').exists()).toBe(false);
    expect(page.find('[data-testid=leech-row--3]').exists()).toBe(false);
    await page.get('[data-testid=leech-row--1]').trigger('click');
    await flushPromises();
    await page.get('button[aria-label="mining.leeches.nextWord"]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=leech-word]').text()).toContain('word4');
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith('/clips')).map(([, args]) => args.body.headword),
    ).toEqual(['word1', 'word4']);
    await page.get('button[aria-label="adminLayout.close"]').trigger('click');
    await availability(page, 'empty');
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(false);
    expect(page.find('[data-testid=leech-row--2]').exists()).toBe(true);
    expect(page.find('[data-testid=leech-row--3]').exists()).toBe(true);
    expect(batchClips).toHaveBeenCalledTimes(1);
    page.unmount();
  });

  test('counts only available cards, independently of the selected filter', async () => {
    localQueue(4);
    batchClips.mockImplementation(async (words: string[]) => ({
      results: words.map((word) => ({ word, samples: word === 'word1' ? samples : [], busy: word === 'word4' })),
    }));
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    expect(page.get('h1 .nd-beta').text()).toBe('Beta');
    expect(count.value).toBe(1);
    await availability(page, 'empty');
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(2);
    expect(count.value).toBe(1);
    await availability(page, 'all');
    expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(4);
    expect(count.value).toBe(1);
    page.unmount();
  });

  test('invalid headwords do not block later batches', async () => {
    localQueue(10);
    const read = batchResponse.getMockImplementation()!;
    batchResponse.mockImplementation((action, params) => {
      const response = read(action, params);
      if (action === 'notesInfo') {
        for (const note of response.result)
          if (note.noteId <= 8) note.fields.Expression.value = '語'.repeat(65) + note.noteId;
      }
      return response;
    });
    const page = mountPage();
    await flushPromises();
    expect(batchClips).toHaveBeenCalledWith(['word9', 'word10']);
    expect(page.find('[data-testid=leech-row--9]').exists()).toBe(true);
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(false);
    page.unmount();
  });

  test('appends available cards from the next batch without moving the active card', async () => {
    // Past two full batches, so word201 waits behind both workers.
    localQueue(201);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const clips = makeLeechResponse().items[0]!.clips;
    fetchMock.mockResolvedValue({ words: [], clips });
    batchClips.mockImplementation(async (words: string[]) => {
      if (words.includes('word201')) await gate;
      return { results: words.map((word) => ({ word, samples: ['word1', 'word201'].includes(word) ? samples : [] })) };
    });
    const page = mountPage();
    await flushPromises();
    await page.get('[data-testid=leech-row--1]').trigger('click');
    await flushPromises();
    finish();
    await flushPromises();
    expect(page.get('[data-testid=leech-word]').text()).toContain('word1');
    await page.get('button[aria-label="mining.leeches.nextWord"]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=leech-word]').text()).toContain('word201');
    page.unmount();
  });

  test('bounds background work and never shows pending notes as empty or ready', async () => {
    localQueue(42);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    batchClips.mockImplementation(async (words: string[]) => {
      await gate;
      return { results: words.map((word) => ({ word, samples: [] })) };
    });
    const page = mountPage();
    await flushPromises();
    // At most two batches in flight, however many notes are waiting.
    expect(batchClips).toHaveBeenCalledTimes(2);
    // Anki publishes the first screen before the rest of the scan.
    expect(batchClips.mock.calls[0]![0]).toHaveLength(20);
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(false);
    await availability(page, 'empty');
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(false);
    finish();
    await flushPromises();
    expect(batchClips).toHaveBeenCalledTimes(2);
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(true);
    page.unmount();
  });

  test('ignoring a word moves to the next card, empty or busy', async () => {
    const base = makeLeechResponse().items[0]!;
    const items = [
      base,
      { ...base, wordId: 501, ankiNoteId: 999889, lapses: 6, clips: [], busy: false },
      { ...base, wordId: 502, ankiNoteId: 999890, lapses: 5, clips: [], busy: true },
    ];
    fetchMock.mockResolvedValue(makeLeechResponse({ items, total: items.length }));
    const page = mountPage();
    await flushPromises();
    await availability(page, 'all');
    await page.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    await flushPromises();
    expect(page.get('[data-testid="leech-new-card"] h3').text()).toBe('mining.leeches.findSentence');
    await page.get('button[aria-label="mining.leeches.nextWord"]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid="leech-new-card"] h3').text()).toBe('mining.leeches.busyNotice');
    expect(page.find('[data-testid="leech-row-501"]').exists()).toBe(true);
    page.unmount();
  });

  test('keeps an entirely empty queue accessible for manual searches', async () => {
    localQueue(3);
    batchClips.mockImplementation(async (words: string[]) => ({
      results: words.map((word) => ({ word, samples: [] })),
    }));
    const page = mountPage();
    await flushPromises();
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(false);
    await availability(page, 'empty');
    await page.get('[data-testid=leech-row--1]').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=leech-new-card] h3').text()).toBe('mining.leeches.findSentence');
    expect(batchClips).toHaveBeenCalledTimes(1);
    page.unmount();
  });

  test('keeps failed searches retryable instead of discarding them as empty', async () => {
    localQueue(2);
    batchClips.mockRejectedValueOnce(new Error('offline'));
    const page = mountPage();
    await flushPromises();
    await availability(page, 'empty');
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(false);
    expect(page.find('[data-testid=retry-suggestions]').exists()).toBe(false);
    await pickFromMenu(page, 'availability-filter', 'searchErrors.retry · 2');
    await flushPromises();
    expect(page.find('[data-testid=leech-row--1]').exists()).toBe(true);
    expect(batchClips).toHaveBeenCalledTimes(2);
    page.unmount();
  });

  test('ArrowDown skips to the next word and ArrowUp goes back', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());

    const wrapper = mountPage();
    await flushPromises();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await flushPromises();

    expect(wrapper.find('[data-testid="leeches-feed-end"]').exists()).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await flushPromises();

    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(true);
    wrapper.unmount();
  });

  test('keeps the current word on write failure and the backup on failed undo', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    ankiUpdateLeechNoteMock.mockResolvedValueOnce(null);
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-undo-btn"]').exists()).toBe(false);
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    ankiRevertLeechNoteMock.mockResolvedValueOnce(false);
    await wrapper.get('[data-testid="leech-undo-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-undo-btn"]').exists()).toBe(true);
  });

  test('never substitutes suggested content for unavailable Anki fields', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('absent');
    expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(false);
    await wrapper.get('input[type="search"]').setValue('ゆうき');
    const row = wrapper.get('[data-testid="leech-row-500"]');
    expect(row.find('[data-testid=row-sentence]').exists()).toBe(false);
    expect(row.find('.health-thumb').exists()).toBe(false);
    expect(row.text()).not.toContain('勇気を出して');
    expect(row.text()).not.toContain('mining.leeches.suggestion');
    expect(row.find('img').exists()).toBe(false);
    expect(previewMock).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(false);
  });

  test('uses inline playback in the drawer and stops it when the drawer closes', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(previewMock).toHaveBeenCalledOnce();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(previewMock).toHaveBeenCalledTimes(2);
    await wrapper.get('button[aria-label="adminLayout.close"]').trigger('click');
    expect(hidePlayerMock).toHaveBeenCalledOnce();
  });

  test('sorts by lapses regardless of suggestions and keeps manual search in the drawer', async () => {
    const response = makeLeechResponse();
    const item = response.items[0]!;
    fetchMock.mockResolvedValue({
      ...response,
      total: 2,
      items: [{ ...item, wordId: 501, ankiNoteId: 999889, headword: '今日', lapses: 20, clips: [] }, item],
    });
    const wrapper = mountPage();
    await flushPromises();
    await availability(wrapper, 'all');
    expect(wrapper.get('[data-testid=leeches-list] > li[data-note]').attributes('data-testid')).toBe('leech-row-501');
    const row = wrapper.get('[data-testid="leech-row-501"]');
    expect(row.find('a').exists()).toBe(false);
    await row.trigger('click');
    await flushPromises();
    const empty = wrapper.get('[data-testid="leech-new-card"]');
    expect(empty.get('h3').text()).toBe('mining.leeches.findSentence');
    // No retry for a finished search: only the way on to the next word.
    expect(empty.findAll('button').map((button) => button.attributes('data-testid'))).toEqual(['empty-next-word']);
    const link = empty.get('a');
    expect(link.attributes('href')).toBe('/es/search/' + encodeURIComponent('今日'));
    expect(link.attributes('target')).toBe('_blank');
    expect(wrapper.get('[data-testid=leech-update-anki-btn]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid=leech-skip-btn]').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('[data-testid="leech-old-card"]').exists()).toBe(true);
  });

  test('retries only a busy word and replaces the action with a playable suggestion', async () => {
    const response = makeLeechResponse();
    const item = response.items[0]!;
    fetchMock
      .mockResolvedValueOnce({
        ...response,
        busy: true,
        total: 2,
        items: [
          { ...item, busy: true, clips: [] },
          { ...item, wordId: 501, ankiNoteId: 999889, busy: false, clips: [] },
        ],
      })
      .mockResolvedValueOnce({ clips: item.clips, busy: false });
    const wrapper = mountPage();
    await flushPromises();
    await availability(wrapper, 'failed');
    expect(wrapper.find('[data-testid=leeches-list] a').exists()).toBe(false);
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="leech-new-card"] h3').text()).toBe('mining.leeches.busyNotice');
    const update = wrapper.get('[data-testid=leech-update-anki-btn]');
    const skip = wrapper.get('[data-testid=leech-skip-btn]');
    expect(update.attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="leech-new-card"] button').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid=leech-update-anki-btn]').element).toBe(update.element);
    expect(wrapper.get('[data-testid=leech-skip-btn]').element).toBe(skip.element);
    expect(update.attributes('disabled')).toBeUndefined();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/v1/user/vocabulary/leeches/clips',
      expect.objectContaining({
        body: expect.objectContaining({ wordId: 500, excludeSegmentIds: [] }),
      }),
    );
    // Once the retry succeeds the card leaves the failed filter, but its editor stays open.
    expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(false);
    const drawer = wrapper.get('[data-testid="leech-new-card"]');
    expect(drawer.text()).toContain('cardHealth.chooseClip');
    expect(drawer.text()).toContain('勇気を出して');
  });

  test('opens the drawer from Review and links to the rescued tab', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    // Only the Anki status: settings sit with the views, so they don't read as Anki's.
    expect(wrapper.get('header').findAll('button')).toHaveLength(1);
    expect(wrapper.get('header').find('[data-testid=tab-settings]').exists()).toBe(false);
    expect(wrapper.get('[data-testid=tab-rescued]').text()).toContain('mining.leeches.rescued');
    await wrapper.get('[data-testid="leech-row-500"] .row-primary').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(true);
  });
});

test('restores account history, settings and the last queue without a local Anki connection', async () => {
  reader.isLoggedIn = true;
  ankiConnectMock.mockResolvedValue('denied');
  const now = Date.now();
  const key = 'nd:health:rescues:' + JSON.stringify(['reader', 'p1', activeProfile.value.serverAddress]);
  localStorage.setItem(key, JSON.stringify({ 22: now, 23: now }));
  const settings = { threshold: 4, automatic: false, disabled: ['offTarget'], minimumLapses: 7, autoplay: false };
  const index = {
    updatedAt: now,
    scope: JSON.stringify(['deck:Mining', 'Expression', 'Reading']),
    rows: [
      {
        noteId: 400,
        headword: '試験',
        reading: null,
        isLeech: true,
        lapses: 3,
        cardCount: 1,
        suspendedCount: 0,
        details: { decks: [], lastLapse: null },
      },
    ],
  };
  fetchMock.mockImplementation(async (url, options) => {
    if (!url.endsWith('/sync')) return { words: [] };
    if (options.body.operation.kind !== 'read') return { saved: true, version: 2 };
    return {
      states: [
        { section: 'settings', version: 1, payload: settings },
        { section: 'index', version: 1, payload: index },
      ],
      events: [
        { noteId: 22, headword: 'old', updatedAt: now, reverted: true },
        { noteId: 24, headword: '鼓動', updatedAt: now - 40 * 86400000 },
      ],
    };
  });
  const page = mountPage();
  try {
    await flushPromises();
    expect(page.text()).toContain('試験');
    expect(page.find('[data-testid=health-updated]').exists()).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/sync'),
      expect.objectContaining({
        body: {
          profile: 'p1',
          account: 'reader',
          operation: { kind: 'events', events: [{ noteId: 23, updatedAt: now, headword: '' }] },
        },
      }),
    );
    await page.get('[data-testid=tab-rescued]').trigger('click');
    expect(page.text()).toContain('鼓動');
    expect(page.find('[data-note="22"]').exists()).toBe(false);
    await page.get('[data-testid=tab-settings]').trigger('click');
    // The synced value is a cache. Anki's own leech threshold decides it.
    expect(page.get('[data-testid=minimum-lapses]').text()).toBe('6');
  } finally {
    page.unmount();
    reader.isLoggedIn = false;
    localStorage.removeItem(key);
  }
});

test.each(['history', 'originals'])('clears only %s without modifying Anki', async (target) => {
  reader.isLoggedIn = true;
  ankiConnectMock.mockResolvedValue('denied');
  const attempts: string[] = [];
  const reset = { epoch: 0, analysis: 0, history: 0, all: 0 };
  fetchMock.mockImplementation(async (url, options) => {
    if (!url.endsWith('/sync')) return makeLeechResponse();
    const op = options.body.operation;
    if (op.kind === 'clear') {
      attempts.push(op.target);
      reset.epoch++;
      if (op.target === 'history') reset.history = reset.epoch;
      return { reset: { ...reset } };
    }
    if (op.kind === 'read') return { states: [], events: [], reset: { ...reset } };
    return { version: 1 };
  });
  const page = mountPage();
  try {
    await flushPromises();
    await page.get('[data-testid=tab-settings]').trigger('click');
    await page.get('[data-testid=clear-' + target + ']').trigger('click');
    expect(attempts).toHaveLength(0);
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(attempts).toEqual([target]);
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(ankiRevertLeechNoteMock).not.toHaveBeenCalled();
    expect(ankiRestoreOriginalMock).not.toHaveBeenCalled();
  } finally {
    page.unmount();
    reader.isLoggedIn = false;
    localStorage.removeItem('nd:health:reset:reader');
    sessionStorage.removeItem('nd:health:reset:reader');
  }
});

test('requires DELETE and keeps automatic checks off after an account reset', async () => {
  reader.isLoggedIn = true;
  ankiConnectMock.mockResolvedValue('denied');
  let epoch = 0;
  const marker = () => ({ epoch, analysis: epoch, history: epoch, all: epoch });
  const key = 'nd:health:rescues:' + JSON.stringify(['reader', 'p1', activeProfile.value.serverAddress]);
  const other = 'nd:health:rescues:' + JSON.stringify(['other', 'p1', activeProfile.value.serverAddress]);
  const stale = JSON.stringify({ 222: Date.now() });
  localStorage.setItem(key, stale);
  localStorage.setItem(other, stale);
  const attempts: string[] = [];
  fetchMock.mockImplementation(async (url, options) => {
    if (!url.endsWith('/sync')) return makeLeechResponse();
    const op = options.body.operation;
    if (op.kind === 'clear') {
      attempts.push(op.confirm);
      epoch++;
      return { reset: marker() };
    }
    if (op.kind === 'read') return { states: [], events: [], reset: marker() };
    return { version: 1 };
  });
  const page = mountPage();
  try {
    await flushPromises();
    await page.get('[data-testid=tab-settings]').trigger('click');
    await page.get('[data-testid=clear-originals]').trigger('click');
    await page.get('[data-testid=clear-cancel]').trigger('click');
    await page.get('[data-testid=clear-history]').trigger('click');
    await page.get('[data-testid=clear-cancel]').trigger('click');
    await page.get('[data-testid=clear-all]').trigger('click');
    await page.get('[data-testid=clear-input]').setValue('delete');
    expect(page.get('[data-testid=clear-confirm]').attributes('disabled')).toBeDefined();
    expect(attempts).toHaveLength(0);
    await page.get('[data-testid=clear-input]').setValue('DELETE');
    expect(page.get('[data-testid=clear-confirm]').attributes('disabled')).toBeUndefined();
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(attempts).toEqual(['DELETE']);
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(other)).toBe(stale);
    expect(page.find('[data-testid=clear-input]').exists()).toBe(false);
    expect(page.getComponent({ name: 'CardHealthChecks' }).vm.$.exposed?.preferences.value.automatic).toBe(false);
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(ankiRevertLeechNoteMock).not.toHaveBeenCalled();
  } finally {
    page.unmount();
    reader.isLoggedIn = false;
    localStorage.removeItem(other);
    localStorage.removeItem('nd:health:reset:reader');
  }
});

test('on a second computer discards old rescue dates before migration after a remote deletion', async () => {
  reader.isLoggedIn = true;
  ankiConnectMock.mockResolvedValue('denied');
  const key = 'nd:health:rescues:' + JSON.stringify(['reader', 'p1', activeProfile.value.serverAddress]);
  const preference = 'nd:health:lapses:' + JSON.stringify(['reader', 'p1']);
  localStorage.setItem(key, JSON.stringify({ 901: Date.now() }));
  localStorage.setItem(preference, '8');
  fetchMock.mockImplementation(async (url, options) => {
    if (!url.endsWith('/sync')) return makeLeechResponse();
    if (options.body.operation.kind === 'read')
      return { states: [], events: [], reset: { epoch: 2, analysis: 0, history: 2, all: 0 } };
    return { version: 1 };
  });
  const page = mountPage();
  try {
    await flushPromises();
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(preference)).toBe('8');
    expect(fetchMock.mock.calls.some(([, opts]) => opts?.body?.operation?.kind === 'events')).toBe(false);
  } finally {
    page.unmount();
    reader.isLoggedIn = false;
    localStorage.removeItem(preference);
    localStorage.removeItem('nd:health:reset:reader');
  }
});

test.each([
  [[111], 'cardHealth.ankiOpened'],
  [[], 'cardHealth.ankiOpenFailed'],
])('reports Anki browse result %j', async (cards, message) => {
  fetchMock.mockResolvedValue(makeLeechResponse());
  ankiGuiBrowseMock.mockResolvedValueOnce(cards);
  const page = mountPage();
  await flushPromises();
  await page.get('[data-testid="leech-row-500"]').trigger('click');
  await flushPromises();
  await page.get('[data-testid="open-in-anki"]').trigger('click');
  await flushPromises();
  expect(ankiGuiBrowseMock).toHaveBeenCalledWith('nid:999888');
  expect(cards.length ? toastSuccess : toastError).toHaveBeenCalledWith(message, expect.anything());
  expect(page.get('[data-testid="open-in-anki"]').attributes('disabled')).toBeUndefined();
});
