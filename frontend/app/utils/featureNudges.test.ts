import { describe, expect, it } from 'vitest';
import type { IntentStorage } from '~/utils/authAnalytics';
import { FREE_DAILY_SMART_SEARCH_LIMIT } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import {
  CARD_HEALTH_NUDGE_MIN_EXPORTS,
  FEATURE_NUDGE_GAP_MS,
  FEATURE_NUDGE_MAX_SHOWS,
  canShowFeatureNudge,
  dismissPlusPanel,
  hasReportedPlusPanel,
  incrementExportCount,
  isPlusPanelDismissed,
  markCardHealthVisited,
  markPlusPanelReported,
  markSmartSearchUsed,
  readExportCount,
  readFeatureNudge,
  recordFeatureNudgeShown,
  rescuedThisWeek,
  shouldOfferCardHealthNudge,
  shouldOfferSmartSearchNudge,
  smartSearchAlreadyUsed,
  smartSearchDailyLimit,
  stopFeatureNudge,
  type CardHealthNudgeInput,
  type SmartSearchNudgeInput,
} from './featureNudges';

const NOW = 1_770_000_000_000;

function fakeStorage(initial: Record<string, string> = {}): IntentStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

function cardHealth(overrides: Partial<CardHealthNudgeInput> = {}): CardHealthNudgeInput {
  return {
    loggedIn: true,
    mobile: false,
    exportCount: CARD_HEALTH_NUDGE_MIN_EXPORTS,
    visited: false,
    record: null,
    now: NOW,
    budgetOpen: true,
    ...overrides,
  };
}

function smartSearch(overrides: Partial<SmartSearchNudgeInput> = {}): SmartSearchNudgeInput {
  return {
    loggedIn: true,
    matched: 4,
    alreadyUsed: false,
    noDailyCap: false,
    record: null,
    now: NOW,
    budgetOpen: true,
    ...overrides,
  };
}

describe('Card Health nudge', () => {
  it('waits until the third successful export', () => {
    expect(shouldOfferCardHealthNudge(cardHealth({ exportCount: 1 }))).toBe(false);
    expect(shouldOfferCardHealthNudge(cardHealth({ exportCount: 2 }))).toBe(false);
    expect(shouldOfferCardHealthNudge(cardHealth({ exportCount: 3 }))).toBe(true);
  });

  it('is only for a logged-in reader on a desktop browser who has not opened Card Health', () => {
    expect(shouldOfferCardHealthNudge(cardHealth({ loggedIn: false }))).toBe(false);
    expect(shouldOfferCardHealthNudge(cardHealth({ mobile: true }))).toBe(false);
    expect(shouldOfferCardHealthNudge(cardHealth({ visited: true }))).toBe(false);
    expect(shouldOfferCardHealthNudge(cardHealth({ budgetOpen: false }))).toBe(false);
  });

  it('counts exports even before the panel is allowed', () => {
    const storage = fakeStorage();

    expect(incrementExportCount(storage)).toBe(1);
    expect(incrementExportCount(storage)).toBe(2);
    expect(readExportCount(storage)).toBe(2);
  });

  it('remembers a visit', () => {
    const storage = fakeStorage();
    markCardHealthVisited(storage);

    expect(shouldOfferCardHealthNudge(cardHealth({ visited: true }))).toBe(false);
  });
});

describe('Smart Search nudge', () => {
  it('follows a successful import that actually matched words', () => {
    expect(shouldOfferSmartSearchNudge(smartSearch())).toBe(true);
    expect(shouldOfferSmartSearchNudge(smartSearch({ matched: 0 }))).toBe(false);
    expect(shouldOfferSmartSearchNudge(smartSearch({ loggedIn: false }))).toBe(false);
    expect(shouldOfferSmartSearchNudge(smartSearch({ budgetOpen: false }))).toBe(false);
  });

  it('stays quiet once Smart Search has been used, or the account has no daily cap', () => {
    expect(shouldOfferSmartSearchNudge(smartSearch({ alreadyUsed: true }))).toBe(false);
    expect(shouldOfferSmartSearchNudge(smartSearch({ noDailyCap: true }))).toBe(false);
  });

  it('treats a local flag, a used quota, or a spent quota as already used', () => {
    const storage = fakeStorage();
    expect(smartSearchAlreadyUsed(storage, { used: 0, remaining: 10, limit: 10 })).toBe(false);

    markSmartSearchUsed(storage);
    expect(smartSearchAlreadyUsed(storage, { used: 0, remaining: 10 })).toBe(true);
    expect(smartSearchAlreadyUsed(fakeStorage(), { used: 2, remaining: 8 })).toBe(true);
    expect(smartSearchAlreadyUsed(fakeStorage(), { used: 0, remaining: 0 })).toBe(true);
  });

  it('reads the daily allowance from the quota, and falls back to the shared constant', () => {
    expect(smartSearchDailyLimit({ limit: 10 })).toBe(10);
    expect(smartSearchDailyLimit({ limit: 12 })).toBe(12);
    expect(smartSearchDailyLimit(null)).toBe(FREE_DAILY_SMART_SEARCH_LIMIT);
    expect(smartSearchDailyLimit({ limit: 0 })).toBe(FREE_DAILY_SMART_SEARCH_LIMIT);
  });
});

