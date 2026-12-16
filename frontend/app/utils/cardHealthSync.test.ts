// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { encode, healthSync, rescueEvents, restoreRescues } from './cardHealthSync';
import type { LeechUndoRecord } from './leechUndoStore';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('rescueEvents and restoreRescues round-trip chained undo snapshots and drop reverted/expired entries', () => {
  const now = Date.now();
  const prev: LeechUndoRecord = {
    scope: 's',
    noteId: 10,
    headword: '食',
    updatedAt: now - 2000,
    wordId: 1,
    previousFields: { Sentence: 'a' },
    removedLeechTag: false,
    unsuspendedCardIds: [],
    segmentPublicId: 'seg-1',
  };
  const latest: LeechUndoRecord = {
    ...prev,
    updatedAt: now - 1000,
    previousFields: { Sentence: 'b' },
    segmentPublicId: 'seg-2',
    previousUndo: prev,
  };

  const events = rescueEvents({ 10: now - 1000, 11: now - 500 }, { 10: latest });
  expect(events).toHaveLength(3);
  // Each rescue carries the fields it replaced; the server keeps the earliest as the original card.
  expect(events.filter((e) => e.noteId === 10).map((e) => e.original)).toEqual([{ Sentence: 'b' }, { Sentence: 'a' }]);
  expect(events.find((e) => e.noteId === 11)?.original).toBeUndefined();

  const restored = restoreRescues([...events, { noteId: 12, updatedAt: now, headword: '飲', reverted: true }], 's');
  expect(restored.dates[10]).toBe(now - 1000);
  expect(restored.dates[11]).toBe(now - 500);
  expect(restored.dates[12]).toBeUndefined();
  expect(restored.records[10]?.segmentPublicId).toBe('seg-2');
  expect(restored.records[10]?.previousUndo?.segmentPublicId).toBe('seg-1');
});

test('encode keeps small payloads plain JSON', async () => {
  expect(await encode({ ok: true })).toEqual({ value: { ok: true } });
});

test('healthSync reads, coalesces writes, sends events and resets state on clear', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      reset: { epoch: 1, history: 0, analysis: 0, all: 0 },
      states: [
        {
          section: 'settings',
          version: 2,
          payload: { threshold: 5, automatic: true, disabled: [], autoplay: false, minimumLapses: 3 },
        },
      ],
      events: [{ noteId: 1, headword: '食', updatedAt: 100 }],
    })
    .mockResolvedValueOnce({ version: 3 })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ reset: { epoch: 2, history: 2, analysis: 2, all: 2 } });
  vi.stubGlobal('$fetch', fetchMock);

  const failed = vi.fn();
  const sync = healthSync('42', 'p1', () => true, failed);

  const events = await sync.read();
  expect(events).toHaveLength(1);
  expect(sync.marker.epoch).toBe(1);
  expect(sync.data.settings?.threshold).toBe(5);

  const prefs1 = { threshold: 6, automatic: true, disabled: [], autoplay: false, minimumLapses: 3 };
  const prefs2 = { threshold: 7, automatic: false, disabled: [], autoplay: true, minimumLapses: 4 };
  sync.write('settings', prefs1);
  sync.write('settings', prefs2);
  await sync.events([{ noteId: 2, headword: '飲', updatedAt: 200 }]);

  expect(sync.data.settings?.threshold).toBe(7);

  const reset = await sync.clear('all', 'DELETE');
  expect(reset.epoch).toBe(2);
  expect(sync.data.settings).toBeUndefined();
  expect(failed).not.toHaveBeenCalled();
});

test('clearing history keeps restore available and clearing originals removes it even after a replay', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ events: [], states: [], originals: [7] })
    .mockResolvedValueOnce({ reset: { epoch: 1, history: 1, analysis: 0, all: 0 } })
    .mockResolvedValueOnce({ reset: { epoch: 2, history: 1, analysis: 0, all: 0 } })
    .mockResolvedValueOnce({ saved: true });
  vi.stubGlobal('$fetch', fetchMock);
  const sync = healthSync('42', 'p1', () => true, vi.fn());
  await sync.read();
  await sync.clear('history');
  expect(sync.originals.has(7)).toBe(true);
  await sync.clear('originals');
  expect(sync.originals.size).toBe(0);
  await sync.events([{ noteId: 7, updatedAt: 100, headword: '水', original: { Sentence: 'old' } }]);
  expect(sync.originals.size).toBe(0);
});
