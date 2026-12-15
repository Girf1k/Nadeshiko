// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';
import type { AddQuickAction } from '~/composables/useAddQuickAction';

const quickAction = ref<AddQuickAction>('menu');
const setQuickAction = vi.fn((next: AddQuickAction) => {
  quickAction.value = next;
});
const capture = vi.fn();

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k }));
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useAddQuickAction', () => ({
  quickAction,
  setQuickAction,
  restoreQuickAction: vi.fn(),
}));

import ModalAddQuickAction from './ModalAddQuickAction.vue';

function render(open = true) {
  return mount(ModalAddQuickAction, {
    props: { open },
    global: {
      stubs: {
        CommonBaseModal: {
          props: ['open'],
          template: '<div v-if="open" data-testid="modal-shell"><slot /></div>',
        },
        UiBaseIcon: true,
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  quickAction.value = 'menu';
});

describe('ModalAddQuickAction', () => {
  test('saves the chosen option and closes', async () => {
    const wrapper = render(true);

    await wrapper.find('[data-testid="quick-action-option-anki-last"] input').setValue(true);
    await wrapper.find('[data-testid="quick-action-save"]').trigger('click');

    expect(setQuickAction).toHaveBeenCalledWith('anki-last');
    expect(capture).toHaveBeenCalledWith('add_quick_action_changed', { action: 'anki-last' });
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  test('cancel discards draft selection without saving', async () => {
    const wrapper = render(true);

    await wrapper.find('[data-testid="quick-action-option-anki-search"] input').setValue(true);
    await wrapper.find('[data-testid="quick-action-cancel"]').trigger('click');

    expect(setQuickAction).not.toHaveBeenCalled();
    expect(wrapper.emitted('close')).toHaveLength(1);
  });
});
