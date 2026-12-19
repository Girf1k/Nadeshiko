// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import CardHealthSummary from './CardHealthSummary.vue';
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
test('both the bar and label navigate to each summary group', async () => {
  const page = mount(CardHealthSummary, {
    props: { overview: { total: 100, attention: 9, cleanup: 24, rescued: 10, healthy: 57, issues: [] } },
  });
  for (const [key, target] of [
    ['attention', 'cards'],
    ['cleanup', 'issues'],
    ['rescued', 'rescued'],
    ['healthy', 'all'],
  ]) {
    for (const prefix of ['overview-', 'overview-bar-']) {
      await page.get('[data-testid="' + prefix + key + '"]').trigger('click');
      expect(page.emitted('select')?.at(-1)).toEqual([target]);
    }
  }
  page.unmount();
});
