import type { DataSource } from 'typeorm';
import { expect, test, vi } from 'vitest';
import { applyOperation, cardRescueQuota, rescueDay } from '@app/services/vocabulary/cardRescueQuota';

test('resets at midnight UTC even across calendar years', () => {
  expect(rescueDay(new Date('2026-12-31T23:59:59.999Z'))).toEqual({
    day: '2026-12-31',
    resetAtUtc: '2027-01-01T00:00:00.000Z',
  });
  expect(rescueDay(new Date('2027-01-01T00:00Z')).day).toBe('2027-01-01');
});

test('retries do not double debit and only unconfirmed failures can be released', () => {
  const claims = {};
  const reserve = (id: string) => applyOperation(claims, { id, action: 'reserve' }, 1000);
  for (const id of ['a', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) expect(reserve(id)).toBe(true);
  expect(reserve('k')).toBe(false);
  applyOperation(claims, { id: 'a', action: 'confirm' }, 1001);
  applyOperation(claims, { id: 'a', action: 'release' }, 1002);
  expect(reserve('a')).toBe(false);
  expect(reserve('k')).toBe(false);
  applyOperation(claims, { id: 'b', action: 'release' }, 1002);
  applyOperation(claims, { id: 'b', action: 'release' }, 1003);
  expect(reserve('k')).toBe(true);
  applyOperation(claims, { id: 'c', action: 'release' }, 302000);
  expect(reserve('l')).toBe(false);
});

test('Plus bypasses quota storage and free reads never consume a rescue', async () => {
  const db = { query: vi.fn().mockResolvedValue([{ claims: { a: 0, b: 0 } }]) } as unknown as DataSource;
  expect(await cardRescueQuota(db, 3, true, { action: 'reserve', id: 'x' })).toMatchObject({
    remaining: null,
    allowed: true,
    unlimited: true,
  });
  expect(db.query).not.toHaveBeenCalled();
  expect(await cardRescueQuota(db, 3, false)).toMatchObject({ limit: 10, remaining: 8, unlimited: false });
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('SELECT'), [3, expect.any(String)]);
});

test('a new day clears old claims and a late old request cannot overwrite it', async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ current_day: false, claims: { a: 0 } }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ newer: true }]);
  const db = {
    transaction: (callback: (manager: { query: typeof query }) => Promise<unknown>) => callback({ query }),
  } as unknown as DataSource;
  const action = { action: 'reserve', id: 'x' } as const;
  expect(await cardRescueQuota(db, 3, false, action)).toMatchObject({ remaining: 9, allowed: true });
  expect(query.mock.calls[1]?.[0]).toContain('FOR UPDATE');
  expect(await cardRescueQuota(db, 3, false, action)).toMatchObject({ allowed: false });
  expect(query).toHaveBeenCalledTimes(5);
});
