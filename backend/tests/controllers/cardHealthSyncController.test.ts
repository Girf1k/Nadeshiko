import { expect, test, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { Request, Response } from 'express';
import { syncCardHealth } from '@app/controllers/cardHealthSyncController';

const query = vi.hoisted(() => vi.fn());
vi.mock('@config/database', () => ({
  AppDataSource: {
    query,
    transaction: (task: (manager: object) => unknown) =>
      task({
        query: (sql: string, args: unknown[]) =>
          sql.includes('pg_advisory') || sql.includes('SELECT payload') ? [] : query(sql, args),
      }),
  },
}));
async function call(operation: object, profile = 'p', signedIn = true) {
  const res = { sendStatus: vi.fn(), json: vi.fn() };
  const user = signedIn ? { id: 12, preferences: { ankiProfiles: [{ id: 'p' }] } } : undefined;
  await syncCardHealth(
    { user, body: { profile, operation, account: '12', userId: 99 } } as unknown as Request,
    res as unknown as Response,
  );
  return res;
}

test('requires a session and a profile from the authenticated account', async () => {
  expect((await call({ kind: 'read' }, 'p', false)).sendStatus).toHaveBeenCalledWith(401);
  expect((await call({ kind: 'read' }, 'foreign')).sendStatus).toHaveBeenCalledWith(404);
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValue([]);
  await call({ kind: 'read' });
  expect(query).toHaveBeenCalledWith(expect.any(String), [12, 'p', '{}']);
});

test('accepts compressed reports, rejects invalid settings and signals stale writers', async () => {
  const write = { kind: 'write', version: 0, section: 'settings', value: { threshold: 0 } };
  expect((await call(write)).sendStatus).toHaveBeenCalledWith(400);
  const report = { scope: 'v1', revision: 0, rows: [], checkedAt: Date.now(), checked: 0 };
  const compressed = {
    kind: 'write',
    version: 1,
    section: 'report',
    gzip: gzipSync(JSON.stringify(report)).toString('base64'),
  };
  query.mockResolvedValueOnce([{ version: 2 }]).mockResolvedValueOnce([]);
  expect((await call(compressed)).json).toHaveBeenCalledWith({ version: 2 });
  expect((await call(compressed)).sendStatus).toHaveBeenCalledWith(409);
});

test('never persists expired or reverted undo fields', async () => {
  const undo = {
    previousFields: { Sentence: 'old' },
    wordId: -3,
    removedLeechTag: false,
    unsuspendedCardIds: [],
    segmentPublicId: 'segment',
  };
  const event = { noteId: 3, updatedAt: Date.now(), headword: '鼓動', undo };
  await call({
    kind: 'events',
    events: [
      { ...event, reverted: true },
      { ...event, updatedAt: event.updatedAt - 8 * 86400000 },
    ],
  });
  const rows = JSON.parse(query.mock.calls.findLast(([sql]) => sql.includes('INSERT INTO "CardHealthRescue"'))![1][2]);
  expect(rows.map((e: { undo: unknown }) => e.undo)).toEqual([null, null]);
});

test('requires exact confirmation and limits deletion to the signed-in user', async () => {
  query.mockClear();
  const op = { kind: 'clear', target: 'all' };
  expect((await call({ ...op, confirm: 'delete' })).sendStatus).toHaveBeenCalledWith(400);
  expect(query).not.toHaveBeenCalled();
  expect((await call({ ...op, confirm: 'DELETE' })).json).toHaveBeenCalledWith({
    reset: { epoch: 1, all: 1, analysis: 1, history: 1 },
  });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthRescue"'), [12]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthState"'), [
    12,
    ['index', 'report', 'progress', 'settings'],
  ]);
});
