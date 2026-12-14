// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { reactive, ref } from 'vue';

const isLoggedIn = ref(false);
const openLoginModal = vi.fn();
const navigateTo = vi.fn();
const route = reactive({ path: '/en/mining', params: {}, query: {}, hash: '' });

vi.mock('vue-router', () => ({ useRoute: () => route }));
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
}));

import MiningShell from './mining.vue';

const mounted: { unmount: () => void }[] = [];

function render(path = '/en/mining') {
  route.path = path;
  const wrapper = mount(MiningShell);
  mounted.push(wrapper);
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  isLoggedIn.value = false;
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('legacy /mining entry', () => {
  test('opens the login modal and redirects home for signed-out visitors', () => {
    render('/en/mining');
    expect(openLoginModal).toHaveBeenCalledWith('mining');
    expect(navigateTo).toHaveBeenCalledWith('/en/', { replace: true });
  });

  test('redirects signed-in visitors straight to the matching Studio destination', () => {
    isLoggedIn.value = true;
    render('/es/mining/leeches');
    expect(openLoginModal).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith(expect.objectContaining({ path: '/en/studio/card-health' }), {
      replace: true,
    });
  });
});
