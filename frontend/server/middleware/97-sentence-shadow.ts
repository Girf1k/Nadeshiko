import { channel } from 'node:diagnostics_channel';
import {
  getCookie,
  getRequestHeader,
  getRequestURL,
  defineEventHandler,
  setResponseHeader,
  setResponseStatus,
} from 'h3';
import { metrics } from '@opentelemetry/api';
import { env } from '~~/config/env';
import { CRAWL_GUARD_PATH } from '~~/route-normalization.mjs';
import { presentsBypassSecret, RATE_LIMIT_BYPASS_HEADER } from '~~/server/utils/rateLimitBypass';
import { hasSessionCookie } from '~~/server/utils/ssrAuthCache';
import { fetchReaderSession } from '~~/server/utils/dictionaryReader';
import { isVerifiedCrawler } from '~~/server/utils/verifiedCrawler';

const shadow = channel('nadeshiko.sentence.shadow.v1');
const throttled = metrics
  .getMeter('nadeshiko-frontend')
  .createCounter('sentence.crawl.throttled', { unit: '{request}' });

export default defineEventHandler(async (event) => {
  if (!shadow.hasSubscribers || event.method !== 'GET') return;
  const path = getRequestURL(event).pathname;
  if (!CRAWL_GUARD_PATH.test(path)) return;
  if (presentsBypassSecret(getRequestHeader(event, RATE_LIMIT_BYPASS_HEADER), env.NUXT_RATE_LIMIT_BYPASS_SECRET))
    return;
  const ip = getRequestHeader(event, 'cf-connecting-ip')?.trim();
  const agent = getRequestHeader(event, 'user-agent');
  if (!ip || !agent || isVerifiedCrawler(ip, agent)) return;
  const session = hasSessionCookie(event);
  // No cross-worker failure should take the reader path down.
  const retry = await new Promise<number>((resolve) => {
    const input = {
      path,
      ip,
      agent,
      session,
      clearance: getCookie(event, 'cf_clearance'),
      cancel: () => {},
      done: (seconds: number) => {
        clearTimeout(timer);
        resolve(seconds);
      },
    };
    const timer = setTimeout(() => {
      input.cancel();
      resolve(0);
    }, 100);
    shadow.publish(input);
  });
  if (!retry) return;
  // Only check identity for would-be refusals. A cookie name alone cannot authorize a render.
  if (session) {
    try {
      if ((await fetchReaderSession(event))?.user) return;
    } catch {
      return;
    }
  }
  throttled.add(1);
  setResponseStatus(event, 429, 'Too Many Requests');
  setResponseHeader(event, 'Retry-After', String(retry));
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseHeader(event, 'CDN-Cache-Control', 'no-store');
  setResponseHeader(event, 'X-Nd-Admission', 'sentence-throttled');
  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
  return 'Too many sentence pages. Please wait before trying again.';
});
