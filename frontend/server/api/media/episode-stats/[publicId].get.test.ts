import { beforeEach, describe, expect, test, vi } from 'vitest';

const { fetchMock, logger } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('~~/server/utils/logger', () => ({ logger }));
vi.mock('~~/server/utils/internalBackend', () => ({
  internalBackendUrl: (_config: unknown, path: string) => `http://backend${path}`,
  buildInternalBackendHeaders: () => ({}),
}));

type FakeEvent = { params: Record<string, string>; headers: Record<string, string> };

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getRouterParam: (event: FakeEvent, name: string) => event.params[name],
  setResponseHeader: (event: FakeEvent, name: string, value: string | number) => {
    event.headers[name] = String(value);
  },
}));

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', (fn: unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({}));
vi.stubGlobal('createError', (input: { statusCode: number }) => Object.assign(new Error('error'), input));
vi.stubGlobal('$fetch', fetchMock);

const handler = (await import('./[publicId].get')).default as unknown as (event: FakeEvent) => Promise<unknown>;
const event = (publicId: string): FakeEvent => ({ params: { publicId }, headers: {} });

const EPISODE = {
  episode: 1,
  segments: 229,
  durationMs: 1_277_690,
  uniqueWords: 450,
  charsPerMinute: 294,
  averageSegmentChars: 14.8,
  estimates: { k1000: 67.8, k3000: 83.8, k5000: 89.1, k10000: 94.9 },
  difficulty: 'medium',
  thumbnailUrl: 'https://cdn.example/1.webp',
};

beforeEach(() => {
  fetchMock.mockReset();
  logger.warn.mockReset();
});

describe('GET /api/media/episode-stats/:publicId', () => {
  test('answers with the episodes from the server-only backend route, cacheable', async () => {
    fetchMock.mockResolvedValueOnce({ episodes: [EPISODE] });
    const e = event('SPZaYublW7Xu');
    await expect(handler(e)).resolves.toEqual([EPISODE]);
    expect(fetchMock).toHaveBeenCalledWith('http://backend/v1/media/SPZaYublW7Xu/episode-stats', expect.anything());
    expect(e.headers['cache-control']).toBe('public, max-age=3600');
  });

  test('rejects a malformed id without calling the backend', async () => {
    await expect(handler(event('../admin'))).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('passes an unknown title on as 404', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('nope'), { statusCode: 404 }));
    await expect(handler(event('AAAAAAAAAAAA'))).rejects.toMatchObject({ statusCode: 404 });
  });

  test('answers a retryable 503 when the backend fails', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('busy'), { statusCode: 503 }));
    const e = event('AAAAAAAAAAAA');
    await expect(handler(e)).rejects.toMatchObject({ statusCode: 503 });
    expect(e.headers['cache-control']).toBe('no-store');
    expect(logger.warn).toHaveBeenCalled();
  });
});
