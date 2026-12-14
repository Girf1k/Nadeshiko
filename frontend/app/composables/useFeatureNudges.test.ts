// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, test, vi } from 'vitest';
import { ref, reactive } from 'vue';
import { NUDGE_AFTER_SUCCESS_MS } from '~/utils/featureNudges';

/**
 * Browser timing on top of the pure rules: wait out the success toast, then raise one panel.
 */
const user = reactive({ isLoggedIn: true });
const capture = vi.fn();
const navigateTo = vi.fn();
const setComprehensionFilter = vi.fn();
const overview = ref<{
  access: { unlimited: boolean };
  quota: { used: number; remaining: number; limit: number; resetAtUtc: string } | null;
} | null>(null);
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
vi.stubGlobal('navigateTo', (...args: unknown[]) => navigateTo(...args));
vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
vi.stubGlobal('useVocabulary', () => ({ overview, setComprehensionFilter }));
vi.stubGlobal('useNuxtApp', () => ({
  $i18n: {
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  },
  runWithContext: (fn: () => void) => fn(),
}));

import { useFeatureNudges } from './useFeatureNudges';

const NOW = new Date('2026-08-31T12:00:00Z');
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148';

function setUserAgent(userAgent: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
}

const panel = () =>
  raiseNudgePanel.mock.calls.at(-1)?.[0] as
    | { title: string; message: string; onAction: () => void; onDismiss: () => void }
    | undefined;

function exportCard() {
  useFeatureNudges().afterAnkiExport();
  vi.advanceTimersByTime(NUDGE_AFTER_SUCCESS_MS);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  openNudgePanels.value = 0;
  user.isLoggedIn = true;
  localStorage.clear();
  sessionStorage.clear();
  setUserAgent(DESKTOP);
  overview.value = {
    access: { unlimited: false },
    quota: { used: 0, remaining: 10, limit: 10, resetAtUtc: '2026-09-01T00:00:00.000Z' },
  };
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('Card Health after an Anki export', () => {
  test('asks on the third successful export, once the success toast has had a moment', () => {
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    exportCard();

    expect(panel()?.title).toBe('featureNudge.cardHealth.title');
    expect(capture).toHaveBeenCalledWith('card_health_nudge_shown', { export_count: 3, ask_number: 1 });
  });

  test('does not ask a signed-out reader or a phone', () => {
    user.isLoggedIn = false;
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    user.isLoggedIn = true;
    setUserAgent(PHONE);
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('does not ask someone who has already opened Card Health', () => {
    localStorage.setItem('nd-ch-visited', '1');
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('the call to action opens Card Health and is not asked again', () => {
    exportCard();
    exportCard();
    exportCard();
    panel()?.onAction();

    expect(capture).toHaveBeenCalledWith('card_health_nudge_clicked', { export_count: 3, ask_number: 1 });
    expect(navigateTo).toHaveBeenCalledWith({
      path: '/en/studio/card-health',
      query: { from: 'anki_export_nudge' },
    });

    raiseNudgePanel.mockClear();
    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000));
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('Not now ends the campaign', () => {
    exportCard();
    exportCard();
    exportCard();
    panel()?.onDismiss();

    expect(capture).toHaveBeenCalledWith('card_health_nudge_dismissed', { export_count: 3, ask_number: 1 });

    raiseNudgePanel.mockClear();
    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000));
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('an unanswered show can repeat once, two weeks and a new visit later', () => {
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);

    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 15 * 24 * 60 * 60 * 1000));
    exportCard();

    expect(raiseNudgePanel).toHaveBeenCalledTimes(2);
    expect(capture).toHaveBeenLastCalledWith('card_health_nudge_shown', { export_count: 4, ask_number: 2 });
  });

  test('waits while another nudge is open, and only one nudge per tab', () => {
    openNudgePanels.value = 1;
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    openNudgePanels.value = 0;
    exportCard();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);

    raiseNudgePanel.mockClear();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });
});

describe('Smart Search after an Anki vocabulary import', () => {
  function importWords(matched = 4) {
    useFeatureNudges().afterVocabImport(matched);
    vi.advanceTimersByTime(NUDGE_AFTER_SUCCESS_MS);
  }

  test('offers i+1 and quotes the account quota, not a hardcoded 10', () => {
    overview.value = {
      access: { unlimited: false },
      quota: { used: 0, remaining: 12, limit: 12, resetAtUtc: '' },
    };

    importWords();

    expect(panel()?.title).toBe('featureNudge.smartSearch.title');
    expect(panel()?.message).toContain('"count":12');
    expect(capture).toHaveBeenCalledWith('smart_search_nudge_shown', { ask_number: 1 });
  });

  test('opens search with i+1 on', () => {
    importWords();
    panel()?.onAction();

    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(navigateTo).toHaveBeenCalledWith('/en/search');
    expect(capture).toHaveBeenCalledWith('smart_search_nudge_clicked', { ask_number: 1 });
  });

  test('Not now is recorded and ends it', () => {
    importWords();
    panel()?.onDismiss();
    expect(capture).toHaveBeenCalledWith('smart_search_nudge_dismissed', { ask_number: 1 });

    raiseNudgePanel.mockClear();
    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000));
    importWords();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('skips an empty import, a reader who already searched, and unlimited accounts', () => {
    importWords(0);
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    localStorage.setItem('nd-ss-used', '1');
    importWords();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    localStorage.clear();
    overview.value = { access: { unlimited: true }, quota: null };
    importWords();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });
});
