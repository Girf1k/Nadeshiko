// @vitest-environment happy-dom
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';

const state = new Map<string, ReturnType<typeof ref>>();
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!state.has(key)) state.set(key, ref(init()));
  return state.get(key);
});

import { useAddQuickAction, _resetAddQuickActionRestoreForTest } from './useAddQuickAction';

beforeEach(() => {
  state.clear();
  localStorage.clear();
  _resetAddQuickActionRestoreForTest();
});

describe('useAddQuickAction', () => {
  test('defaults to menu', () => {
    const { quickAction } = useAddQuickAction();
    expect(quickAction.value).toBe('menu');
  });

  test('persists selection in localStorage and restores it', () => {
    const first = useAddQuickAction();
    first.setQuickAction('anki-last');
    expect(first.quickAction.value).toBe('anki-last');
    expect(localStorage.getItem('nd-add-quick-action')).toBe('anki-last');

    state.clear();
    _resetAddQuickActionRestoreForTest();

    const second = useAddQuickAction();
    second.restoreQuickAction();
    expect(second.quickAction.value).toBe('anki-last');
  });

  test('clears localStorage when reset to menu', () => {
    const { setQuickAction } = useAddQuickAction();
    setQuickAction('anki-search');
    expect(localStorage.getItem('nd-add-quick-action')).toBe('anki-search');

    setQuickAction('menu');
    expect(localStorage.getItem('nd-add-quick-action')).toBeNull();
  });

  test('ignores invalid values in localStorage', () => {
    localStorage.setItem('nd-add-quick-action', 'not-a-valid-action');
    const { quickAction, restoreQuickAction } = useAddQuickAction();
    restoreQuickAction();
    expect(quickAction.value).toBe('menu');
  });
});
