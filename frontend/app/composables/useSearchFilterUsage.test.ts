import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, type Ref } from 'vue';

const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key) as Ref<T>;
});

const { useSearchFilterUsage } = await import('./useSearchFilterUsage');

beforeEach(() => states.clear());

describe('useSearchFilterUsage', () => {
  test('hands the bar’s usage to the next search once, split by where each key came from', () => {
    useSearchFilterUsage().record({
      keys: ['exact', 'grammar', '-grammar'],
      sources: { exact: 'menu', grammar: 'typed', '-grammar': 'menu' },
    });

    expect(useSearchFilterUsage().consume()).toEqual({
      filter_keys: ['exact', 'grammar', '-grammar'],
      filter_keys_menu: ['exact', '-grammar'],
      filter_keys_typed: ['grammar'],
      filter_keys_pasted: [],
    });
    expect(useSearchFilterUsage().consume()).toEqual({});
  });

  test('a search without chips reports nothing', () => {
    useSearchFilterUsage().record({ keys: [], sources: {} });
    expect(useSearchFilterUsage().consume()).toEqual({});
    useSearchFilterUsage().record(null);
    expect(useSearchFilterUsage().consume()).toEqual({});
  });
});
