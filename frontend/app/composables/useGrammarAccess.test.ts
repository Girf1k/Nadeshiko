import { beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref, type Ref } from 'vue';

const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key) as Ref<T>;
});
const user = reactive({ isLoggedIn: true, userId: '1' });
vi.stubGlobal('userStore', () => user);

const { activeGrammarComboKey, grammarComboKey, readGrammarAccessOutcome, useGrammarAccess } = await import(
  './useGrammarAccess'
);

beforeEach(() => {
  states.clear();
  user.userId = '1';
  vi.stubGlobal('userStore', () => user);
  user.isLoggedIn = true;
});

describe('readGrammarAccessOutcome', () => {
  test('reads the outcomes the backend sends and nothing else', () => {
    expect(readGrammarAccessOutcome('trial')).toBe('trial');
    expect(readGrammarAccessOutcome('limited-sign-in')).toBe('limited-sign-in');
    expect(readGrammarAccessOutcome('banana')).toBeNull();
    expect(readGrammarAccessOutcome(null)).toBeNull();
  });
});

describe('grammarComboKey', () => {
  test('matches the backend: same points in any order, required apart from ruled out', () => {
    expect(grammarComboKey(['te-iru', 'kara-because'], ['node'])).toBe('kara-because,te-iru|node');
  });
});

describe('activeGrammarComboKey', () => {
  test('returns a key for any required or excluded grammar point and null when empty', () => {
    expect(activeGrammarComboKey([], [])).toBeNull();
    expect(activeGrammarComboKey(undefined, undefined)).toBeNull();
    expect(activeGrammarComboKey(['te-iru'], [])).toBe('te-iru|');
    expect(activeGrammarComboKey([], ['node'])).toBe('|node');
    expect(activeGrammarComboKey(['tai', 'nagara'], [])).toBe('nagara,tai|');
  });
});

describe('useGrammarAccess', () => {
  const a = grammarComboKey(['te-iru', 'kara'], []);
  const b = grammarComboKey(['te-iru', 'node'], []);

  test('offers today’s free combination to a signed-in reader it knows nothing about yet', () => {
    expect(useGrammarAccess().gateFor(a)).toBe('trial-available');
  });

  test('locks combining for a reader who is not signed in: signing in is the way to the free try', () => {
    user.isLoggedIn = false;
    expect(useGrammarAccess().gateFor(a)).toBe('locked-sign-in');
  });

  test('once today’s five free combinations are spent, those stay open and a sixth is locked', () => {
    const access = useGrammarAccess();
    for (const combo of [
      a,
      grammarComboKey(['te-iru', 'nagara'], []),
      grammarComboKey(['te-iru', 'tai'], []),
      grammarComboKey(['te-iru', 'ba'], []),
      grammarComboKey(['te-iru', 'noni'], []),
    ]) {
      access.record('trial', combo);
    }

    expect(access.gateFor(a)).toBe('trial-available');
    expect(access.gateFor(b)).toBe('locked-patreon');
  });

  test('a limited answer means today’s trial is spent on something else', () => {
    useGrammarAccess().record('limited-patreon', a);

    expect(useGrammarAccess().gateFor(a)).toBe('locked-patreon');
  });

  test('a reader seen to be a patron is never locked', () => {
    useGrammarAccess().record('patron', a);
    useGrammarAccess().record(null, null);

    expect(useGrammarAccess().gateFor(b)).toBeNull();
  });

  test('applies the last outcome only to the combination it was about', () => {
    useGrammarAccess().record('limited-sign-in', a);

    expect(useGrammarAccess().outcomeFor(a)).toBe('limited-sign-in');
    expect(useGrammarAccess().outcomeFor(b)).toBeNull();
    expect(useGrammarAccess().outcomeFor(null)).toBeNull();
  });
});

test('reads usage without spending, allows repeats and isolates accounts', async () => {
  const usage = { day: new Date().toISOString().slice(0, 10), unlimited: false, limit: 5, combos: ['a|', 'b|', 'c|'] };
  const fetchUsage = vi.fn().mockResolvedValue(usage);
  vi.stubGlobal('$fetch', fetchUsage);
  const access = useGrammarAccess();
  expect(access.quota.value).toBeNull();
  await access.refresh();
  expect(fetchUsage).toHaveBeenCalledWith('/v1/user/grammar-usage', { retry: 0 });
  expect(access.quota.value?.remaining).toBe(2);
  access.record('trial', 'a|');
  access.record('trial', 'd|');
  access.record('trial', 'e|');
  await access.refresh();
  expect(access.quota.value?.remaining).toBe(0);
  expect(access.gateFor('a|')).toBe('trial-available');
  expect(access.gateFor('f|')).toBe('locked-patreon');
  user.userId = '2';
  expect(access.quota.value).toBeNull();
  expect(access.gateFor('f|')).toBe('trial-available');
  fetchUsage.mockResolvedValue({ ...usage, unlimited: true, combos: [] });
  await access.refresh();
  expect(access.quota.value).toBeNull();
  expect(access.gateFor('f|')).toBeNull();
});
