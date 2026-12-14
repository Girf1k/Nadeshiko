// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { ref } from 'vue';
import Preferences from './VocabularyPreferences.vue';
const setDerivationGroup = vi.fn();
const working = ref(false);
const loadOverview = vi.fn();
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview: ref({
      derivationGroups: [
        { key: 'honorific', base: '茶', derived: 'お茶', enabled: true, byDefault: true },
        { key: 'potential', base: '読む', derived: '読める', enabled: false, byDefault: false },
      ],
    }),
    loading: ref(false),
    working,
    loadOverview,
    setDerivationGroup,
  }),
}));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
test('shows both groups of forms and enables an optional rule', async () => {
  const wrapper = mount(Preferences);
  await flushPromises();
  expect(wrapper.text()).toContain('茶 → お茶');
  expect(wrapper.findAll('[role="switch"]')).toHaveLength(2);
  await wrapper.get('[aria-checked="false"]').trigger('click');
  expect(setDerivationGroup).toHaveBeenCalledWith('potential', true);
  wrapper.unmount();
});
