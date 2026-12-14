// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, reactive } from 'vue';
import { NUDGE_QUIET_KEY } from '~/utils/signupNudges';

const user = reactive({ isLoggedIn: false });
const capture = vi.fn();
const setPreferredLocale = vi.fn();
const setLocale = vi.fn();
const locale = ref('en');
const { raiseNudgePanel, openNudgePanels } = vi.hoisted(() => ({
  raiseNudgePanel: vi.fn(),
  openNudgePanels: { value: 0 },
}));

vi.mock('./useNudgePanel', () => ({
  raiseNudgePanel: (...args: unknown[]) => raiseNudgePanel(...args),
  openNudgePanels,
}));

vi.stubGlobal('userStore', () => user);
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('useLocalePreference', () => ({ setPreferredLocale }));
vi.stubGlobal('useNuxtApp', () => ({ $i18n: { locale, setLocale } }));

import { useSpanishLocaleNudge } from './useSpanishLocaleNudge';

function setLanguages(languages: string[]) {
  Object.defineProperty(window.navigator, 'languages', { value: languages, configurable: true });
}

beforeEach(() => {
  vi.clearAllMocks();
  user.isLoggedIn = false;
  locale.value = 'en';
  openNudgePanels.value = 0;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  setLanguages(['es-ES', 'en']);
});

describe('the Spanish offer and the shared budget', () => {
  test('shows, and spends the budget, for a Spanish browser on English', () => {
    useSpanishLocaleNudge().offerSpanishIfWanted();

    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith('locale_nudge_shown', { from: 'en', to: 'es' });
    expect(localStorage.getItem(NUDGE_QUIET_KEY)).toBeTruthy();
    expect(sessionStorage.getItem('nd-nudge-session')).toBe('1');
  });

  test('does not show while another nudge is open or this tab already saw one', () => {
    openNudgePanels.value = 1;
    useSpanishLocaleNudge().offerSpanishIfWanted();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
    expect(localStorage.getItem('nd-es-nudge-dismissed')).toBeNull();

    openNudgePanels.value = 0;
    sessionStorage.setItem('nd-nudge-session', '1');
    useSpanishLocaleNudge().offerSpanishIfWanted();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('keeps the 48 hour quiet for anonymous readers and a week for signed-in ones', () => {
    localStorage.setItem(NUDGE_QUIET_KEY, String(Date.now() - 3 * 24 * 60 * 60 * 1000));
    useSpanishLocaleNudge().offerSpanishIfWanted();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);

    localStorage.clear();
    sessionStorage.clear();
    user.isLoggedIn = true;
    localStorage.setItem(NUDGE_QUIET_KEY, String(Date.now() - 3 * 24 * 60 * 60 * 1000));
    useSpanishLocaleNudge().offerSpanishIfWanted();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);
  });

  test('does not spend the budget when the offer itself does not apply', () => {
    setLanguages(['en-US']);
    useSpanishLocaleNudge().offerSpanishIfWanted();

    expect(raiseNudgePanel).not.toHaveBeenCalled();
    expect(localStorage.getItem(NUDGE_QUIET_KEY)).toBeNull();
    expect(sessionStorage.getItem('nd-nudge-session')).toBeNull();
  });
});
