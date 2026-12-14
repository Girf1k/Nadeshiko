// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import IndexPage from './IndexPage.vue';
import ProgressPanel from './ProgressPanel.vue';

vi.mock('~/stores/anki', () => ({ ankiStore: () => ({ activeProfile: { id: 'a' }, profiles: [] }) }));
vi.mock('~/components/studio/KanjiDetail.vue', () => ({
  default: { props: ['glyph'], template: '<aside>{{glyph}}</aside>' },
}));

test('progress annotates the dictionary in place only for signed-in readers', async () => {
  const route = reactive({ path: '/en/kanji', query: { q: '食' } as Record<string, string>, hash: '' });
  const user = reactive({ isLoggedIn: false, userId: null as string | null });
  const fetchGrid = vi.fn().mockResolvedValue({
    days: [{ day: '2026-12-03', grid: { familiar: '食', weak: '', learning: '', struggling: '' } }],
    index: [{ character: '食', jlpt: 5, grade: 2, rank: 1 }],
  });
  const t = (key: string) => key;
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('useRouter', () => ({ push: (to: typeof route) => Object.assign(route, to) }));
  vi.stubGlobal('useI18n', () => ({ t, locale: ref('en') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  vi.stubGlobal('userStore', () => user);
  vi.stubGlobal('useLocalePath', () => (path: string) => '/en' + path);
  vi.stubGlobal('useNadeshikoSdk', () => ({}));
  vi.stubGlobal('useMediaName', () => ({ mediaName: String }));
  vi.stubGlobal('useLoginModal', () => ({ openLoginModal: vi.fn() }));
  vi.stubGlobal('useRequestURL', () => new URL('http://localhost/en/kanji'));
  vi.stubGlobal('useSeoMeta', vi.fn());
  const dictionary = {
    by: 'jlpt',
    level: 'n5',
    groups: [{ id: 'n5', count: 1 }],
    kanji: [{ character: '食', reading: 'ショク', meaning: 'food', jlpt: 5 }],
  };
  const index = ref<typeof dictionary | undefined>(dictionary);
  vi.stubGlobal('useAsyncData', async () => ({ data: index, error: ref(null) }));
  vi.stubGlobal('$fetch', fetchGrid);
  const page = mount(
    {
      components: { IndexPage },
      template: '<Suspense><IndexPage by="jlpt" group="n5" /></Suspense>',
    },
    {
      global: {
        mocks: { $t: t },
        components: { LazyKanjiProgressPanel: ProgressPanel },
        stubs: {
          NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
          LearnLevelRow: true,
          LearnSearchBox: true,
          UiBaseIcon: true,
          MediaCover: true,
        },
      },
    },
  );
  try {
    await flushPromises();
    await page.get('[data-testid="kanji-progress"]').trigger('click');
    expect(route.query).toEqual({ q: '食', view: 'progress' });
    expect(page.text()).toContain('kanjiIndex.signIn');
    expect(fetchGrid).not.toHaveBeenCalled();
    user.userId = '10';
    user.isLoggedIn = true;
    await flushPromises();
    expect(page.get('[data-mastery="familiar"]').text()).toContain('food');
    await page.get('.kanji-index__status').trigger('click');
    expect(page.get('aside').text()).toBe('食');
    await page.get('[data-testid="kanji-overview"]').trigger('click');
    expect(page.get('.tiles').text()).toContain('食');
    expect(page.find('.kanji-index__grid').exists()).toBe(false);
    await page.get('[data-testid="kanji-overview"]').trigger('click');
    expect(fetchGrid).toHaveBeenCalledTimes(1);
    user.isLoggedIn = false;
    await flushPromises();
    expect(page.find('[data-mastery]').exists()).toBe(false);
    await page.get('[data-testid="kanji-explore"]').trigger('click');
    expect(route.query).toEqual({ q: '食' });
    expect(page.get('[data-testid="kanji-index-tile"]').text()).toContain('food');

    // The full map can render even while the public dictionary is pending.
    index.value = undefined;
    user.isLoggedIn = true;
    route.query = { view: 'progress' };
    await flushPromises();
    expect(page.get('h1').text()).toBe('myKanji.title');
    expect(page.get('.group-box .tiles button').text()).toBe('食');
    index.value = dictionary;
    await flushPromises();
    expect(fetchGrid).toHaveBeenCalledTimes(2);
    expect(page.find('.kanji-index__grid').exists()).toBe(false);
    await page.get('[data-testid="kanji-overview"]').trigger('click');
    expect(page.get('[data-mastery="familiar"]').text()).toContain('food');
    await page.get('[data-testid="kanji-overview"]').trigger('click');
    await page.get('[data-testid="kanji-explore"]').trigger('click');
    expect(route.query).toEqual({});
    expect(page.find('.group-box').exists()).toBe(false);
  } finally {
    page.unmount();
    vi.unstubAllGlobals();
  }
});
