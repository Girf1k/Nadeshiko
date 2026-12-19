// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { defineComponent, ref } from 'vue';

// Examples mirror translation defaults. Discord install clicks need explicit analytics
// because autocapture is disabled.
const capture = vi.fn();
const locale = ref('en');
const recentMedia = ref<Record<string, unknown> | null>({ media: [] });

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale }));
vi.stubGlobal('useSiteConfig', () => ({ url: 'https://nadeshiko.test' }));
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { discordInstallUrl: 'https://discord.test/install' } }));
vi.stubGlobal('useMediaName', () => ({
  mediaName: (m: Record<string, string>) => m?.nameEn ?? '',
  language: ref('ENGLISH'),
}));
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useRequestURL', () => new URL('https://nadeshiko.test/'));
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useHead', vi.fn());
vi.stubGlobal('useSchemaOrg', vi.fn());
vi.stubGlobal('defineWebPage', (v: unknown) => v);
vi.stubGlobal('defineWebSite', (v: unknown) => v);
vi.stubGlobal('defineOrganization', (v: unknown) => v);
vi.stubGlobal('defineSearchAction', (v: unknown) => v);
vi.stubGlobal('useFetch', async () => ({
  data: recentMedia,
  pending: ref(false),
  error: ref(null),
  refresh: vi.fn(),
}));

import HomePage from './index.vue';

const media = (id: string, category = 'ANIME') => ({
  publicId: id,
  nameEn: id,
  slug: id,
  category,
  episodeCount: 12,
});

const mounted: { unmount: () => void }[] = [];

