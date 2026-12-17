// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { reactive, shallowRef } from 'vue';
import Tools from './tools.vue';

test('Tools renders the child page without repeating the site navigation', () => {
  const meta = vi.fn();
  const navigate = vi.fn();
  const route = reactive({ path: '/es/tools/card-health/' });
  vi.stubGlobal('definePageMeta', meta);
  const seo = vi.fn();
  vi.stubGlobal('useSeoMeta', seo);
  vi.stubGlobal('useI18n', () => ({ t: String }));
  vi.stubGlobal('useRoute', () => route);
  const user = reactive({ userId: 1, isLoggedIn: true });
  const openLoginModal = vi.fn();
  vi.stubGlobal('userStore', () => user);
  vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
  vi.stubGlobal('useLocalePath', () => (p: string) => `/es${p}`);
  vi.stubGlobal('navigateTo', navigate);
  vi.stubGlobal('useCardHealthSession', () => shallowRef(null));
  const page = mount(Tools, { global: { stubs: { NuxtPage: true } } });
  expect(meta.mock.calls[0]?.[0].layout).toBeUndefined();
  expect(page.find('nuxt-page-stub').exists()).toBe(true);
  expect(page.find('nav, a, button, form').exists()).toBe(false);
  const authGuard = meta.mock.calls[0]?.[0].middleware[0];
  user.isLoggedIn = false;
  authGuard(route);
  expect(openLoginModal).toHaveBeenCalledWith('mining');
  expect(navigate).toHaveBeenCalledWith('/es/', { replace: true });
  user.isLoggedIn = true;
  navigate.mockClear();
  const redirect = meta.mock.calls[0]?.[0].middleware.at(-1);
  redirect({ path: '/es/tools/', query: { q: '雨' }, hash: '#words' });
  expect(navigate).toHaveBeenCalledWith(
    { path: '/es/tools/vocabulary', query: { q: '雨' }, hash: '#words' },
    { replace: true },
  );
  navigate.mockClear();
  redirect(route);
  expect(navigate).not.toHaveBeenCalled();
  const title = seo.mock.calls[0]?.[0].title;
  expect(title()).toBe('mining.tabs.leeches · navbar.menu.tools');
  route.path = '/es/tools/vocabulary';
  expect(title()).toBe('accountSettings.tabs.vocabulary · navbar.menu.tools');
  route.path = '/es/tools/dictionaries';
  expect(title()).toBe('accountSettings.tabs.dictionaries · navbar.menu.tools');
  page.unmount();
  vi.unstubAllGlobals();
});
