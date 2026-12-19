// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const locale = ref('en');
vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
  locale,
}));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => true }));

import SmartSearch from './SmartSearch.vue';

function mountSection() {
  return mount(SmartSearch, {
    global: {
      stubs: {
        'i18n-t': { props: ['keypath'], template: '<h2>{{ keypath }}<slot name="accent" /></h2>' },
      },
    },
  });
}

type Wrapper = ReturnType<typeof mountSection>;
const rows = (wrapper: Wrapper) => wrapper.findAll('[data-testid="support-smart-search-sentence"]');
const marks = (row: ReturnType<typeof rows>[number]) => row.findAll('.demo-new').map((el) => el.text());

const levelButton = (wrapper: Wrapper, lvl: number | 'all') =>
  wrapper.get(`[data-testid="support-smart-search-level-${lvl}"]`);
const counts = (wrapper: Wrapper) =>
  wrapper.findAll('[data-testid="support-smart-search-count"]').map((el) => Number(el.text()));
const frameOk = (row: ReturnType<typeof rows>[number]) =>
  expect(row.get('[data-testid="support-smart-search-frame"]').attributes('src')).toMatch(
    /^\/assets\/supporters\/smart\/\w+\.webp$/,
  );

describe('SupportSmartSearch', () => {
  test('rests on the finished search for 今日, with no price and no button out', async () => {
    const wrapper = mountSection();
    await flushPromises();

    expect(wrapper.text()).toContain('support.smartSearch.body');
    expect(wrapper.get('[data-testid="support-smart-search-query"]').text()).toBe('今日');
    expect(wrapper.get('[data-testid="support-smart-search-word-0"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('a').exists()).toBe(false);
    expect(wrapper.html()).not.toMatch(/\$\d|seed|smartSearch\.free/i);
    expect(capture).not.toHaveBeenCalledWith('smart_search_paywall_shown', expect.anything());
  });

  test('the filter has every level with the real counts, "All" adding them up', async () => {
    const wrapper = mountSection();
    await flushPromises();

    expect(counts(wrapper)).toEqual([314, 161, 118, 28, 7]);
    expect(levelButton(wrapper, 'all').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[data-testid="support-smart-search-caption"]').exists()).toBe(false);
    expect(rows(wrapper)).toHaveLength(3);

    await wrapper.get('[data-testid="support-smart-search-word-1"]').trigger('click');
    expect(wrapper.get('[data-testid="support-smart-search-query"]').text()).toBe('勇気');
    expect(counts(wrapper)).toEqual([13, 4, 7, 2]);
  });

  test('on i+0 a known word gives sentences with no new word at all', async () => {
    const wrapper = mountSection();
    await flushPromises();

    await levelButton(wrapper, 0).trigger('click');
    expect(levelButton(wrapper, 0).attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('[data-testid="support-smart-search-caption"]').text()).toBe('support.smartSearch.newWords.l0');
    expect(wrapper.text()).toContain('support.smartSearch.sentences({"count":161})');
    expect(rows(wrapper)).toHaveLength(3);
    for (const row of rows(wrapper)) {
      expect(marks(row)).toEqual([]);
      expect(row.text()).toContain('今日');
      expect(row.text()).toContain('i+0');
      frameOk(row);
    }
  });

  test('for a known word, every level shows three sentences marking exactly that many other words', async () => {
    const wrapper = mountSection();
    await flushPromises();

    for (const lvl of [1, 2, 3]) {
      await levelButton(wrapper, lvl).trigger('click');
      expect(rows(wrapper)).toHaveLength(3);
      expect(wrapper.get('[data-testid="support-smart-search-caption"]').text()).toBe(
        `support.smartSearch.newWords.l${lvl}`,
      );
      expect(rows(wrapper).length).toBeGreaterThan(0);
      for (const row of rows(wrapper)) {
        expect(marks(row)).toHaveLength(lvl);
        expect(marks(row).some((mark) => mark.includes('今日'))).toBe(false);
        expect(row.text()).toContain(`i+${lvl}`);
        frameOk(row);
      }
    }
  });

  test('on i+1 the unknown word looked up is the only new word in each sentence', async () => {
    const wrapper = mountSection();
    await flushPromises();

    await wrapper.get('[data-testid="support-smart-search-word-1"]').trigger('click');
    await levelButton(wrapper, 1).trigger('click');
    expect(wrapper.get('[data-testid="support-smart-search-caption"]').text()).toBe(
      'support.smartSearch.except.l1({"word":"勇気"})',
    );
    expect(wrapper.text()).toContain('support.smartSearch.sentences({"count":4})');
    expect(rows(wrapper)).toHaveLength(3);
    for (const row of rows(wrapper)) expect(marks(row)).toEqual(['勇気']);
  });

  test('every level offered has sentences; an unknown word offers no i+0', async () => {
    const wrapper = mountSection();
    await flushPromises();

    for (const word of [0, 1]) {
      await wrapper.get(`[data-testid="support-smart-search-word-${word}"]`).trigger('click');
      for (const button of wrapper.findAll('[data-testid^="support-smart-search-level-"]')) {
        await button.trigger('click');
        expect(rows(wrapper).length).toBeGreaterThan(0);
      }
    }
    expect(wrapper.find('[data-testid="support-smart-search-level-0"]').exists()).toBe(false);
  });

  test('an unknown word is among the new words on every level', async () => {
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.get('[data-testid="support-smart-search-word-1"]').trigger('click');

    for (const lvl of [1, 2, 3]) {
      await levelButton(wrapper, lvl).trigger('click');
      expect(rows(wrapper).length).toBeGreaterThan(0);
      for (const row of rows(wrapper)) {
        expect(marks(row)).toHaveLength(lvl);
        expect(marks(row).some((mark) => mark.includes('勇気'))).toBe(true);
        frameOk(row);
      }
    }
  });

  test('glosses each sentence, but not in Japanese, where the gloss would repeat the line', async () => {
    const wrapper = mountSection();
    await flushPromises();
    for (const row of rows(wrapper)) {
      expect(row.get('[data-testid="support-smart-search-gloss"]').text()).toMatch(/^support\.smartSearch\.demo\.\w+$/);
    }

    locale.value = 'ja';
    try {
      const ja = mountSection();
      await flushPromises();
      expect(rows(ja)).toHaveLength(3);
      for (const row of rows(ja)) {
        expect(row.find('[data-testid="support-smart-search-gloss"]').exists()).toBe(false);
        expect(row.text()).not.toContain('support.smartSearch.demo.');
        expect(row.text()).not.toContain('·');
        expect(row.text()).toMatch(/Bocchi the Rock!|Cyberpunk|Hinamatsuri|Death Note|Suzume|17\.3/);
      }
    } finally {
      locale.value = 'en';
    }
  });
});
