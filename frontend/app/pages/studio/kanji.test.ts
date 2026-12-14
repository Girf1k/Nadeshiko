// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { test, expect, vi } from 'vitest';
import { ref } from 'vue';
import Kanji from '~/components/kanji/ProgressPanel.vue';
vi.mock('~/stores/anki', () => ({ ankiStore: () => ({ activeProfile: { id: 'a' }, profiles: [] }) }));
vi.mock('~/components/studio/KanjiDetail.vue', () => ({
  default: { props: ['glyph'], template: '<aside>{{glyph}}</aside>' },
}));
test('switches historical snapshots and filters without making new requests', async () => {
  const grid = { familiar: '', weak: '食', learning: '月', struggling: '' };
  const api = vi.fn().mockResolvedValue({
    days: [
      { day: '2026-12-01', grid },
      { day: '2026-12-03', grid: { ...grid, weak: '', familiar: '食' } },
    ],
    index: [
      { character: '食', jlpt: 5, grade: 1, rank: 1 },
      { character: '月', jlpt: 5, grade: 1, rank: 2 },
    ],
  });
  vi.stubGlobal('$fetch', api);
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('es') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  vi.stubGlobal('userStore', () => ({ userId: 10 }));
  vi.stubGlobal('useLocalePath', () => String);
  vi.stubGlobal('useNadeshikoSdk', () => ({}));
  vi.stubGlobal('useMediaName', () => ({ mediaName: String }));
  const page = mount(Kanji, { global: { stubs: { NuxtLink: true, UiBaseIcon: true, MediaCover: true } } });
  await flushPromises();
  expect(page.find('[data-level=familiar]').text()).toBe('食');
  await page.find('input[type=range]').setValue('0');
  expect(page.find('[data-level=weak]').text()).toBe('食');
  await page.find('input[type=search]').setValue('食事');
  expect(page.findAll('.tiles button')).toHaveLength(1);
  await page.find('.tiles button').trigger('click');
  expect(page.find('aside').text()).toBe('食');
  await page.setProps({ selection: { label: 'N5', glyphs: ['食', '月'] } });
  expect(page.find('.tiles').exists()).toBe(false);
  expect(page.vm.annotations?.get('食')?.state).toBe('weak');
  expect(page.vm.annotations?.get('月')?.state).toBe('learning');
  await page.get('.pill').trigger('click');
  expect(page.vm.annotations?.size).toBe(0);
  await page.setProps({ selection: undefined });
  expect(page.find('.tiles').exists()).toBe(true);
  expect(api).toHaveBeenCalledTimes(1);
  page.unmount();
  vi.unstubAllGlobals();
});
