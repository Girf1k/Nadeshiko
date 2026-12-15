import { channel } from 'node:diagnostics_channel';
import { createEvent } from 'h3';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect, it, vi } from 'vitest';
import observe from './97-sentence-shadow';

it('observes only eligible GETs, never trusts forwarded IP and keeps sessions separate', async () => {
  const ch = channel('nadeshiko.sentence.shadow.v1');
  const listener = vi.fn((x) => x.done(0));
  ch.subscribe(listener);
  try {
    const request = async (method: string, agent: string, ip?: string, cookie = '') => {
      const req = {
        url: '/en/sentence/abcd?ref=ignored',
        method,
        headers: {
          host: 'nadeshiko.co',
          'user-agent': agent,
          'cf-connecting-ip': ip,
          'x-forwarded-for': '192.0.2.2',
          cookie,
        },
        socket: {},
      } as unknown as IncomingMessage;
      const e = createEvent(req, {} as ServerResponse);
      expect(await observe(e)).toBeUndefined();
    };
    await request('POST', 'Browser', '192.0.2.1');

    await request('GET', 'Browser');
    expect(listener).not.toHaveBeenCalled();
    await request('GET', 'Browser', '192.0.2.1', 'cf_clearance=example');
    await request('GET', 'Browser', '192.0.2.1', '__Secure-nadeshiko.session_token=example');
    expect(listener.mock.calls.map(([value]) => [value.path, value.session, value.clearance])).toEqual([
      ['/en/sentence/abcd', false, 'example'],
      ['/en/sentence/abcd', true, undefined],
    ]);
  } finally {
    ch.unsubscribe(listener);
  }
});
const sessionRead = vi.hoisted(() => vi.fn());
vi.mock('~~/server/utils/dictionaryReader', () => ({ fetchReaderSession: sessionRead }));
vi.mock('~~/server/utils/verifiedCrawler', () => ({
  isVerifiedCrawler: (_ip: string, agent: string) => agent === 'verified',
}));
it('returns private 429 before SSR and exempts verified crawlers and authenticated readers', async () => {
  const ch = channel('nadeshiko.sentence.shadow.v1');
  const listener = vi.fn((x) => x.done(60));
  ch.subscribe(listener);
  const request = async (url: string, cookie = '', agent = 'browser') => {
    const req = {
      url,
      method: 'GET',
      headers: { host: 'nadeshiko.co', 'user-agent': agent, 'cf-connecting-ip': '192.0.2.1', cookie },
      socket: {},
    } as unknown as IncomingMessage;
    const res = { setHeader: vi.fn(), statusCode: 200 };
    const result = await observe(createEvent(req, res as unknown as ServerResponse));
    return { result, res };
  };
  try {
    for (const path of ['/v1/sentence/a', '/api/sentence/a', '/en/search', '/ja/kanji', '/en/sentence/a/b'])
      expect((await request(path)).result).toBeUndefined();
    for (const guarded of ['/en/search/test', '/ja/kanji/木']) {
      expect((await request(guarded)).res.statusCode).toBe(429);
    }
    listener.mockClear();
    const page = '/en/sentence/abcd';
    expect((await request(page, '', 'verified')).result).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
    const { res } = await request(page);
    expect(res.statusCode).toBe(429);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '60');
    expect(res.setHeader).toHaveBeenCalledWith('CDN-Cache-Control', 'no-store');
    expect(sessionRead).not.toHaveBeenCalled();
    const cookie = 'nadeshiko.session_token=example';
    sessionRead
      .mockResolvedValueOnce({ user: {} })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('unavailable'));
    expect((await request(page, cookie)).result).toBeUndefined();
    expect((await request(page, cookie)).res.statusCode).toBe(429);
    expect((await request(page, cookie)).result).toBeUndefined();
  } finally {
    ch.unsubscribe(listener);
  }
});
