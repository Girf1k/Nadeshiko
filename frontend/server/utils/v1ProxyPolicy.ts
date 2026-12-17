import { getRequestHeader, type H3Event } from 'h3';
import { env } from '~~/config/env';
import { ipRateLimit, type IpRateLimitOptions } from '~~/server/utils/ipRateLimit';
import { presentsBypassSecret, RATE_LIMIT_BYPASS_HEADER } from '~~/server/utils/rateLimitBypass';
import { normalizeExpressPath } from '~~/server/utils/serverOnlyProxyRoute';
import { hasSessionCookie } from '~~/server/utils/ssrAuthCache';
import { fetchReaderSession } from '~~/server/utils/dictionaryReader';

const WINDOW_MS_DEFAULT = 60_000;

export const v1AuthLimit: IpRateLimitOptions = {
  route: 'v1.auth',
  windowMs: WINDOW_MS_DEFAULT,

  max: env.NUXT_RATE_LIMIT_V1_AUTH_MAX,
};

export const v1ApiLimit: IpRateLimitOptions = {
  route: 'v1.api',
  windowMs: WINDOW_MS_DEFAULT,

  max: env.NUXT_RATE_LIMIT_V1_API_MAX,
};

/**
 * A signed-in reader's own budget for the general API, keyed by account rather than address: searching, opening words
 * and marking them runs to ~100 calls a minute for an active reader, and readers behind one address (mobile carriers,
 * universities, VPNs) must not spend each other's.
 */
export const v1SessionLimit: IpRateLimitOptions = {
  route: 'v1.session',
  windowMs: WINDOW_MS_DEFAULT,
  max: env.NUXT_RATE_LIMIT_V1_SESSION_MAX,
};

/**
 * What one address may send in total while presenting session cookies. The cookie is checked against the backend
 * before it earns `v1SessionLimit`, but each check of a new cookie is itself a backend call: this ceiling bounds both
 * a client rotating invented cookies and the lookups that costs.
 */
export const v1SessionIpLimit: IpRateLimitOptions = {
  route: 'v1.session-ip',
  windowMs: WINDOW_MS_DEFAULT,
  max: env.NUXT_RATE_LIMIT_V1_SESSION_IP_MAX,
};

export const v1FeedbackLimit: IpRateLimitOptions = {
  route: 'v1.feedback',
  windowMs: WINDOW_MS_DEFAULT,
  // Separate bucket: unauthenticated feedback queues email and needs a stricter abuse budget.
  max: env.NUXT_RATE_LIMIT_V1_FEEDBACK_MAX,
};

export const dictionaryLookupLimit: IpRateLimitOptions = {
  route: 'api.dictionary',
  windowMs: WINDOW_MS_DEFAULT,
  // Every distinct hint combination is a fresh lookup, so the server cache alone cannot absorb a flood.
  max: env.NUXT_RATE_LIMIT_DICTIONARY_MAX,
};

// Nitro routes case-sensitively but Express does not, so `/v1/Feedback` reaches the feedback handler through a
// looser catch-all. Choose the bucket from the path Express will route (the forwarded, dot-resolved pathname).
export function v1LimitFor(method: string, pathname: string): IpRateLimitOptions {
  const path = normalizeExpressPath(pathname);
  if (path === '/v1/auth' || path.startsWith('/v1/auth/')) return v1AuthLimit;
  if (method.toUpperCase() === 'POST' && path === '/v1/feedback') return v1FeedbackLimit;
  return v1ApiLimit;
}

// URL parsing resolves `..`, `%2e%2e` and `.%2E` before forwarding, so the route Nitro picked from the raw path
// is not the one the backend runs. No API path legitimately contains a dot segment.
export function hasDotSegment(rawPath: string): boolean {
  const pathname = rawPath.split('?', 1)[0] ?? '';
  return pathname.split('/').some((segment) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    return decoded.split(/[/\\]/).some((part) => part === '.' || part === '..');
  });
}

// Use the HTML limiter's bypass for E2E requests from one runner. No configured secret means no bypass.
export async function enforceIpRateLimit(event: H3Event, opts: IpRateLimitOptions): Promise<void> {
  if (presentsBypassSecret(getRequestHeader(event, RATE_LIMIT_BYPASS_HEADER), env.NUXT_RATE_LIMIT_BYPASS_SECRET)) {
    return;
  }

  const err = await ipRateLimit(event, opts);
  if (err) throw err;
}

/** The account behind the request's session cookie, or null when there is none, it is invalid, or the check failed. */
async function sessionSubject(event: H3Event): Promise<string | null> {
  try {
    const id = (await fetchReaderSession(event))?.user?.id;
    return id === undefined || id === null || id === '' ? null : `user:${id}`;
  } catch {
    return null;
  }
}

/**
 * The browser `/v1` proxy's limit. Auth and feedback keep their address buckets. General API calls with a session
 * the backend confirms are charged to that account (`v1SessionLimit`) under a per-address ceiling
 * (`v1SessionIpLimit`); anything else, an invalid cookie included, is charged to the address (`v1ApiLimit`).
 */
export async function enforceV1RateLimit(event: H3Event, method: string, pathname: string): Promise<void> {
  const opts = v1LimitFor(method, pathname);
  if (opts !== v1ApiLimit || !hasSessionCookie(event)) return enforceIpRateLimit(event, opts);
  if (presentsBypassSecret(getRequestHeader(event, RATE_LIMIT_BYPASS_HEADER), env.NUXT_RATE_LIMIT_BYPASS_SECRET)) {
    return;
  }
  const ceiling = await ipRateLimit(event, v1SessionIpLimit);
  if (ceiling) throw ceiling;
  const subject = await sessionSubject(event);
  const err = subject ? await ipRateLimit(event, v1SessionLimit, subject) : await ipRateLimit(event, v1ApiLimit);
  if (err) throw err;
}
