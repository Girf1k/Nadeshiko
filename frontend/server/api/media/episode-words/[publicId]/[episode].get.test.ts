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

type FakeEvent = { params: Record<string, string>; headers: Record<string, string>; query?: Record<string, string> };

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getRouterParam: (event: FakeEvent, name: string) => event.params[name],
  getQuery: (event: FakeEvent) => event.query ?? {},
  setResponseHeader: (event: FakeEvent, name: string, value: string | number) => {
    event.headers[name] = String(value);
  },
}));

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('defineCachedEventHandler', (fn: unknown) => fn);
vi.stubGlobal('useRuntimeConfig', () => ({}));
vi.stubGlobal('createError', (input: { statusCode: number }) => Object.assign(new Error('error'), input));
vi.stubGlobal('$fetch', fetchMock);

const handler = (await import('./[episode].get')).default as unknown as (event: FakeEvent) => Promise<unknown>;
const event = (publicId: string, episode: string, locale?: string): FakeEvent => ({
  params: { publicId, episode },
  headers: {},
  query: locale ? { locale } : {},
});

const LIST = { episode: 3, segments: 10, durationMs: 60_000, words: [], unlisted: [] };

beforeEach(() => {
  fetchMock.mockReset();
  logger.warn.mockReset();
});

describe('GET /api/media/episode-words/:publicId/:episode', () => {
  test('answers with the episode words in the reader’s dictionary language, cacheable', async () => {
    fetchMock.mockResolvedValueOnce(LIST);
    const e = event('SPZaYublW7Xu', '3', 'es');
    await expect(handler(e)).resolves.toEqual(LIST);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://backend/v1/media/SPZaYublW7Xu/episodes/3/words',
      expect.objectContaining({ query: { locale: 'es' } }),
    );
    expect(e.headers['cache-control']).toBe('public, max-age=3600');
  });

  test('rejects a malformed id or episode without calling the backend', async () => {
    await expect(handler(event('../admin', '3'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(handler(event('SPZaYublW7Xu', '-1'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(handler(event('SPZaYublW7Xu', 'abc'))).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('passes an unknown episode on as 404', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('nope'), { statusCode: 404 }));
    await expect(handler(event('SPZaYublW7Xu', '99'))).rejects.toMatchObject({ statusCode: 404 });
  });

  test('answers a retryable 503 when the backend fails', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('busy'), { statusCode: 503 }));
    await expect(handler(event('SPZaYublW7Xu', '3'))).rejects.toMatchObject({ statusCode: 503 });
    expect(logger.warn).toHaveBeenCalled();
  });
});
