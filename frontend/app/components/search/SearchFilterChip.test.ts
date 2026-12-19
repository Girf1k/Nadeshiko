// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import SearchFilterChip from './SearchFilterChip.vue';

const render = (props: Partial<InstanceType<typeof SearchFilterChip>['$props']> = {}) =>
  mount(SearchFilterChip, {
    props: {
      kind: 'exact',
      filterTitle: 'Exacta',
      label: '食べる',
      removeLabel: 'remove',
      editLabel: 'edit',
      ...props,
    },
    global: { stubs: { UiBaseIcon: true } },
  });

describe('search filter chip', () => {
  test('reads as one key: value block in its key’s colour', () => {
    const wrapper = render();

    expect(wrapper.text().replace(/\s+/g, '')).toBe('Exacta:食べる');
    expect(wrapper.attributes('style')).toContain('#3fa673');
  });

  test('a ruled-out point uses its localized title, struck, in Exclude’s colour', () => {
    const wrapper = render({ kind: 'grammar', negated: true, filterTitle: 'Sin gramática', label: 'から' });

    expect(wrapper.text().replace(/\s+/g, '')).toBe('Singramática:から');
    expect(wrapper.get('.line-through').text()).toBe('から');
    expect(wrapper.attributes('style')).toContain('#e5677a');
  });

  test('the chip edits and its × removes, each with its own label', async () => {
    const wrapper = render();

    await wrapper.get('[data-testid="search-chip-edit"]').trigger('click');
    await wrapper.get('[data-testid="search-chip-remove"]').trigger('click');

    expect(wrapper.get('[data-testid="search-chip-edit"]').attributes('aria-label')).toBe('edit');
    expect(wrapper.get('[data-testid="search-chip-remove"]').attributes('aria-label')).toBe('remove');
    expect(wrapper.emitted('edit')).toHaveLength(1);
    expect(wrapper.emitted('remove')).toHaveLength(1);
  });
});

describe('a chip the search did not apply', () => {
  test('shows a lock, fades, and says why', () => {
    const wrapper = render({ kind: 'grammar', label: 'から', locked: true, lockedLabel: 'not applied' });

    expect(wrapper.attributes('data-locked')).toBe('true');
    expect(wrapper.classes()).toContain('opacity-60');
    expect(wrapper.find('[data-testid="search-chip-lock"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="search-chip-edit"]').attributes('title')).toBe('not applied');
    expect(wrapper.get('[data-testid="search-chip-edit"]').attributes('aria-label')).toBe('edit. not applied');
  });
});
