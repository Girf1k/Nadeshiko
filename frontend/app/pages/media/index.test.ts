// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { defineComponent, reactive, ref } from 'vue';

// Normalize URL state before rendering. An explicit category overrides category hiding,
// but individually hidden titles stay hidden.
const route = reactive<{ query: Record<string, unknown>; params: Record<string, unknown> }>({ query: {}, params: {} });
const hiddenMediaIds = ref<string[]>([]);
const hasHiddenCategories = ref(false);
const hiddenCategoryNames = ref<string[]>([]);
const push = vi.fn();
const listMedia = vi.fn();

vi.stubGlobal('useI18n', () => ({
  t: (k: string, params?: Record<string, unknown>) => (params ? `${k}:${Object.values(params).join(',')}` : k),
  locale: ref('en'),
}));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useRouter', () => ({ push }));
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
vi.stubGlobal('useRequestURL', () => new URL('https://nadeshiko.test/media'));
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useSchemaOrg', vi.fn());
vi.stubGlobal('defineWebPage', (v: unknown) => v);
vi.stubGlobal('defineBreadcrumb', (v: unknown) => v);
vi.stubGlobal('defineItemList', (v: unknown) => v);
vi.stubGlobal('useQuerySync', () => ({ setQuery: vi.fn() }));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
const trackerConnected = ref(false);
vi.stubGlobal('useTrackerSync', () => ({ isConnected: trackerConnected, load: vi.fn() }));
// The directly imported userStore uses real Pinia defaults; global stubs cannot replace it.
vi.stubGlobal('useMediaName', () => ({
  mediaName: (m: Record<string, string>) => m.nameEn ?? '',
  secondaryMediaNames: () => '',
  language: ref('ENGLISH'),
}));
vi.stubGlobal('useNadeshikoSdk', () => ({ listMedia }));
vi.stubGlobal('useMediaDisplayName', () => ({
  displayMediaName: (m: Record<string, string>) => m.nameEn ?? '',
  secondaryMediaNames: () => '',
}));
vi.stubGlobal('useHiddenMedia', () => ({
  hiddenMediaIds,
  isMediaHidden: (id: string) => hiddenMediaIds.value.includes(id),
}));
vi.stubGlobal('useHiddenCategories', () => ({
  hasHiddenCategories,
  isCategoryHidden: (c: string) => hiddenCategoryNames.value.includes(c),
  hiddenCategories: hiddenCategoryNames,
}));
vi.stubGlobal('useAsyncData', async (_k: string, handler: () => Promise<unknown>) => {
  const data = ref<unknown>(null);
  const pending = ref(false);
  const refresh = async () => {
    data.value = await handler();
  };
  await refresh();
  return { data, pending, refresh, error: ref(null) };
});

import { useCursorPagination } from '~/composables/useCursorPagination';
// The real one: its stale handling is part of what the page leans on.
vi.stubGlobal('useCursorPagination', useCursorPagination);

import MediaIndex from './index.vue';

function title(publicId: string, over: Record<string, unknown> = {}) {
  return {
    publicId,
    nameEn: publicId,
    nameJa: '',
    nameRomaji: '',
    slug: publicId,
    category: 'ANIME',
    airingFormat: 'TV',
    episodeCount: 12,
    ...over,
  };
}

const mounted: { unmount: () => void }[] = [];

