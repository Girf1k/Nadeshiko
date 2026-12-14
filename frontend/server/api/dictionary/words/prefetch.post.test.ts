import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const { identify, stack, cookie } = vi.hoisted(() => ({
  identify: vi.fn(),
  stack: vi.fn(),
  cookie: vi.fn(),
}));
vi.mock('~~/server/utils/dictionary/nadeshiko', () => ({ nadeshikoDictionary: { identify } }));
vi.mock('~~/server/utils/dictionaryReader', () => ({ customDictionaryStack: stack, readerCookie: cookie }));
vi.mock('~~/server/utils/v1ProxyPolicy', () => ({ dictionaryLookupLimit: { max: 120 }, enforceIpRateLimit: vi.fn() }));
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  readBody: (event: { body: unknown }) => event.body,
  getRequestHeader: (_event: unknown, key: string) => (key === 'content-length' ? '300' : 'application/json'),
  setResponseHeader: (event: { headers: Record<string, string> }, key: string, value: string) => {
    event.headers[key] = value;
  },
}));
import handler from './prefetch.post';

const word = (lemma: string) => ({ lemma, surface: lemma, reading: 'ネコ', pos: 'noun' });
const cat = { id: 'cat', headword: '猫' };
const headers: Record<string, string> = {};
const run = (words: unknown[], destroyed = false) =>
  handler({
    headers,
    body: { locale: 'es', words },
    node: { res: { destroyed } },
  } as unknown as H3Event);

beforeEach(() => {
  vi.resetAllMocks();
  stack.mockResolvedValue({ hasStack: false, fingerprint: null });
  identify.mockResolvedValue({ candidates: [cat] });
});

describe('sentence prefetch', () => {
  it('matches the word card, preserves hints and skips duplicate words', async () => {
    identify.mockResolvedValue({ candidates: [{ id: 'name', name: true }, cat] });
    const result = await run([word('猫'), word('猫')]);
    expect(result.answers).toEqual([{ candidates: [cat], nameOnly: false }, null]);
    expect(identify).toHaveBeenCalledExactlyOnceWith({ ...word('猫'), locale: 'es' }, {});
    expect(headers['cache-control']).toBe('private, no-store');
    expect(cookie).not.toHaveBeenCalled();
  });

  it('uses the session and drops partial, failed, stale and oversized answers without moving positions', async () => {
    stack.mockResolvedValue({ hasStack: true, fingerprint: 'fp' });
    cookie.mockReturnValue('reader');
    const ok = { candidates: [cat], stackFingerprint: 'fp' };
    identify
      .mockResolvedValueOnce({ ...ok, pending: true })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...ok, stackFingerprint: 'old' })
      .mockResolvedValueOnce(ok)
      .mockResolvedValueOnce({ ...ok, candidates: [{ ...cat, headword: '猫'.repeat(50000) }] });
    const result = await run(Array.from('猫犬山海川', word));
    expect(identify).toHaveBeenCalledWith({ ...word('猫'), locale: 'es' }, { readerCookie: 'reader' });
    expect(result.answers).toEqual([null, null, null, { ...ok, nameOnly: false }, null]);
    expect(stack).toHaveBeenCalledOnce();
  });

  it('does no work after disconnect or without a required reader session', async () => {
    await run([word('猫')], true);
    stack.mockResolvedValue({ hasStack: true, fingerprint: 'fp' });
    expect((await run([word('猫')])).answers).toEqual([]);
    expect(identify).not.toHaveBeenCalled();
  });

  it('rejects invalid or excessive batches before requesting the dictionary', async () => {
    for (const words of [
      [],
      Array(9).fill(word('猫')),
      [word('')],
      [word('猫'.repeat(101))],
      [{ ...word('猫'), pos: 'x'.repeat(17) }],
    ]) {
      await expect(run(words)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(identify).not.toHaveBeenCalled();
  });

  it('limits simultaneous lookups and declines overload instead of queuing clicks behind it', async () => {
    const gate = Promise.withResolvers<{ candidates: (typeof cat)[] }>();
    identify.mockReturnValue(gate.promise);
    const jobs = Array.from({ length: 3 }, () => run(Array.from('猫犬海', word)));
    await vi.waitFor(() => expect(identify).toHaveBeenCalledTimes(6));
    expect((await run([word('木')])).answers).toEqual([]);
    gate.resolve({ candidates: [cat] });
    await Promise.all(jobs);
    expect(identify).toHaveBeenCalledTimes(9);
  });
});
