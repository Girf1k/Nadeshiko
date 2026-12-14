// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import BaseIcon from './BaseIcon.vue';
import Callout from './Callout.vue';

const global = { components: { UiBaseIcon: BaseIcon } };

describe('UiCallout', () => {
  it.each([
    ['tip', 'border-green-500', 'bg-green-950'],
    ['info', 'border-sky-400', 'bg-cyan-950'],
    ['warning', 'border-amber-500', 'bg-yellow-950'],
    ['danger', 'border-red-500', 'bg-red-950'],
  ] as const)('renders %s variant with expected accent border and tinted surface', (variant, borderClass, bgClass) => {
    const wrapper = mount(Callout, {
      global,
      props: { variant, title: 'Heading' },
      slots: { default: 'Body copy' },
    });

    expect(wrapper.attributes('data-callout-variant')).toBe(variant);
    expect(wrapper.classes()).toContain(borderClass);
    expect(wrapper.classes()).toContain(bgClass);
    expect(wrapper.text()).toContain('Heading');
    expect(wrapper.text()).toContain('Body copy');
    expect(wrapper.find('svg').exists()).toBe(true);
  });

  it('renders body without a title and hides icon when icon is false', () => {
    const wrapper = mount(Callout, {
      global,
      props: { variant: 'danger', icon: false },
      slots: { default: 'Compact error message' },
    });

    expect(wrapper.text()).toBe('Compact error message');
    expect(wrapper.find('svg').exists()).toBe(false);
  });

  it('emits dismiss when dismissible close button is clicked', async () => {
    const wrapper = mount(Callout, {
      global,
      props: { variant: 'tip', dismissible: true, dismissLabel: 'Dismiss notice' },
      slots: { default: 'Saved' },
    });

    await wrapper.get('button[aria-label="Dismiss notice"]').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });
});
