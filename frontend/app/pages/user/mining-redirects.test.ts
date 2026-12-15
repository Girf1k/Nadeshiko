// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';

const navigateTo = vi.fn((path: string, _options?: Record<string, unknown>) => path);
type Route = { path: string; query: Record<string, string>; hash: string };
let redirect: (to: Route) => unknown;
let signedIn = true;

vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('userStore', () => ({ isLoggedIn: signedIn }));
vi.stubGlobal('useLocalePath', () => (p: string) => `/es${p}`);
vi.stubGlobal('defineNuxtRouteMiddleware', (fn: unknown) => fn);
vi.stubGlobal('definePageMeta', (meta: { middleware: typeof redirect }) => {
  redirect = meta.middleware;
});

import MiningRedirect from '../mining/[...slug].vue';
import Vocabulary from './vocabulary.vue';
import Anki from './sync.vue';
import Health from './leeches.vue';
import Dictionaries from './dictionaries.vue';
import Collections from './collections.vue';
import MiningIndex from '../mining/index.vue';

beforeEach(() => {
  vi.clearAllMocks();
  signedIn = true;
});

describe('legacy mining bookmarks', () => {
  test.each([
    ['', 'tools/vocabulary'],
    ['/vocabulary', 'tools/vocabulary'],
    ['/leeches/', 'tools/card-health'],
    ['/anki', 'tools/anki'],
    ['/preferences', 'user/mining-preferences'],
    ['/dictionaries', 'tools/dictionaries'],
    ['/unknown', 'tools/vocabulary'],
  ])('preserves locale, query and hash for /mining%s', (suffix, target) => {
    const wrapper = mount(suffix ? MiningRedirect : MiningIndex);
    const query = { deck: 'Japanese' };
    redirect({ path: `/es/mining${suffix}`, query, hash: '#fields' });
    expect(navigateTo).toHaveBeenCalledWith({ path: `/es/${target}`, query, hash: '#fields' }, { replace: true });
    wrapper.unmount();
  });

  test('guests keep the intro until login', () => {
    signedIn = false;
    const wrapper = mount(MiningRedirect);
    redirect({ path: '/es/mining/leeches', query: {}, hash: '' });
    expect(navigateTo).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});

test.each([
  [Vocabulary, 'vocabulary'],
  [Anki, 'anki'],
  [Health, 'card-health'],
  [Dictionaries, 'dictionaries'],
  [Collections, 'collections'],
] as const)('redirects old settings to Tools with the original query and hash %s', (page, target) => {
  const wrapper = mount(page);
  const query = { tab: 'preferences' };
  redirect({ path: '/es/user', query, hash: '#section' });
  expect(navigateTo).toHaveBeenCalledWith({ path: `/es/tools/${target}`, query, hash: '#section' }, { replace: true });
  wrapper.unmount();
});
