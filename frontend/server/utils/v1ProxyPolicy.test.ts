import { describe, expect, it, vi, beforeEach } from 'vitest';

const { env } = vi.hoisted(() => ({ env: { NUXT_RATE_LIMIT_BYPASS_SECRET: '' } }));
const { ipRateLimit } = vi.hoisted(() => ({ ipRateLimit: vi.fn() }));

vi.mock('~~/config/env', () => ({ env }));
vi.mock('~~/server/utils/ipRateLimit', () => ({ ipRateLimit }));
const { hasSessionCookie, fetchReaderSession } = vi.hoisted(() => ({
  hasSessionCookie: vi.fn(() => false),
  fetchReaderSession: vi.fn(),
}));
vi.mock('~~/server/utils/ssrAuthCache', () => ({ hasSessionCookie }));
vi.mock('~~/server/utils/dictionaryReader', () => ({ fetchReaderSession }));

const {
  enforceIpRateLimit,
  enforceV1RateLimit,
  hasDotSegment,
  v1ApiLimit,
  v1AuthLimit,
  v1SessionIpLimit,
  v1SessionLimit,
} = await import('./v1ProxyPolicy');

const SECRET = 'PxK2s9Qw4mVb7Ld1Rt6Yz0Nh3Jf8Ac5';
const eventWith = (header?: string) =>
  ({ node: { req: { headers: header === undefined ? {} : { 'x-rate-limit-bypass': header } } } }) as never;

beforeEach(() => {
  ipRateLimit.mockReset();
  env.NUXT_RATE_LIMIT_BYPASS_SECRET = '';
});

/**
 * The `/v1` limiter's half of the bypass. The HTML limiter had this door and
 * this one did not, which is what left the end-to-end suite throttled: a run
 * spends far more requests on `/v1` than on renders, and running out showed up
 * as `/v1/search/stats` returning 429 while the results call beside it
 * succeeded -- a page with results, no category tabs and no media sidebar.
 */
describe('enforceIpRateLimit', () => {
  it('counts the request when no secret is configured, whatever is offered', async () => {
    ipRateLimit.mockResolvedValue(undefined);

    await enforceIpRateLimit(eventWith(SECRET), v1ApiLimit);

    // The state production is in: the door does not exist, so the limiter runs.
    expect(ipRateLimit).toHaveBeenCalledTimes(1);
  });

  it('skips the limiter for a caller holding the configured secret', async () => {
    env.NUXT_RATE_LIMIT_BYPASS_SECRET = SECRET;
    ipRateLimit.mockResolvedValue(undefined);

    await enforceIpRateLimit(eventWith(SECRET), v1ApiLimit);

    expect(ipRateLimit).not.toHaveBeenCalled();
  });

  it('still counts a caller offering the wrong secret, or none', async () => {
    env.NUXT_RATE_LIMIT_BYPASS_SECRET = SECRET;
    ipRateLimit.mockResolvedValue(undefined);

    await enforceIpRateLimit(eventWith('not-the-secret'), v1ApiLimit);
    await enforceIpRateLimit(eventWith(undefined), v1ApiLimit);

    expect(ipRateLimit).toHaveBeenCalledTimes(2);
  });

  it('throws what the limiter returns, so the caller answers 429', async () => {
    const tooMany = Object.assign(new Error('Too Many Requests'), { statusCode: 429 });
    ipRateLimit.mockResolvedValue(tooMany);

    await expect(enforceIpRateLimit(eventWith(undefined), v1ApiLimit)).rejects.toBe(tooMany);
  });
});

describe('enforceV1RateLimit', () => {
  beforeEach(() => {
    ipRateLimit.mockResolvedValue(undefined);
    hasSessionCookie.mockReturnValue(true);
    fetchReaderSession.mockReset();
  });

  it('charges a confirmed session to its account, under the per-address ceiling', async () => {
    fetchReaderSession.mockResolvedValue({ user: { id: 42 } });

    await enforceV1RateLimit(eventWith(undefined), 'PUT', '/v1/user/vocabulary/marks/1');

    expect(ipRateLimit.mock.calls).toEqual([
      [expect.anything(), v1SessionIpLimit],
      [expect.anything(), v1SessionLimit, 'user:42'],
    ]);
  });

  it('charges an invented or unreadable cookie to the address like anonymous traffic', async () => {
    fetchReaderSession.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('backend down'));

    await enforceV1RateLimit(eventWith(undefined), 'POST', '/v1/search');
    await enforceV1RateLimit(eventWith(undefined), 'POST', '/v1/search');

    expect(ipRateLimit.mock.calls.filter(([, opts]) => opts === v1ApiLimit)).toHaveLength(2);
    expect(ipRateLimit.mock.calls.some(([, opts]) => opts === v1SessionLimit)).toBe(false);
  });

  it('stops at the address ceiling before checking the cookie', async () => {
    const tooMany = Object.assign(new Error('Too Many Requests'), { statusCode: 429 });
    ipRateLimit.mockResolvedValueOnce(tooMany);

    await expect(enforceV1RateLimit(eventWith(undefined), 'GET', '/v1/polls')).rejects.toBe(tooMany);
    expect(fetchReaderSession).not.toHaveBeenCalled();
  });

  it('keeps anonymous traffic and the auth routes on their address buckets', async () => {
    hasSessionCookie.mockReturnValue(false);
    await enforceV1RateLimit(eventWith(undefined), 'GET', '/v1/polls');
    hasSessionCookie.mockReturnValue(true);
    await enforceV1RateLimit(eventWith(undefined), 'POST', '/v1/auth/sign-out');

    expect(ipRateLimit.mock.calls).toEqual([
      [expect.anything(), v1ApiLimit],
      [expect.anything(), v1AuthLimit],
    ]);
    expect(fetchReaderSession).not.toHaveBeenCalled();
  });
});

describe('hasDotSegment', () => {
  it.each(['/v1/../x', '/v1/%2e%2e/x', '/v1/.%2E/x', '/v1/%2E/x', '/v1/a/..%2fb', '/v1/a/%2e%2e%5cb'])(
    'flags %s',
    (path) => {
      expect(hasDotSegment(path)).toBe(true);
    },
  );

  it.each(['/v1/search', '/v1/media/k-on..', '/v1/media/.hidden', '/v1/search?next=../x', '/v1/bad/%zz'])(
    'leaves %s alone',
    (path) => {
      expect(hasDotSegment(path)).toBe(false);
    },
  );
});
