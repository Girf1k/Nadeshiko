// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { reactive, ref } from 'vue';

// Admin tabs are role-gated; active-tab selection ignores locale prefixes.
// /user highlights Settings because that is its redirect target.
const isAdmin = ref(false);
const overview = ref({ counts: { leeches: 4 } });
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({ overview, loadOverview: vi.fn() }),
}));
const route = reactive({ path: '/en/user/collections', params: {}, query: {}, fullPath: '/en/user/collections' });

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (k: string) => (k === 'accountSettings.tabs.sync' ? 'Anki' : k), locale: ref('en') }),
}));
vi.mock('vue-router', () => ({ useRoute: () => route }));
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('navigateTo', vi.fn());
vi.stubGlobal('useDragScroll', () => ({ onMouseDown: vi.fn(), scrollerRef: ref(null) }));
vi.stubGlobal('userStore', () => ({
  get isAdmin() {
    return isAdmin.value;
  },
  isLoggedIn: true,
  user: { id: 'u1' },
}));

import UserShell from './user.vue';

const mounted: { unmount: () => void }[] = [];

function render(path = '/en/user/collections') {
  route.path = path;
  route.fullPath = path;
  const wrapper = mount(UserShell, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        // `class="active"` is how the shell marks the current tab; the stub has
        // to let the bound class through for that to be readable.
        NuxtLink: { props: ['to'], inheritAttrs: true, template: '<a :href="to"><slot /></a>' },
        NuxtPage: true,
        UiBaseIcon: true,
      },
    },
  });
  mounted.push(wrapper);
  return wrapper;
}

// Deduplicate targets because desktop and mobile each render the tab strip.
const tabs = (w: ReturnType<typeof render>) => [...new Set(w.findAll('nav a').map((a) => a.attributes('href') ?? ''))];
const currentTab = (w: ReturnType<typeof render>) => {
  const marked = [
    ...new Set(
      w
        .findAll('a')
        .filter((a) => a.classes().includes('active'))
        .map((a) => a.attributes('href') ?? ''),
    ),
  ];
  expect(marked.length).toBeLessThanOrEqual(1);
  return marked[0];
};

beforeEach(() => {
  isAdmin.value = false;
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

test('search matches setting labels and preserves the open section and role restrictions', async () => {
  const wrapper = render('/en/user/account');
  const input = wrapper.get('[data-testid="settings-search"]');
  await input.setValue('Mótion');
  expect(tabs(wrapper)).toEqual(['/en/user/settings']);
  expect(wrapper.get('h1').text()).toBe('accountSettings.tabs.account');
  await input.setValue('openDashboard');
  expect(tabs(wrapper)).toEqual([]);
  await input.trigger('keydown', { key: 'Escape' });
  expect(tabs(wrapper)).toContain('/en/user/account');
  await input.setValue('themeOptions');
  await input.trigger('keydown', { key: 'Enter' });
  expect(navigateTo).toHaveBeenCalledWith('/en/user/themes');
});

describe('which tabs are offered', () => {
  test('the ordinary ones, for any signed-in reader', () => {
    const wrapper = render();

    for (const path of [
      '/user/settings',
      '/user/themes',
      '/user/notifications',
      '/user/account',
      '/user/connections',
      '/user/collections',
      '/user/activity',
      '/user/media',
    ]) {
      expect(tabs(wrapper)).toContain(`/en${path}`);
    }
    expect(tabs(wrapper)).not.toContain('/en/user/mining-preferences');
    expect(tabs(wrapper)).toContain('/en/user/dictionaries');
    expect(tabs(wrapper)).toContain('/en/studio/vocabulary');
    for (const path of ['sync', 'vocabulary', 'leeches']) {
      expect(tabs(wrapper)).not.toContain(`/en/user/${path}`);
    }
  });

  test('and the developer tab, which needs no special role', () => {
    expect(tabs(render())).toContain('/en/user/developer');
  });

  test('but NOT the admin dashboard link', () => {
    const wrapper = render();

    expect(tabs(wrapper)).not.toContain('/en/admin');
  });

  test('an admin gets the admin dashboard link, after the ordinary ones', () => {
    isAdmin.value = true;
    const wrapper = render();

    const all = tabs(wrapper);
    expect(all).toContain('/en/admin');
    expect(all.indexOf('/en/admin')).toBeGreaterThan(all.indexOf('/en/user/settings'));
  });

  test('the desktop and mobile strips offer the SAME tabs', () => {
    // Desktop iterates grouped tabs; mobile iterates the combined list. Require each tab on both layouts.
    isAdmin.value = true;
    const wrapper = render();

    const counts = new Map<string, number>();
    for (const href of wrapper.findAll('a').map((a) => a.attributes('href') ?? '')) {
      counts.set(href, (counts.get(href) ?? 0) + 1);
    }
    for (const [href, n] of counts) expect(`${href}:${n}`).toBe(`${href}:2`);
  });

  test('starring and hiding share ONE tab, not two', () => {
    // Both decide which titles the media filter shows and in what order, so
    // they are one setting with two signs rather than two places to look.
    const wrapper = render();

    expect(tabs(wrapper).filter((t) => t.includes('/user/media'))).toHaveLength(1);
  });
});

describe('which tab is lit', () => {
  test('the one the child route is on', () => {
    expect(currentTab(render('/en/user/collections'))).toBe('/en/user/collections');
  });

  test('whatever language the reader is in', () => {
    expect(currentTab(render('/es/user/collections'))).toBe('/en/user/collections');
    expect(currentTab(render('/ja/user/collections'))).toBe('/en/user/collections');
  });

  test('a trailing slash does not lose it', () => {
    expect(currentTab(render('/en/user/collections/'))).toBe('/en/user/collections');
  });

  test('`/user` itself lights Settings, because that is where it lands', () => {
    expect(currentTab(render('/en/user'))).toBe('/en/user/settings');
  });
});

test('settings search finds dictionaries outside the mining group and Anki tools', async () => {
  const wrapper = render();
  const search = wrapper.get('[data-testid="settings-search"]');
  await search.setValue('Yomitan');
  expect(tabs(wrapper)).toEqual(['/en/user/dictionaries']);
  for (const name of ['Card Health', 'Leech Rescue', 'leeches']) {
    await search.setValue(name);
    expect(tabs(wrapper)).toEqual(['/en/studio/vocabulary']);
  }
  await search.setValue('Anki');
  expect(tabs(wrapper)).toEqual(['/en/studio/vocabulary']);
  await search.trigger('keydown', { key: 'Enter' });
  expect(navigateTo).toHaveBeenCalledWith('/en/studio/vocabulary');
});