async function render(titles: unknown[] = [title('a'), title('b')], cursor: string | null = null) {
  listMedia.mockResolvedValue({ media: titles, pagination: { hasMore: cursor !== null, cursor } });
  const Host = defineComponent({
    components: { MediaIndex },
    template: '<Suspense><MediaIndex /></Suspense>',
  });
  const wrapper = mount(Host, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        NuxtLink: {
          props: ['to'],
          template: '<a :data-to="typeof to === \'string\' ? to : JSON.stringify(to)"><slot /></a>',
        },
        NuxtImg: true,
        UiBaseIcon: true,
        MediaCountLabel: true,
        // Stub MediaCover: list rendering otherwise reaches composables absent from this harness.
        MediaCover: true,
        MediaTrackerStatus: true,
        MediaNextEpisode: true,
        CommonBaseModal: true,
      },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

const cardTitles = (w: ReturnType<typeof mount>) => w.findAll('[data-testid="media-card-title"]').map((n) => n.text());

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  hiddenMediaIds.value = [];
  hasHiddenCategories.value = false;
  hiddenCategoryNames.value = [];
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('reading the page’s state out of the URL', () => {
  test('combines catalog filters and preserves them in the next page link', async () => {
    route.query = { query: 'bocchi', category: 'ANIME', genre: 'Music', year: '2022', season: 'FALL', format: 'TV' };
    const wrapper = await render([title('bocchi')], 'next');
    expect(listMedia).toHaveBeenCalledWith(expect.objectContaining({ ...route.query, year: 2022 }));
    const next = wrapper.findAll('a').find((link) => link.text().includes('mediaBrowse.nextPage'));
    expect(JSON.parse(next!.attributes('data-to')!).query).toMatchObject({ ...route.query, cursor: 'next' });
  });

  test('removing a filter resets pagination while retaining the other filters', async () => {
    route.query = { category: 'ANIME', year: '2022', cursor: 'next' };
    const wrapper = await render();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '2022')!
      .trigger('click');
    const next = push.mock.calls.at(-1)?.[0].query;
    expect(next.category).toBe('ANIME');
    expect(next.year).toBeUndefined();
    expect(next.cursor).toBeUndefined();
  });

  test('defaults to the list', async () => {
    const wrapper = await render();

    expect(wrapper.findAll('[data-testid="media-list-item"]').length).toBeGreaterThan(0);
  });

  test('`?view=grid` switches to the grid', async () => {
    route.query = { view: 'grid' };
    const wrapper = await render();

    expect(wrapper.find('[data-testid="media-grid"]').exists()).toBe(true);
  });

  test('a view it does not recognise falls back to the list', async () => {
    route.query = { view: 'nonsense' };
    const wrapper = await render();

    expect(wrapper.findAll('[data-testid="media-list-item"]').length).toBeGreaterThan(0);
  });

  test('a search term in the URL is put back in the box', async () => {
    route.query = { query: 'bocchi' };
    const wrapper = await render();

    expect((wrapper.get('[data-testid="media-search-input"]').element as HTMLInputElement).value).toBe('bocchi');
  });

  test('a non-string query is treated as no query at all', async () => {
    // `?query=a&query=b` arrives as an array.
    route.query = { query: ['a', 'b'] };
    const wrapper = await render();

    expect((wrapper.get('[data-testid="media-search-input"]').element as HTMLInputElement).value).toBe('');
  });

  test('a category it does not know is dropped rather than sent on', async () => {
    route.query = { category: 'NOT_A_CATEGORY' };
    await render();

    expect(listMedia.mock.calls.at(-1)?.[0]?.category).toBeFalsy();
  });

  test('a category it does know is passed through', async () => {
    route.query = { category: 'ANIME' };
    await render();

    expect(listMedia.mock.calls.at(-1)?.[0]?.category).toBe('ANIME');
  });
});

