// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const wordStates = ref<Record<number, { state: string; manual: boolean }>>({});
const sessionOverrides = ref<Record<number, string | null>>({});
const loadWordState = vi.fn();
const markWord = vi.fn();

vi.stubGlobal('useVocabulary', () => ({ wordStates, sessionOverrides, loadWordState, markWord }));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));

import WordStateControl from './WordStateControl.vue';

function mountControl() {
  return mount(WordStateControl, {
    props: { wordId: 7, where: 'word-entry' },
    global: { stubs: { UiBaseIcon: true } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  wordStates.value = { 7: { state: 'unknown', manual: false } };
  sessionOverrides.value = {};
});

describe('WordStateControl', () => {
  test('loads the state, shows it and marks the word from the menu', async () => {
    const wrapper = mountControl();
    await flushPromises();
    expect(loadWordState).toHaveBeenCalledWith(7);
    expect(wrapper.get('[data-testid="word-state-button"]').attributes('aria-label')).toBe(
      'vocabulary.wordState.unknown',
    );

    await wrapper.get('[data-testid="word-state-button"]').trigger('click');
    expect(wrapper.find('[data-testid="word-state-clear"]').exists()).toBe(false);
    await wrapper.get('[data-testid="word-state-known"]').trigger('click');
    expect(markWord).toHaveBeenCalledWith(7, 'known', 'word-entry');
    expect(wrapper.emitted('changed')).toEqual([['known']]);
  });

  test('a session override wins, and a manual mark can be cleared', async () => {
    wordStates.value = { 7: { state: 'known', manual: true } };
    sessionOverrides.value = { 7: 'learning' };
    const wrapper = mountControl();
    await flushPromises();
    expect(wrapper.get('[data-testid="word-state-button"]').attributes('aria-label')).toBe(
      'vocabulary.wordState.learning',
    );

    await wrapper.get('[data-testid="word-state-button"]').trigger('click');
    await wrapper.get('[data-testid="word-state-clear"]').trigger('click');
    expect(markWord).toHaveBeenCalledWith(7, null, 'word-entry');
  });

  test('lets the reader mark a word before its state arrives', async () => {
    wordStates.value = {};
    const wrapper = mountControl();
    const button = wrapper.get('[data-testid="word-state-button"]');
    expect(button.attributes('aria-label')).toBe('vocabulary.wordsTable.markAs');
    await button.trigger('click');
    await wrapper.get('[data-testid="word-state-known"]').trigger('click');
    expect(markWord).toHaveBeenCalledWith(7, 'known', 'word-entry');
  });
});