async function render() {
  const Host = defineComponent({
    components: { HomePage },
    template: '<Suspense><HomePage /></Suspense>',
  });
  const wrapper = mount(Host, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        NuxtLink: {
          props: ['to'],
          template:
            "<a :href=\"typeof to === 'string' ? to : to.path\" :data-query=\"typeof to === 'object' ? JSON.stringify(to.query) : ''\"><slot /></a>",
        },
        NuxtImg: true,
        UiBaseIcon: true,
        'i18n-t': { template: '<span><slot name="sentenceMining" /></span>' },
        MediaCountLabel: true,
        MediaCover: true,
        SearchBaseInputSegment: true,
        CommonBaseModal: true,
        LayoutSystemAnnouncementBanner: true,
      },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

const cards = (w: ReturnType<typeof mount>) => w.findAll('[data-testid="media-card"]');

beforeEach(() => {
  vi.clearAllMocks();
  locale.value = 'en';
  recentMedia.value = { media: [] };
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('the example searches', () => {
  test('an English reader is offered only the English one', async () => {
    locale.value = 'en';
    const wrapper = await render();

    expect(wrapper.text()).toContain('School');
    expect(wrapper.text()).not.toContain('Escuela');
  });

  test('and a Spanish reader only the Spanish one', async () => {
    locale.value = 'es';
    const wrapper = await render();

    expect(wrapper.text()).toContain('Escuela');
    expect(wrapper.text()).not.toContain('School');
  });

  test('but a Portuguese reader gets both', async () => {
    locale.value = 'pt-BR';
    const wrapper = await render();

    expect(wrapper.text()).toContain('School');
    expect(wrapper.text()).toContain('Escuela');
  });

  test('and a Chinese reader gets only the English one', async () => {
    locale.value = 'zh';
    const wrapper = await render();

    expect(wrapper.text()).toContain('School');
    expect(wrapper.text()).not.toContain('Escuela');
  });
});

describe('the sentence-mining reference', () => {
  test('opens the external guide safely in a new tab', async () => {
    const wrapper = await render();
    const link = wrapper.find('a[href="https://unseen-japan.com/sentence-mining-japanese-how-to/"]');

    expect(link.exists()).toBe(true);
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  });
});

describe('the recently added grid', () => {
  test('shows what the feed came back with', async () => {
    recentMedia.value = { media: [media('a'), media('b')] };

    expect(cards(await render()).map((card) => card.attributes('href'))).toEqual(['/en/media/a', '/en/media/b']);
  });

  test('an empty feed renders no cards rather than failing', async () => {
    recentMedia.value = { media: [] };

    expect(cards(await render())).toHaveLength(0);
  });

  test('and a feed that did not load at all still renders the page', async () => {
    // The grid is one section; a failed feed must not take the home page down.
    recentMedia.value = null;

    const wrapper = await render();
    expect(cards(wrapper)).toHaveLength(0);
    expect(wrapper.find('[data-testid="stats-section"]').exists()).toBe(true);
  });

  test('switches between All and per-category feeds and updates the See All link', async () => {
    recentMedia.value = {
      media: [media('all-1', 'ANIME'), media('all-2', 'YOUTUBE')],
      byCategory: {
        ANIME: [media('anime-1', 'ANIME')],
        JDRAMA: [media('drama-1', 'JDRAMA')],
        YOUTUBE: [media('yt-1', 'YOUTUBE'), media('yt-2', 'YOUTUBE')],
        AUDIOBOOK: [media('book-1', 'AUDIOBOOK')],
      },
    };

    const wrapper = await render();
    expect(wrapper.get('[data-testid="recently-added-category-ALL"]').attributes('aria-pressed')).toBe('true');
    expect(cards(wrapper).map((c) => c.get('h3').text())).toEqual(['all-1', 'all-2']);
    expect(wrapper.get('[data-testid="recently-added-see-all"]').attributes('data-query')).toBe('');

    await wrapper.get('[data-testid="recently-added-category-YOUTUBE"]').trigger('click');
    expect(wrapper.get('[data-testid="recently-added-category-YOUTUBE"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-testid="recently-added-category-ALL"]').attributes('aria-pressed')).toBe('false');
    expect(cards(wrapper).map((c) => c.get('h3').text())).toEqual(['yt-1', 'yt-2']);
    expect(wrapper.get('[data-testid="recently-added-see-all"]').attributes('data-query')).toBe(
      JSON.stringify({ category: 'YOUTUBE' }),
    );

    await wrapper.get('[data-testid="recently-added-category-AUDIOBOOK"]').trigger('click');
    expect(cards(wrapper).map((c) => c.get('h3').text())).toEqual(['book-1']);
    expect(wrapper.get('[data-testid="recently-added-see-all"]').attributes('data-query')).toBe(
      JSON.stringify({ category: 'AUDIOBOOK' }),
    );

    await wrapper.get('[data-testid="recently-added-category-ALL"]').trigger('click');
    expect(cards(wrapper).map((c) => c.get('h3').text())).toEqual(['all-1', 'all-2']);
    expect(wrapper.get('[data-testid="recently-added-see-all"]').attributes('data-query')).toBe('');
  });

  test('falls back to filtering the main feed when byCategory is absent', async () => {
    recentMedia.value = {
      media: [media('a', 'ANIME'), media('y', 'YOUTUBE')],
    };

    const wrapper = await render();
    await wrapper.get('[data-testid="recently-added-category-YOUTUBE"]').trigger('click');

    expect(cards(wrapper).map((c) => c.get('h3').text())).toEqual(['y']);
  });
});

describe('the Discord install link', () => {
  test('records the click, because autocapture would not', async () => {
    const wrapper = await render();
    const link = wrapper.findAll('a').find((a) => (a.attributes('href') ?? '').includes('discord'));
    if (!link) throw new Error('no Discord install link');

    await link.trigger('click');

    expect(capture).toHaveBeenCalledWith('discord_bot_install_clicked', expect.objectContaining({ locale: 'en' }));
  });

  test('and reports which language the copy was in', async () => {
    // The link sits in a features list whose position differs by how long the
    // surrounding text runs.
    locale.value = 'es';
    const wrapper = await render();
    const link = wrapper.findAll('a').find((a) => (a.attributes('href') ?? '').includes('discord'));

    await link!.trigger('click');

    expect(capture).toHaveBeenCalledWith('discord_bot_install_clicked', expect.objectContaining({ locale: 'es' }));
  });

  test('names the surface, so the same event can be fired elsewhere later', async () => {
    const wrapper = await render();
    const link = wrapper.findAll('a').find((a) => (a.attributes('href') ?? '').includes('discord'));

    await link!.trigger('click');

    expect(capture.mock.calls[0]![1]).toHaveProperty('surface', 'home_key_features');
  });
});
