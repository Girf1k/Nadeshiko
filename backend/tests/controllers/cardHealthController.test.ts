import type { Request, Response } from 'express';
import { expect, test, vi } from 'vitest';
import { CARD_HEALTH_EXAMPLE_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { checkCardExamples, handleCardRescueQuota } from '@app/controllers/cardHealthController';

const { parse, knownSet } = vi.hoisted(() => ({ parse: vi.fn(), knownSet: new Set([1]) }));
vi.mock('@config/log', () => ({ logger: { warn: vi.fn() } }));
const access = vi.hoisted(() => vi.fn(async () => ({ unlimited: true })));
vi.mock('@app/services/vocabulary/quota', () => ({ resolveUserSmartSearchAccess: access }));
vi.mock('@config/database', () => ({ AppDataSource: {} }));
vi.mock('@app/services/parser', () => ({ segmentParser: { parse } }));
vi.mock('@app/services/search/segmentDocument/comprehensionFilter', () => ({
  smartSearchSemaphore: { run: async (f: () => Promise<unknown>) => ({ busy: false, value: await f() }) },
}));
vi.mock('@app/services/vocabulary/repository', () => ({
  getCachedUserVocabulary: async () => ({ knownSet, ignoredSet: new Set([2]) }),
}));
vi.mock('@app/services/search/segmentDocument/wordAttribution', () => ({
  isCountableToken: () => true,
  tokenAttributionCacheKey: (t: { d: string }) => t.d,
}));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', () => ({
  attributeTokensOnDemand: async () =>
    new Map([
      ['本', 1],
      ['日', 2],
      ['読む', 3],
      ['昨日', 4],
      ['部屋', 5],
    ]),
}));

async function check(examples: unknown, user = true) {
  const res = { sendStatus: vi.fn(), json: vi.fn() };
  await checkCardExamples(
    { user: user ? { id: 1 } : undefined, body: { examples } } as Request,
    res as unknown as Response,
  );
  return res;
}

test('requires login and rejects oversized batches before parsing', async () => {
  expect((await check([], false)).sendStatus).toHaveBeenCalledWith(401);
  expect(
    (await check(new Array(CARD_HEALTH_EXAMPLE_BATCH_SIZE + 1).fill({ word: '本', sentence: '本だ' }))).sendStatus,
  ).toHaveBeenCalledWith(400);
  expect((await check([{ word: '本', sentence: 'あ'.repeat(401) }])).sendStatus).toHaveBeenCalledWith(400);
});

test('accepts a full client batch and reports an empty vocabulary separately', async () => {
  const examples = Array(CARD_HEALTH_EXAMPLE_BATCH_SIZE).fill({ word: '本', sentence: '本だ' });
  parse.mockResolvedValueOnce(Array(2 * examples.length).fill([{ d: '本', s: '本' }]));
  expect((await check(examples)).json).toHaveBeenCalledWith({
    results: Array(examples.length).fill({ present: true, unknown: [] }),
  });
  knownSet.clear();
  try {
    expect((await check(examples)).sendStatus).toHaveBeenCalledWith(422);
  } finally {
    knownSet.add(1);
  }
});

test('recognizes inflections and excludes known, ignored, repeated and target words', async () => {
  const token = (d: string, s = d) => ({ d, s });
  parse.mockResolvedValueOnce([
    [token('昨日'), token('本'), token('部屋'), token('日'), token('読む', '読んだ'), token('昨日')],
    [token('読む')],
    [token('本')],
    [token('読む')],
  ]);
  const res = await check([
    { word: '読む', sentence: '昨日本を部屋で読んだ' },
    { word: '読む', sentence: '本だ' },
  ]);
  expect(res.json).toHaveBeenCalledWith({
    results: [
      { present: true, unknown: ['昨日', '部屋'] },
      { present: false, unknown: [] },
    ],
  });
});

test('parser failures cannot masquerade as easy examples', async () => {
  parse.mockRejectedValueOnce(new Error('offline'));
  expect((await check([{ word: '本', sentence: '本だ' }])).sendStatus).toHaveBeenCalledWith(503);
});

test('free accounts can check target presence without a personalized difficulty report', async () => {
  access.mockResolvedValueOnce({ unlimited: false });
  parse.mockResolvedValueOnce([[{ d: '昨日' }, { d: '本' }], [{ d: '本' }]]);
  const res = await check([{ word: '本', sentence: '昨日本' }]);
  expect(res.json).toHaveBeenCalledWith({ results: [{ present: true, unknown: [] }] });
});

test('quota rejects unauthenticated and malformed claims and ignores client entitlement fields', async () => {
  const res = { sendStatus: vi.fn(), json: vi.fn() };
  const call = (body: object, user?: { id: number }) =>
    handleCardRescueQuota({ method: 'POST', body, user } as Request, res as unknown as Response);
  await call({});
  expect(res.sendStatus).toHaveBeenCalledWith(401);
  await call({ action: 'reserve', id: 'not-a-uuid', unlimited: true }, { id: 2 });
  expect(res.sendStatus).toHaveBeenCalledWith(400);
  await call({ action: 'reserve', id: '1711e94a-82bc-43b8-b433-8e3527237347', unlimited: false }, { id: 2 });
  expect(access).toHaveBeenLastCalledWith({ id: 2 });
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ unlimited: true, remaining: null }));
});
