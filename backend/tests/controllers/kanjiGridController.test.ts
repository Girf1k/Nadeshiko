import { beforeEach, expect, test, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { Request, Response } from 'express';
import { kanjiGrid, saveKanjiStudy } from '@app/controllers/kanjiGridController';

const query = vi.hoisted(() => vi.fn());
const txQuery = vi.hoisted(() => vi.fn());
const loadGridWords = vi.hoisted(() => vi.fn());
const readingProgress = vi.hoisted(() => vi.fn());
const replayWords = vi.hoisted(() => vi.fn());
const catalog = vi.hoisted(() => vi.fn());

vi.mock('@config/database', () => ({
  AppDataSource: {
    query,
    transaction: (task: (manager: { query: typeof txQuery }) => unknown) => task({ query: txQuery }),
  },
}));
vi.mock('@app/services/kanjiGrid', () => ({
  loadGridWords,
  readingProgress,
  replayWords,
  catalog,
}));

const signedUser = { id: 12, preferences: { ankiProfiles: [{ id: 'p' }] } };

function mockRes() {
  return { sendStatus: vi.fn(), json: vi.fn() };
}

beforeEach(() => {
  query.mockReset();
  txQuery.mockReset();
  loadGridWords.mockReset();
  readingProgress.mockReset();
  replayWords.mockReset();
  catalog.mockReset();
});

test('saveKanjiStudy enforces auth, profile ownership, appearance and gzipped archive validation', async () => {
  const r401 = mockRes();
  await saveKanjiStudy({ body: {} } as unknown as Request, r401 as unknown as Response);
  expect(r401.sendStatus).toHaveBeenCalledWith(401);

  const r403 = mockRes();
  await saveKanjiStudy(
    { user: signedUser, body: { account: '12', profile: 'foreign', kind: 'appearance' } } as unknown as Request,
    r403 as unknown as Response,
  );
  expect(r403.sendStatus).toHaveBeenCalledWith(403);

  const badAppearance = mockRes();
  await saveKanjiStudy(
    {
      user: signedUser,
      body: { account: '12', profile: 'p', kind: 'appearance', value: { size: 10 } },
    } as unknown as Request,
    badAppearance as unknown as Response,
  );
  expect(badAppearance.sendStatus).toHaveBeenCalledWith(400);

  const okAppearance = mockRes();
  query.mockResolvedValueOnce([]);
  await saveKanjiStudy(
    {
      user: signedUser,
      body: {
        account: '12',
        profile: 'p',
        kind: 'appearance',
        value: {
          size: 40,
          colors: {
            familiar: '#10b981',
            learning: '#3b82f6',
            weak: '#f59e0b',
            struggling: '#ef4444',
            unseen: '#9ca3af',
          },
        },
      },
    } as unknown as Request,
    okAppearance as unknown as Response,
  );
  expect(okAppearance.json).toHaveBeenCalledWith({ saved: true });

  const badGzip = mockRes();
  await saveKanjiStudy(
    {
      user: signedUser,
      body: { account: '12', profile: 'p', kind: 'anki', token: '1:0:0:0', gzip: 'not-gzip' },
    } as unknown as Request,
    badGzip as unknown as Response,
  );
  expect(badGzip.sendStatus).toHaveBeenCalledWith(400);

  const validArchive = [
    { note: 1, deck: 'Core', interval: 10, retention: 90, stable: true, strength: 3, changes: [[1, 3]] },
  ];
  const gzip = gzipSync(JSON.stringify(validArchive)).toString('base64');

  txQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  const stale = mockRes();
  await saveKanjiStudy(
    {
      user: signedUser,
      body: { account: '12', profile: 'p', kind: 'anki', token: '1:0:0:0', gzip },
    } as unknown as Request,
    stale as unknown as Response,
  );
  expect(stale.sendStatus).toHaveBeenCalledWith(409);

  txQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([{ version: 1 }]);
  const okAnki = mockRes();
  await saveKanjiStudy(
    {
      user: signedUser,
      body: { account: '12', profile: 'p', kind: 'anki', token: '1:0:0:0', gzip },
    } as unknown as Request,
    okAnki as unknown as Response,
  );
  expect(okAnki.json).toHaveBeenCalledWith({ saved: true });
});

test('kanjiGrid handles media, character, unfiltered cache-miss and filtered requests', async () => {
  const r401 = mockRes();
  await kanjiGrid({ query: {} } as unknown as Request, r401 as unknown as Response);
  expect(r401.sendStatus).toHaveBeenCalledWith(401);

  const r404 = mockRes();
  await kanjiGrid(
    { user: signedUser, query: { profile: 'foreign' } } as unknown as Request,
    r404 as unknown as Response,
  );
  expect(r404.sendStatus).toHaveBeenCalledWith(404);

  const badMedia = mockRes();
  await kanjiGrid(
    { user: signedUser, query: { media: 'bad id!' } } as unknown as Request,
    badMedia as unknown as Response,
  );
  expect(badMedia.sendStatus).toHaveBeenCalledWith(400);

  query.mockResolvedValueOnce([{ characters: '食飲' }]);
  const okMedia = mockRes();
  await kanjiGrid(
    { user: signedUser, query: { media: 'anime-1' } } as unknown as Request,
    okMedia as unknown as Response,
  );
  expect(okMedia.json).toHaveBeenCalledWith({ characters: '食飲' });

  query.mockResolvedValueOnce([
    { token: '1:0:0:0', day: '2026-12-13', grid: null, archive: null, appearance: null, synced: null },
  ]);
  const badChar = mockRes();
  await kanjiGrid(
    { user: signedUser, query: { profile: 'p', character: 'ab' } } as unknown as Request,
    badChar as unknown as Response,
  );
  expect(badChar.sendStatus).toHaveBeenCalledWith(400);

  query.mockResolvedValueOnce([
    { token: '1:0:0:0', day: '2026-12-13', grid: null, archive: null, appearance: null, synced: null },
  ]);
  readingProgress.mockResolvedValueOnce({ readings: {}, words: [] });
  const okChar = mockRes();
  await kanjiGrid(
    { user: signedUser, query: { profile: 'p', character: '食' } } as unknown as Request,
    okChar as unknown as Response,
  );
  expect(okChar.json).toHaveBeenCalledWith({ readings: {}, words: [] });

  // Unfiltered cache-miss writes StudioDaily and returns history + sources + catalog
  const archive = [{ note: 1, deck: 'Core', interval: 10, retention: 90, stable: true, strength: 3, changes: [] }];
  query
    .mockResolvedValueOnce([
      { token: '1:0:0:0', day: '2026-12-13', grid: null, archive, appearance: null, synced: '2026-12-12T00:00:00Z' },
    ])
    .mockResolvedValueOnce([{ day: '2026-12-12', grid: { familiar: '食', learning: '', weak: '', struggling: '' } }])
    .mockResolvedValueOnce([{ source: 'anki', notes: [1, 1, 0] }]);
  txQuery.mockResolvedValue([]);
  loadGridWords.mockResolvedValueOnce([
    { id: 1, text: '食事', reading: 'しょくじ', parts: null, cards: [], known: true, trouble: false },
  ]);
  replayWords.mockReturnValueOnce([]);
  catalog.mockResolvedValueOnce([{ character: '食', grade: 2, strokes: 9, kanken: 9, jlpt: 5, rank: 100 }]);
  const full = mockRes();
  await kanjiGrid({ user: signedUser, query: { profile: 'p' } } as unknown as Request, full as unknown as Response);
  expect(txQuery).toHaveBeenCalledTimes(2);
  expect(full.json).toHaveBeenCalledWith(
    expect.objectContaining({
      days: expect.arrayContaining([
        expect.objectContaining({ day: '2026-12-12' }),
        expect.objectContaining({ day: '2026-12-13' }),
      ]),
      sources: ['anki'],
      decks: ['Core'],
      notes: [1],
      fsrs: true,
    }),
  );

  // With a valid grid and no review dates, no vocabulary lookup is needed.
  loadGridWords.mockClear();
  const grid = { familiar: '食', learning: '', weak: '', struggling: '' };
  query
    .mockResolvedValueOnce([{ day: '2026-12-13', grid, archive }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  const cached = mockRes();
  await kanjiGrid({ user: signedUser, query: { profile: 'p' } } as unknown as Request, cached as unknown as Response);
  expect(loadGridWords).not.toHaveBeenCalled();
  expect(cached.json).toHaveBeenCalledWith(expect.objectContaining({ days: [{ day: '2026-12-13', grid }] }));

  // Filtered by deck skips StudioDaily write and history query
  txQuery.mockReset();
  query
    .mockResolvedValueOnce([
      { token: '1:0:0:0', day: '2026-12-13', grid: null, archive, appearance: null, synced: null },
    ])
    .mockResolvedValueOnce([{ source: 'anki', notes: [1] }]);
  loadGridWords.mockResolvedValueOnce([]);
  replayWords.mockReturnValueOnce([]);
  catalog.mockResolvedValueOnce([]);
  const filtered = mockRes();
  await kanjiGrid(
    { user: signedUser, query: { profile: 'p', deck: 'Core' } } as unknown as Request,
    filtered as unknown as Response,
  );
  expect(txQuery).not.toHaveBeenCalled();
  expect(filtered.json).toHaveBeenCalledWith(
    expect.objectContaining({ days: [expect.objectContaining({ day: '2026-12-13' })] }),
  );
});
