// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import type { EpisodeWordList } from '~/utils/episodePrep';
import { episodePlan } from '~/utils/episodePlan';
import EpisodeStudyPlan from './EpisodeStudyPlan.vue';

const fetchImpact = vi.fn();
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({ isEnabled: ref(true), hasProfile: ref(true), overview: ref({ revision: 1 }) }),
}));
const list = {
  episode: 1,
  words: [1, 2, 3].map((id) => ({ id, count: id, headword: 'word' + id, segments: ['clip' + id] })),
  unlisted: [{ id: 4, count: 4 }],
} as unknown as EpisodeWordList;
const steps = [1, 3, 2].map((wordId) => ({
  wordId,
  unlocked: wordId,
  readableAfter: wordId + 1,
  sampleSegmentId: null,
}));
const full = {
  locked: false as const,
  isSample: false,
  readable: 1,
  totalRated: 8,
  buckets: { i0: 1, i1: 3, i2: 2, i3Plus: 2 },
  learnNext: steps,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('userStore', () => ({ userId: 'me', isLoggedIn: true }));
  vi.stubGlobal('useLocalePath', () => (p: string) => p);
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('es') }));
  vi.stubGlobal('$fetch', fetchImpact);
});
const show = (extraProps: Record<string, unknown> = {}) =>
  mount(EpisodeStudyPlan, {
    props: { list, media: { publicId: 'sample' } as never, states: new Map(), base: 0, ready: true, ...extraProps },
    global: { stubs: { NuxtLink: { template: '<a><slot/></a>' }, UiBaseIcon: true } },
  });
test('preview excludes learned words, ranks by frequency and counts unlisted words in the denominator', () => {
  const rows = episodePlan(list, new Map([[2, 'learning']]), null);
  expect(rows.map((r) => r.word.id)).toEqual([3, 1]);
  expect(rows.map((r) => r.coverage)).toEqual([50, 60]);
  expect(rows[0]?.readable).toBeNull();
});
test('never claims gains for an unavailable word', () => {
  const rows = episodePlan(list, new Map([[3, 'known']]), full);
  expect(rows.map((r) => r.readable)).toEqual([2, null]);
});
test('locked episode shows preview with Plus CTA and no controls', async () => {
  fetchImpact.mockResolvedValue({ locked: true });
  const wrapper = show();
  await flushPromises();
  expect(wrapper.text()).toContain('episodePlan.upgrade');
  expect(wrapper.find('input').exists()).toBe(false);
  const emitted = wrapper.emitted('plan')?.at(-1)?.[0] as { hasImpact: boolean } | undefined;
  expect(emitted?.hasImpact).toBe(false);
  wrapper.unmount();
});
test.each([true, false])(
  'unlocked episode renders live i+0 breakdown and only exposes impact sort for Plus, sample=%s',
  async (isSample) => {
    fetchImpact.mockResolvedValue({ ...full, isSample });
    const wrapper = show();
    await flushPromises();
    if (isSample) expect(wrapper.text()).toContain('episodePlan.sample');
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.get('output').text()).toContain('13%');
    expect(wrapper.get('output').text()).toContain('(1/8)');
    const emitted = wrapper.emitted('plan')?.at(-1)?.[0] as
      | { ids: number[]; unlockedById: Record<number, number>; hasImpact: boolean }
      | undefined;
    expect(emitted?.hasImpact).toBe(!isSample);
    expect(emitted?.ids).toEqual(isSample ? [] : [1, 3, 2]);
    expect(emitted?.unlockedById).toEqual(isSample ? {} : { 1: 1, 3: 3, 2: 2 });
    wrapper.unmount();
  },
);
test('optimistically raises i+0 when a word is marked known and emits openLevel for all i+N levels', async () => {
  fetchImpact.mockResolvedValue(full);
  const wrapper = show();
  await flushPromises();
  expect(wrapper.get('output').text()).toContain('(1/8)');

  await wrapper.get('[data-testid="episode-plan-level-0"]').trigger('click');
  await wrapper.get('[data-testid="episode-plan-level-1-bar"]').trigger('click');
  await wrapper.get('[data-testid="episode-plan-level-2"]').trigger('click');
  await wrapper.get('[data-testid="episode-plan-level-3-bar"]').trigger('click');
  expect(wrapper.emitted('openLevel')).toEqual([[0], [1], [2], [3]]);

  await wrapper.setProps({ states: new Map([[3, 'known']]) });
  expect(wrapper.get('output').text()).toContain('(4/8)');
  expect(wrapper.get('output').text()).toContain('50%');
  wrapper.unmount();
});
