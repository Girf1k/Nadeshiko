// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const overview = ref<any>(null);
const capture = vi.fn();

vi.mock('~/composables/useVocabulary', () => ({ useVocabulary: () => ({ overview }) }));
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));
vi.stubGlobal('useFormat', () => ({ formatUsdWhole: (n: number) => `$${n}` }));
vi.stubGlobal('useLocalePath', () => (p: string) => p);
vi.stubGlobal('usePostHog', () => ({ capture }));

import SmartSearchQuota from './SmartSearchQuota.vue';

const render = () =>
  mount(SmartSearchQuota, {
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  });

beforeEach(() => {
  capture.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  overview.value = { access: { unlimited: false }, quota: { used: 3, remaining: 7, limit: 10, resetAtUtc: '' } };
});

describe('Smart search quota notice', () => {
  test('tells a free reader how many searches are left and links to the tiers with the price', async () => {
    const notice = render().get('[data-testid="smart-search-quota"]');

    expect(notice.attributes('href')).toBe('/plus#support');
    expect(notice.text()).toContain('comprehensionFilter.freeRemaining {"count":7}');
    expect(notice.text()).toContain('comprehensionFilter.paywall.price {"price":"$5"}');
    expect(notice.classes()).not.toContain('border-brand/40');

    await notice.trigger('click');
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_cta_clicked', { source: 'results', remaining: 7 });
    expect(capture).not.toHaveBeenCalledWith('plus_cta_shown', expect.anything());
    expect(capture).not.toHaveBeenCalledWith('smart_search_paywall_shown', expect.anything());
  });

  test('turns to the brand colour on the last few', () => {
    overview.value.quota.remaining = 2;

    expect(render().get('[data-testid="smart-search-quota"]').classes()).toContain('border-brand/40');
  });

  test('never shows for supporters, admins or before the overview loads', () => {
    overview.value = { access: { unlimited: true }, quota: null };
    expect(render().find('[data-testid="smart-search-quota"]').exists()).toBe(false);

    overview.value = null;
    expect(render().find('[data-testid="smart-search-quota"]').exists()).toBe(false);
  });

  test('replaces the counter with an inline Plus panel once today is used up', async () => {
    overview.value = {
      access: { unlimited: false },
      quota: { used: 10, remaining: 0, limit: 10, resetAtUtc: '2026-12-15T00:00:00.000Z' },
    };
    const wrapper = render();
    const panel = wrapper.get('[data-testid="smart-search-limit-panel"]');

    expect(wrapper.find('[data-testid="smart-search-quota"]').exists()).toBe(false);
    expect(panel.text()).toContain('plusLimit.smartSearch.title {"n":10}');
    expect(panel.text()).toContain('plusLimit.smartSearch.body {"price":"$5"}');
    expect(panel.get('[data-testid="smart-search-limit-cta"]').attributes('href')).toBe('/plus');
    expect(capture).toHaveBeenCalledWith('plus_cta_shown', {
      placement: 'smart_search_quota',
      feature: 'smart_search',
    });
    expect(capture).toHaveBeenCalledWith('smart_search_paywall_shown', { source: 'quota-exhausted', level: null });
    expect(capture).toHaveBeenCalledWith('smart_search_limit_reached', { level: null, remaining: 0 });

    await panel.get('[data-testid="smart-search-limit-cta"]').trigger('click');
    expect(capture).toHaveBeenCalledWith('plus_cta_clicked', {
      placement: 'smart_search_quota',
      feature: 'smart_search',
    });

    capture.mockClear();
    await panel.get('button').trigger('click');
    expect(wrapper.find('[data-testid="smart-search-limit-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="smart-search-quota"]').exists()).toBe(true);

    const again = render();
    expect(again.find('[data-testid="smart-search-limit-panel"]').exists()).toBe(false);
    expect(capture).not.toHaveBeenCalledWith('smart_search_limit_reached', expect.anything());
  });
});
