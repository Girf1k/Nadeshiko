import { describe, expect, it } from 'vitest';
import type { IntentStorage } from '~/utils/authAnalytics';
import { NUDGE_QUIET_KEY, NUDGE_QUIET_MS } from '~/utils/signupNudges';
import {
  LOGGED_IN_NUDGE_QUIET_MS,
  NUDGE_SESSION_KEY,
  canRaiseNudge,
  isGlobalQuietOver,
  isNudgeSessionSpent,
  nudgeQuietMs,
  recordGlobalNudge,
} from './nudgeBudget';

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

const hostileStorage: IntentStorage = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('denied');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

function input(overrides: Partial<Parameters<typeof canRaiseNudge>[0]> = {}): Parameters<typeof canRaiseNudge>[0] {
  return {
    now: NOW,
    loggedIn: false,
    openPanels: 0,
    storage: fakeStorage(),
    session: fakeStorage(),
    ...overrides,
  };
}

describe('canRaiseNudge', () => {
  it('allows the first nudge of a visit', () => {
    expect(canRaiseNudge(input())).toBe(true);
  });

  it('refuses while another panel is open', () => {
    expect(canRaiseNudge(input({ openPanels: 1 }))).toBe(false);
  });

  it('allows only one nudge per browser session', () => {
    const session = fakeStorage();
    const storage = fakeStorage();
    recordGlobalNudge(storage, session, NOW);

    expect(isNudgeSessionSpent(session)).toBe(true);
    expect(canRaiseNudge(input({ storage, session, now: NOW + LOGGED_IN_NUDGE_QUIET_MS }))).toBe(false);
  });

  it('keeps the 48 hour quiet for anonymous readers', () => {
    const storage = fakeStorage();
    recordGlobalNudge(storage, fakeStorage(), NOW);

    expect(nudgeQuietMs(false)).toBe(NUDGE_QUIET_MS);
    expect(canRaiseNudge(input({ storage, now: NOW + NUDGE_QUIET_MS - 1 }))).toBe(false);
    expect(canRaiseNudge(input({ storage, session: fakeStorage(), now: NOW + NUDGE_QUIET_MS }))).toBe(true);
  });

  it('waits 7 days for a logged-in reader', () => {
    const storage = fakeStorage();
    recordGlobalNudge(storage, fakeStorage(), NOW);

    expect(nudgeQuietMs(true)).toBe(LOGGED_IN_NUDGE_QUIET_MS);
    expect(canRaiseNudge(input({ loggedIn: true, storage, now: NOW + NUDGE_QUIET_MS }))).toBe(false);
    expect(
      canRaiseNudge(input({ loggedIn: true, storage, session: fakeStorage(), now: NOW + LOGGED_IN_NUDGE_QUIET_MS })),
    ).toBe(true);
  });

  it('does not let a broken quiet key silence every nudge', () => {
    expect(isGlobalQuietOver(fakeStorage({ [NUDGE_QUIET_KEY]: 'nonsense' }), NOW, NUDGE_QUIET_MS)).toBe(true);
    expect(isGlobalQuietOver(fakeStorage({ [NUDGE_QUIET_KEY]: String(NOW + 60_000) }), NOW, NUDGE_QUIET_MS)).toBe(true);
    expect(canRaiseNudge(input({ storage: undefined, session: undefined }))).toBe(true);
    expect(canRaiseNudge(input({ storage: hostileStorage, session: hostileStorage }))).toBe(true);
  });

  it('does not throw when storage refuses the write', () => {
    expect(() => recordGlobalNudge(hostileStorage, hostileStorage, NOW)).not.toThrow();
    expect(() => recordGlobalNudge(undefined, undefined, NOW)).not.toThrow();
  });

  it('writes the quiet key the signup ladder already reads', () => {
    const storage = fakeStorage();
    recordGlobalNudge(storage, fakeStorage(), NOW);

    expect(storage.data[NUDGE_QUIET_KEY]).toBe(String(NOW));
    expect(storage.data[NUDGE_SESSION_KEY]).toBeUndefined();
  });
});
