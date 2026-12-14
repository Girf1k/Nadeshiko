// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, reactive, ref } from 'vue';

/** The support section on the Supporters page states the tiers from the shared list, links directly to each tier's
 * Patreon checkout URL, and guides readers to link their Patreon account (or highlights their active tier). */

vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));

const getMe = vi.fn();
const openLoginModal = vi.fn();
const storeState = reactive({ isLoggedIn: false });

vi.stubGlobal('useNadeshikoSdk', () => ({ getMe }));
vi.stubGlobal('userStore', () => storeState);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('useState', (_key: string, init: () => unknown) => ref(init()));
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => true }));
vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
}));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (n: number) => String(n),
  formatUsdWhole: (n: number) => `$${n}`,
}));
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);

import { PATRON_LIMITS, SUPPORT_TIERS, tierCheckoutUrl } from '~/utils/supportTiers';
import SupportLimitsTable from './LimitsTable.vue';
import SupportSharedPerks from './SharedPerks.vue';
import SupportTiers from './Tiers.vue';

const mounted: { unmount: () => void }[] = [];

async function render() {
  const Host = defineComponent({ components: { SupportTiers }, template: '<SupportTiers />' });
  const wrapper = mount(Host, {
    global: {
      components: { SupportLimitsTable },
      stubs: {
        SupportTryIt: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        UiBaseIcon: true,
        'i18n-t': {
          props: ['keypath'],
          template: '<span>{{ keypath }}<slot name="terms" /><slot name="price" /></span>',
        },
      },
    },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  getMe.mockReset();
  openLoginModal.mockReset();
  storeState.isLoggedIn = false;
});

afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount();
});