describe('feature nudge caps', () => {
  it('stops for good when the reader answers, and does not come back after 14 days', () => {
    const storage = fakeStorage();
    const key = 'nd-ch-nudge';
    recordFeatureNudgeShown(storage, key, NOW);
    stopFeatureNudge(storage, key, NOW);

    expect(canShowFeatureNudge(readFeatureNudge(storage, key), NOW + FEATURE_NUDGE_GAP_MS)).toBe(false);
    expect(shouldOfferCardHealthNudge(cardHealth({ record: readFeatureNudge(storage, key) }))).toBe(false);
  });

  it('may repeat an unanswered show once, no sooner than 14 days, and never a third time', () => {
    const storage = fakeStorage();
    const key = 'nd-ss-nudge';
    recordFeatureNudgeShown(storage, key, NOW);
    const once = readFeatureNudge(storage, key);

    expect(canShowFeatureNudge(once, NOW + FEATURE_NUDGE_GAP_MS - 1)).toBe(false);
    expect(canShowFeatureNudge(once, NOW + FEATURE_NUDGE_GAP_MS)).toBe(true);

    recordFeatureNudgeShown(storage, key, NOW + FEATURE_NUDGE_GAP_MS);
    const twice = readFeatureNudge(storage, key);
    expect(twice?.shows).toBe(FEATURE_NUDGE_MAX_SHOWS);
    expect(canShowFeatureNudge(twice, NOW + FEATURE_NUDGE_GAP_MS * 3)).toBe(false);
  });

  it('does not let a broken record or a future timestamp silence the nudge forever', () => {
    const storage = fakeStorage({ 'nd-ch-nudge': 'not-json' });
    expect(readFeatureNudge(storage, 'nd-ch-nudge')).toBeNull();
    expect(canShowFeatureNudge({ at: NOW + 60_000, shows: 1, stopped: false }, NOW)).toBe(true);
  });

  it('numbers each show', () => {
    const storage = fakeStorage();
    expect(recordFeatureNudgeShown(storage, 'nd-ch-nudge', NOW)).toBe(1);
    expect(recordFeatureNudgeShown(storage, 'nd-ch-nudge', NOW + FEATURE_NUDGE_GAP_MS)).toBe(2);
  });
});

describe('inline Plus panels', () => {
  it('hides a dismissed panel until that quota period resets', () => {
    const storage = fakeStorage();
    expect(isPlusPanelDismissed(storage, 'card_health', '2026-12-21T00:00:00.000Z')).toBe(false);

    dismissPlusPanel(storage, 'card_health', '2026-12-21T00:00:00.000Z');
    expect(isPlusPanelDismissed(storage, 'card_health', '2026-12-21T00:00:00.000Z')).toBe(true);
    expect(isPlusPanelDismissed(storage, 'card_health', '2026-12-28T00:00:00.000Z')).toBe(false);
    expect(isPlusPanelDismissed(storage, 'smart_search', '2026-12-21T00:00:00.000Z')).toBe(false);
  });

  it('reports an exhausted quota once per period', () => {
    const session = fakeStorage();
    expect(hasReportedPlusPanel(session, 'smart_search', 'tomorrow')).toBe(false);
    markPlusPanelReported(session, 'smart_search', 'tomorrow');
    expect(hasReportedPlusPanel(session, 'smart_search', 'tomorrow')).toBe(true);
    expect(hasReportedPlusPanel(session, 'smart_search', 'day-after')).toBe(false);
  });

  it('counts rescues from the quota, and leaves the count unknown when the payload is incomplete', () => {
    expect(rescuedThisWeek({ remaining: 0, limit: 5 })).toBe(5);
    expect(rescuedThisWeek({ remaining: 2, limit: 5 })).toBe(3);
    expect(rescuedThisWeek({ remaining: null, limit: 5 })).toBeNull();
    expect(rescuedThisWeek(null)).toBeNull();
  });
});
