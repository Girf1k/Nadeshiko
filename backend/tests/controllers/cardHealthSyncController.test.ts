import { expect, test, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { Request, Response } from 'express';
import { syncCardHealth } from '@app/controllers/cardHealthSyncController';

const resetMarker = vi.hoisted(() => vi.fn((): object[] => []));
const query = vi.hoisted(() => vi.fn());
vi.mock('@config/database', () => ({
  AppDataSource: {
    query,
    transaction: (task: (manager: object) => unknown) =>
      task({
        query: (sql: string, args: unknown[]) =>
          sql.includes('pg_advisory') ? [] : sql.includes('SELECT payload') ? resetMarker() : query(sql, args),
      }),
  },
}));
async function call(operation: object, profile = 'p', signedIn = true, epoch = 0) {
  const res = { sendStatus: vi.fn(), json: vi.fn() };
  const user = signedIn ? { id: 12, preferences: { ankiProfiles: [{ id: 'p' }] } } : undefined;
  await syncCardHealth(
    { user, body: { epoch, profile, operation, account: '12', userId: 99 } } as unknown as Request,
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
    reset: { epoch: 1, all: 1, analysis: 1, history: 1, originalsClearedAt: expect.any(Number) },
  });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthOriginal"'), [12]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthRescue"'), [12]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthState"'), [
    12,
    ['index', 'report', 'progress', 'settings'],
  ]);
});

test('keeps the original fields of the earliest rescue and restores without touching other notes', async () => {
  query.mockReset();
  query.mockResolvedValue([]);
  const now = Date.now();
  await call({
    kind: 'events',
    events: [
      { noteId: 5, updatedAt: now, headword: '鼓動', original: { Sentence: 'second' } },
      { noteId: 5, updatedAt: now - 1000, headword: '鼓動', original: { Sentence: 'mined' } },
    ],
  });
  const [sql, args] = query.mock.calls.find(([text]) => text.includes('INSERT INTO "CardHealthOriginal"'))!;
  expect(sql).toContain('least(old.captured_at, excluded.captured_at)');
  expect(args.slice(0, 2)).toEqual([12, 'p']);
  expect(JSON.parse(args[2])).toHaveLength(2);

  query.mockClear();
  await call({ kind: 'events', events: [{ noteId: 6, updatedAt: now, headword: 'x' }] });
  expect(query.mock.calls.some(([text]) => text.includes('"CardHealthOriginal"'))).toBe(false);

  const huge = { Sentence: 'a'.repeat(32769) };
  expect(
    (await call({ kind: 'events', events: [{ noteId: 7, updatedAt: now, headword: 'x', original: huge }] })).sendStatus,
  ).toHaveBeenCalledWith(400);

  query.mockClear();
  expect((await call({ kind: 'restore', noteId: 5 })).json).toHaveBeenCalledWith({ restored: true });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('SET reverted=true, undo=NULL'), [12, 'p', 5]);

  query.mockResolvedValueOnce([{ capturedAt: now, fields: { Sentence: 'mined' } }]);
  expect((await call({ kind: 'original', noteId: 5 })).json).toHaveBeenCalledWith({
    original: { capturedAt: now, fields: { Sentence: 'mined' } },
  });
});

test('clearing history keeps originals and removes rescue progress', async () => {
  query.mockClear();
  await call({ kind: 'clear', target: 'history' });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthRescue"'), [12]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('DELETE FROM "CardHealthState"'), [12, ['progress']]);
  expect(query.mock.calls.some(([sql]) => sql.includes('CardHealthOriginal'))).toBe(false);
});

test('clearing originals preserves history and prevents reimport from the undo chain', async () => {
  query.mockClear();
  const result = await call({ kind: 'clear', target: 'originals' });
  const { reset } = result.json.mock.calls[0][0];
  expect(reset).toEqual({ epoch: 1, history: 0, analysis: 0, all: 0, originalsClearedAt: expect.any(Number) });
  expect(query).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenCalledWith('DELETE FROM "CardHealthOriginal" WHERE user_id=$1', [12]);
  resetMarker.mockReturnValueOnce([{ payload: reset }]);
  const event = { noteId: 8, headword: '水', updatedAt: reset.originalsClearedAt - 1, original: { Sentence: 'old' } };
  await call({ kind: 'events', events: [event] }, 'p', true, 1);
  expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO "CardHealthOriginal"'))).toBe(false);
});
