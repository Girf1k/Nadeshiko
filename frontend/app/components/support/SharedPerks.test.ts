// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => true }));
vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
  locale: ref('en'),
}));

import SupportSharedPerks from './SharedPerks.vue';

function render() {
  return mount(SupportSharedPerks, {
    global: {
      stubs: {
        UiBaseIcon: true,
        SupportTryIt: true,
        'i18n-t': { props: ['keypath'], template: '<span>{{ keypath }}<slot name="accent" /></span>' },
      },
    },
  });
}

const pressed = (els: { attributes: (n: string) => string | undefined }[]) =>
  els.map((e) => e.attributes('aria-pressed'));

describe('Shared perks', () => {
  test('is the #perks anchor', () => {
    expect(render().get('[data-testid="support-shared-perks"]').attributes('id')).toBe('perks');
  });

  test('Card Health swaps a difficult example for an i+1 clip and lets visitors undo it', async () => {
    const card = render().get('[data-testid="perk-card-health"]');
    expect(card.text()).toContain('support.shared.descriptions.cardHealth');
    const button = card.get('[data-testid="perk-rescue"]');
    expect(button.text()).toContain('support.shared.tryRescue');
    expect(card.text()).toContain('i+3');
    expect(card.get('img').attributes('src')).toBe('/assets/supporters/smart/blessing.webp');

    await button.trigger('click');
    expect(card.text()).toContain('それはすごい勇気ですね');
    expect(card.text()).toContain('i+1');
    expect(card.get('img').attributes('src')).toBe('/assets/supporters/smart/outstanding.webp');
    expect(button.text()).toContain('support.shared.undoRescue');

    await button.trigger('click');
    expect(card.text()).toContain('知恵と勇気を持つ者に 神の祝福あれ');
    expect(card.text()).toContain('i+3');
    expect(button.text()).toContain('support.shared.tryRescue');
  });

  test('a theme dot switches the screenshot and marks itself picked', async () => {
    const wrapper = render();

    expect(wrapper.get('[data-testid="perk-themes"]').text()).toContain('support.perks.customThemes');
    await wrapper.get('[data-testid="perk-theme-indigo"]').trigger('click');
    expect(wrapper.get('[data-testid="perk-theme-indigo"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-testid="perk-theme-shot-indigo"]').classes()).toContain('opacity-100');
    expect(wrapper.get('[data-testid="perk-theme-shot-default"]').classes()).toContain('opacity-0');
  });

  test('picking an episode marks it and every earlier one as watched', async () => {
    const wrapper = render();
    const episodes = wrapper.findAll('[data-testid="perk-episode"]');

    await episodes[4]?.trigger('click');
    expect(pressed(wrapper.findAll('[data-testid="perk-episode"]'))).toEqual([
      'true',
      'true',
      'true',
      'true',
      'true',
      'false',
    ]);
  });

  test('the grammar card lets the reader switch between combining, verb-binding, and excluding grammar', async () => {
    const wrapper = render();

    expect(wrapper.get('[data-testid="perk-grammar"]').text()).toContain('support.shared.titles.grammar');
    expect(wrapper.findAll('[data-testid="perk-grammar-include"]').map((el) => el.text())).toEqual([
      '\u301c\u306a\u304c\u3089',
      '\u301c\u305f\u3044',
    ]);

    const tabs = wrapper.findAll('[data-testid="perk-grammar-scenario"]');
    expect(tabs).toHaveLength(5);

    await tabs[1]?.trigger('click');
    expect(wrapper.findAll('[data-testid="perk-grammar-include"]').map((el) => el.text())).toEqual([
      '食べる + 〜ている',
    ]);

    await tabs[2]?.trigger('click');
    expect(wrapper.findAll('[data-testid="perk-grammar-exclude"]').map((el) => el.text())).toEqual(['〜です']);
  });

  test('the Plan to Watch switch toggles', async () => {
    const wrapper = render();
    const toggle = wrapper.get('[data-testid="perk-hide-planning"]');

    expect(toggle.attributes('aria-checked')).toBe('true');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-checked')).toBe('false');
  });

  test('one custom list is picked at a time', async () => {
    const wrapper = render();

    await wrapper.findAll('[data-testid="perk-custom-list"]')[2]?.trigger('click');
    expect(pressed(wrapper.findAll('[data-testid="perk-custom-list"]'))).toEqual(['false', 'false', 'true', 'false']);
  });

  test('a boost adds five votes and moves the request up the ranking', async () => {
    const wrapper = render();
    const order = () =>
      wrapper
        .findAll('[data-testid^="perk-request-"]')
        .filter((el) => !el.attributes('data-testid')?.endsWith('score'))
        .map((el) => el.attributes('data-testid'));

    expect(order().at(-1)).toBe('perk-request-fmab');

    const fmab = wrapper.get('[data-testid="perk-request-fmab"]');
    await fmab.get('[data-testid="perk-boost"]').trigger('click');

    expect(order()[1]).toBe('perk-request-fmab');
    expect(wrapper.get('[data-testid="perk-request-fmab"] [data-testid="perk-request-score"]').text()).toBe('11');
  });

  test('unfollowing the word hides its alert', async () => {
    const wrapper = render();
    expect(wrapper.find('[data-testid="perk-alert"]').exists()).toBe(true);

    await wrapper.get('[data-testid="perk-follow"]').trigger('click');
    expect(wrapper.find('[data-testid="perk-alert"]').exists()).toBe(false);
  });
});