describe('what a reader has hidden', () => {
  test('a hidden title is dropped from the grid', async () => {
    hiddenMediaIds.value = ['b'];
    const wrapper = await render([title('a'), title('b')]);

    expect(cardTitles(wrapper)).toEqual(['a']);
  });

  test('a hidden CATEGORY is dropped too', async () => {
    hasHiddenCategories.value = true;
    hiddenCategoryNames.value = ['YOUTUBE'];
    const wrapper = await render([title('a'), title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual(['a']);
  });

  test('but asking for that category explicitly overrides the hiding', async () => {
    // Picking it from the dropdown is a request for it, and the same override
    // `?category=` gets on search. Hiding winning here would show the reader an
    // empty page for a filter they just chose.
    hasHiddenCategories.value = true;
    hiddenCategoryNames.value = ['YOUTUBE'];
    route.query = { category: 'YOUTUBE' };
    const wrapper = await render([title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual(['tube']);
  });

  test('a hidden TITLE stays hidden even inside its own category', async () => {
    // The category override is about categories; it must not resurrect a title
    // the reader hid one by one.
    hiddenMediaIds.value = ['tube'];
    route.query = { category: 'YOUTUBE' };
    const wrapper = await render([title('tube', { category: 'YOUTUBE' })]);

    expect(cardTitles(wrapper)).toEqual([]);
  });

  test('nothing hidden means nothing is filtered', async () => {
    const wrapper = await render([title('a'), title('b')]);

    expect(cardTitles(wrapper)).toEqual(['a', 'b']);
  });
});

describe('my list', () => {
  afterEach(() => {
    trackerConnected.value = false;
  });

  test('keeps the category picked', async () => {
    trackerConnected.value = true;
    route.query = { category: 'ANIME' };
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ media: [title('mine'), title('tube', { category: 'YOUTUBE' })] }),
    );
    const wrapper = await render([title('a')]);

    await wrapper.find('[data-testid="media-my-list-button"]').trigger('click');
    await flushPromises();

    expect(cardTitles(wrapper)).toEqual(['mine']);
  });

  test('is only offered with a linked tracker', async () => {
    const wrapper = await render([title('a')]);
    expect(wrapper.find('[data-testid="media-my-list-button"]').exists()).toBe(false);
  });

  test("shows the reader's whole list instead of the catalog page, without paging", async () => {
    trackerConnected.value = true;
    const fetchMock = vi.fn().mockResolvedValue({ media: [title('mine'), title('tube', { category: 'YOUTUBE' })] });
    vi.stubGlobal('$fetch', fetchMock);
    const wrapper = await render([title('a'), title('b')], 'CUR');

    await wrapper.find('[data-testid="media-my-list-button"]').trigger('click');
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledWith('/v1/user/connections/tracker/media');
    expect(cardTitles(wrapper)).toEqual(['mine', 'tube']);
    expect(wrapper.findAll('a').some((a) => a.attributes('data-to')?.includes('CUR'))).toBe(false);
  });
});

describe('paging', () => {
  test('offers a next page only when there is a cursor', async () => {
    expect((await render([title('a')], null)).html()).not.toContain('cursor');
  });

  test('and carries the current filters into it without non-canonical view params', async () => {
    route.query = { category: 'ANIME', query: 'bo', view: 'grid' };
    const wrapper = await render([title('a')], 'CUR');

    const next = wrapper.findAll('a').find((a) => a.attributes('data-to')?.includes('CUR'));
    expect(next?.attributes('data-to')).toContain('ANIME');
    expect(next?.attributes('data-to')).toContain('bo');
    expect(next?.attributes('data-to')).not.toContain('view');
  });

  test('exposes crawlable category sub-index links', async () => {
    const wrapper = await render([title('a')], null);
    const links = wrapper.get('[data-testid="media-category-links"]').findAll('a');
    const targets = links.map((a) => a.attributes('data-to'));

    expect(targets).toContain('/media');
    expect(targets.some((t) => t?.includes('ANIME'))).toBe(true);
    expect(targets.some((t) => t?.includes('JDRAMA'))).toBe(true);
    expect(targets.some((t) => t?.includes('YOUTUBE'))).toBe(true);
    expect(targets.some((t) => t?.includes('AUDIOBOOK'))).toBe(true);
  });
});

describe('sentence breakdown card details', () => {
  test('shows rated denominator, every bucket percentage, and the 3+ new words legend row', async () => {
    const { useVocabulary } = await import('~/composables/useVocabulary');
    const { mediaComprehension } = useVocabulary();
    mediaComprehension.value = {
      a: {
        mediaPublicId: 'a',
        knownWordPct: 15.6,
        uniqueWordPct: 19.2,
        knownSentencePct: 2,
        i1SentencePct: 13,
        i2SentencePct: 16,
        i0Count: 129,
        i1Count: 717,
        i2Count: 873,
        totalRated: 5530,
      },
    };

    try {
      const wrapper = await render([title('a', { segmentCount: 5848 })]);

      expect(wrapper.get('[data-testid="media-list-rated-total"]').text()).toContain('5530');
      expect(wrapper.get('[data-testid="media-list-i0-cta"]').text()).toContain('129');
      expect(wrapper.get('[data-testid="media-list-i0-cta"]').text()).toContain('2%');
      expect(wrapper.get('[data-testid="media-list-i1-cta"]').text()).toContain('717');
      expect(wrapper.get('[data-testid="media-list-i1-cta"]').text()).toContain('13%');
      expect(wrapper.get('[data-testid="media-list-i2-cta"]').text()).toContain('873');
      expect(wrapper.get('[data-testid="media-list-i2-cta"]').text()).toContain('16%');

      const i3Plus = wrapper.get('[data-testid="media-list-i3plus-row"]');
      // 3+ is not a filter, so its row is not a button.
      expect(i3Plus.element.tagName).not.toBe('BUTTON');
      expect(i3Plus.text()).toContain('3811');
      expect(i3Plus.text()).toContain('69%');
    } finally {
      mediaComprehension.value = {};
    }
  });
});

describe('the episode page', () => {
  test('is linked from a series card', async () => {
    const wrapper = await render([title('death-note', { episodeCount: 37 })]);
    const links = wrapper.findAll('[data-testid^="media-card-episodes-"]');
    expect(links.length).toBeGreaterThan(0);
    // Episodes are listed on the title overview; /media/<slug>/episodes redirects there.
    expect(links[0]!.attributes('data-to')).toBe('/media/death-note');
  });

  test('is not offered for a film', async () => {
    const wrapper = await render([title('your-name', { airingFormat: 'MOVIE', episodeCount: 1 })]);
    expect(wrapper.findAll('[data-testid^="media-card-episodes-"]')).toHaveLength(0);
  });
});

describe('list card details', () => {
  test('audiobook covers get a square frame; anime keeps the poster', async () => {
    const wrapper = await render([title('book', { category: 'AUDIOBOOK' }), title('show')]);
    const covers = wrapper.findAll('[data-testid="media-card-cover"]');

    expect(covers.at(0)?.classes()).toContain('aspect-square');
    expect(covers.at(1)?.classes()).toContain('aspect-[2/3]');
  });

  test('characters per part, named by the kind of part', async () => {
    const wrapper = await render([
      title('book', { category: 'AUDIOBOOK', episodeCount: 9, characterCount: 122713 }),
      title('film', { episodeCount: 1, characterCount: 14438 }),
    ]);
    const perPart = wrapper.findAll('[data-testid="media-card-chars-per-part"]');

    expect(perPart).toHaveLength(1);
    expect(perPart.at(0)?.text()).toBe('mediaBrowse.stats.perChapter:13600');
  });

  test('difficulty gets its own figure, with a five-step meter', async () => {
    const wrapper = await render([title('hard', { avgDifficulty: 2500 }), title('unknown')]);
    const cells = wrapper.findAll('[data-testid="media-card-difficulty"]');

    expect(cells).toHaveLength(1);
    expect(cells.at(0)?.text()).toContain('mediaBrowse.difficulty.hard');
    expect(cells.at(0)?.findAll('.bg-orange-400')).toHaveLength(4);
  });

  test('figures the title lacks are left out, not shown as a dash', async () => {
    const wrapper = await render([title('bare'), title('full', { wordCount: 3190, characterCount: 14438 })]);
    const strips = wrapper.findAll('[data-testid="media-card-info"]');

    expect(strips.at(0)?.find('[data-testid="media-card-words"]').exists()).toBe(false);
    expect(strips.at(0)?.classes()).toContain('grid-cols-1');
    expect(strips.at(0)?.text()).not.toContain('—');
    expect(strips.at(1)?.find('[data-testid="media-card-words"]').text()).toContain('3190');
    expect(strips.at(1)?.classes()).toContain('grid-cols-3');
  });

  test('signed out, each card offers to set up coverage instead of leaving a gap', async () => {
    const wrapper = await render();

    expect(wrapper.findAll('[data-testid="media-card-coverage-setup"]')).toHaveLength(2);
  });
});