describe('Support section', () => {
  test('is the #support anchor the footer and Settings link to', async () => {
    const section = (await render()).get('[data-testid="support-section"]');

    expect(section.attributes('id')).toBe('support');
  });

  test('lists every tier with its price and API limit', async () => {
    const wrapper = await render();
    const cards = wrapper.findAll('[data-testid="support-tier-cards"] > li');

    expect(cards).toHaveLength(SUPPORT_TIERS.length);
    SUPPORT_TIERS.forEach((tier, i) => {
      expect(cards[i]?.text()).toContain(tier.kanji);
      expect(cards[i]?.text()).toContain(`"count":"${tier.monthlyApiRequests}"`);
      expect(cards[i]?.text()).toContain('$');
    });
  });

  test('each tier states its monthly request boosts; Nadeshiko builds on Flower', async () => {
    const cards = (await render()).findAll('[data-testid="support-tier-cards"] > li');

    expect(cards[0]?.text()).toContain('support.perks.requestBoosts({"count":3})');
    expect(cards[1]?.text()).toContain('support.perks.requestBoosts({"count":5})');
    expect(cards[1]?.text()).toContain('support.perks.prioritySupport');
    expect(cards[2]?.text()).toContain('support.perks.everythingIn({"tier":"support.tiers.flower"})');
    expect(cards[2]?.text()).toContain('support.perks.requestBoosts({"count":10})');
  });

  test('lists the perks every paid tier shares once, not on each card', async () => {
    const wrapper = await render();
    const perks = mount(SupportSharedPerks, {
      global: { stubs: { UiBaseIcon: true, 'i18n-t': { props: ['keypath'], template: '<span>{{ keypath }}</span>' } } },
    });
    mounted.push(perks);
    const shared = perks.get('[data-testid="support-shared-perks"]').text();

    for (const key of ['spoilers', 'dictionaries', 'planning', 'sync', 'lists', 'boosts']) {
      expect(shared).toContain(`support.shared.titles.${key}`);
    }
    for (const card of wrapper.findAll('[data-testid="support-tier-cards"] > li')) {
      expect(card.text()).not.toContain('support.perks.customThemes');
    }
  });

  test('compares free with each tier for every limit a membership raises', async () => {
    const wrapper = await render();
    const cells = (key: string) =>
      wrapper
        .get(`[data-testid="support-limits-${key}"]`)
        .findAll('td')
        .map((td) => td.text());

    expect(cells('api')).toEqual(['10000', ...SUPPORT_TIERS.map((tier) => String(tier.monthlyApiRequests))]);
    expect(cells('boosts')).toEqual(['—', ...SUPPORT_TIERS.map((tier) => String(tier.requestBoostsPerMonth))]);

    for (const [key, free, patron] of [
      ['cardHealth', 'cardHealth.weekly({"count":5})', 'support.limits.unlimited'],
      ['grammarCombos', 'support.limits.grammarCombosFree', 'support.limits.unlimited'],
      ['dictionaries', String(PATRON_LIMITS.customDictionaries.free), String(PATRON_LIMITS.customDictionaries.patron)],
      ['openRequests', String(PATRON_LIMITS.openRequests.free), String(PATRON_LIMITS.openRequests.patron)],
      ['wordAlerts', String(PATRON_LIMITS.wordAlerts.free), 'support.limits.unlimited'],
    ]) {
      const tds = wrapper.get(`[data-testid="support-limits-${key}"]`).findAll('td');
      expect(tds).toHaveLength(2);
      expect(tds[0]?.text()).toBe(free);
      expect(tds[1]?.attributes('colspan')).toBe(String(SUPPORT_TIERS.length));
      expect(tds[1]?.text()).toContain(patron);
      expect(tds[1]?.text()).toContain('support.limits.allPaidTiers');
    }
  });

  test('links each tier card directly to its Patreon checkout URL', async () => {
    const links = (await render()).findAll('[data-testid="support-patreon-link"]');

    expect(links).toHaveLength(SUPPORT_TIERS.length);
    SUPPORT_TIERS.forEach((tier, i) => {
      expect(links[i]?.attributes('href')).toBe(tierCheckoutUrl(tier));
    });
  });

  test('the cheapest tier is the one that stands out, until the reader has a tier of their own', async () => {
    const cards = (await render()).findAll('[data-testid="support-tier-cards"] > li');

    expect(cards.map((card) => card.attributes('data-featured'))).toEqual(['true', undefined, undefined]);
    expect(cards[0]?.get('[data-testid="support-patreon-link"]').classes()).toContain('bg-brand-solid');
    expect(cards[2]?.get('[data-testid="support-patreon-link"]').classes()).not.toContain('bg-brand-solid');
    expect(cards[0]?.classes()).toContain('ring-2');

    storeState.isLoggedIn = true;
    getMe.mockResolvedValue({ quota: { limit: 30000, tier: { id: 'pro', displayName: 'Flower' } } });
    const supporterCards = (await render()).findAll('[data-testid="support-tier-cards"] > li');
    expect(supporterCards[0]?.classes()).not.toContain('ring-2');
  });

  test('each tier card carries its short description and the Discord line', async () => {
    const cards = (await render()).findAll('[data-testid="support-tier-cards"] > li');

    SUPPORT_TIERS.forEach((tier, i) => {
      expect(cards[i]?.text()).toContain(`support.tierText.${tier.key}`);
      expect(cards[i]?.text()).toContain('support.discord');
    });
  });

  test('guides signed-out readers to sign in to link Patreon', async () => {
    const wrapper = await render();

    expect(wrapper.find('[data-testid="support-active-banner"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="support-link-strip"]').exists()).toBe(true);
    await wrapper.get('[data-testid="support-link-login-cta"]').trigger('click');
    expect(openLoginModal).toHaveBeenCalledTimes(1);
  });

  test('guides signed-in free readers to Settings #connections', async () => {
    storeState.isLoggedIn = true;
    getMe.mockResolvedValue({ quota: { limit: 10000, tier: { id: 'free', displayName: 'Free' } } });

    const wrapper = await render();

    expect(wrapper.find('[data-testid="support-active-banner"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="support-link-settings-cta"]').attributes('href')).toBe('/en/user/connections');
  });

  test('highlights the active tier and hides the link strip for signed-in supporters', async () => {
    storeState.isLoggedIn = true;
    getMe.mockResolvedValue({ quota: { limit: 30000, tier: { id: 'pro', displayName: 'Flower' } } });

    const wrapper = await render();

    expect(wrapper.get('[data-testid="support-active-banner"]').text()).toContain('support.tiers.flower');
    expect(wrapper.find('[data-testid="support-link-strip"]').exists()).toBe(false);
    const cards = wrapper.findAll('[data-testid="support-tier-cards"] > li');
    expect(cards[1]?.find('[data-testid="support-current-tier-badge"]').exists()).toBe(true);
    expect(cards[0]?.find('[data-testid="support-current-tier-badge"]').exists()).toBe(false);
  });

  test('the app question points at the Terms', async () => {
    const answer = (await render()).get('[data-testid="support-faq-apps"]');

    expect(answer.get('a').attributes('href')).toBe('/en/terms-and-conditions');
  });
});
