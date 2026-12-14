// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';

const clearHealthCache = vi.hoisted(() => vi.fn());
const clearAccountUndos = vi.hoisted(() => vi.fn());

vi.mock('./cardHealthCache', () => ({ clearHealthCache }));
vi.mock('./leechUndoStore', () => ({ clearAccountUndos }));

import { clearLocalHealth } from './cardHealthReset';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearHealthCache.mockReset();
  clearAccountUndos.mockReset();
});

test('clearLocalHealth purges history, analysis cache, local and session keys for the target account only', async () => {
  const acct = '42';
  const rescuesKey = `nd:health:rescues:[${JSON.stringify(acct)},"p"]`;
  const otherKey = 'nd:health:rescues:["99","p"]';
  localStorage.setItem(rescuesKey, JSON.stringify({ 101: 12345 }));
  localStorage.setItem(otherKey, JSON.stringify({ 202: 67890 }));
  localStorage.setItem(`nd:health:1:[${JSON.stringify(acct)},"p"]`, 'x');
  localStorage.setItem(`nd:health:lapses:[${JSON.stringify(acct)},"p"]`, 'y');
  localStorage.setItem(`nd:leech-rescue-autoplay:${acct}`, '1');
  sessionStorage.setItem(`nd:leeches:1:[${JSON.stringify(acct)},"p"]`, 's1');
  sessionStorage.setItem(`nd:health:1:[${JSON.stringify(acct)},"p"]`, 's2');

  await clearLocalHealth(acct, { epoch: 3, history: 3, analysis: 3, all: 3 }, 1);

  expect(clearAccountUndos).toHaveBeenCalledTimes(1);
  const legacyMap = clearAccountUndos.mock.calls[0]?.[1] as Map<number, Set<number>>;
  expect(legacyMap.get(101)?.has(12345)).toBe(true);
  expect(clearHealthCache).toHaveBeenCalledWith(acct);
  expect(localStorage.getItem(rescuesKey)).toBeNull();
  expect(localStorage.getItem(otherKey)).not.toBeNull();
  expect(localStorage.getItem(`nd:health:1:[${JSON.stringify(acct)},"p"]`)).toBeNull();
  expect(localStorage.getItem(`nd:leech-rescue-autoplay:${acct}`)).toBeNull();
  expect(sessionStorage.getItem(`nd:leeches:1:[${JSON.stringify(acct)},"p"]`)).toBeNull();
  expect(sessionStorage.getItem(`nd:health:1:[${JSON.stringify(acct)},"p"]`)).toBeNull();
  expect(localStorage.getItem(`nd:health:reset:${acct}`)).toBe('3');
});

test('clearLocalHealth skips work when browser epoch is already current', async () => {
  localStorage.setItem('nd:health:reset:42', '5');
  await clearLocalHealth('42', { epoch: 5, history: 5, analysis: 5, all: 5 }, 5);
  expect(clearAccountUndos).not.toHaveBeenCalled();
  expect(clearHealthCache).not.toHaveBeenCalled();
});
