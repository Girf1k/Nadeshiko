import { createError, getQuery, getRouterParam, type H3Event, setResponseHeader } from 'h3';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { logger } from '~~/server/utils/logger';
import { nadeshikoDictionary } from '~~/server/utils/dictionary/nadeshiko';
import { DictionaryError, type WordQuery } from '~~/server/utils/dictionary/types';
import { customDictionaryStack, readerCookie } from '~~/server/utils/dictionaryReader';
import { shapeWordAnswer } from '~~/server/utils/dictionaryNames';
import { DICTIONARY_CACHE_SECONDS, dictionaryLocale, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';

// Identify with reading/POS hints: bare-lemma lookup ignores homograph context. Return ranked alternatives because
// the reader may need to choose. This route owns caching, custom-dictionary bypass and HTTP statuses.

// Everything the answer depends on. The cache key is built from this alone, so parameters the handler never
// reads (including the browser's `stack` key) cannot split shared entries.
function lookupQuery(event: H3Event): WordQuery | null {
  const lemma = getRouterParam(event, 'lemma');
  if (!lemma) return null;

  const params = getQuery(event);
  // Clamp label locales to supported values; definitions include all languages and callers select their own.
  const locale = dictionaryLocale(params.locale);

  // Omit blank hints; unknown differs from an explicit empty value.
  const query: WordQuery = { lemma, locale };
  for (const key of ['surface', 'reading', 'pos'] as const) {
    const value = String(params[key] ?? '').trim();
    if (value) query[key] = value;
  }

  return query;
}

function lookupCacheKey(event: H3Event): string {
  const query = lookupQuery(event);
  if (!query) return 'missing-lemma';
  return stableCacheKey(query.locale, query.lemma, query.surface ?? '', query.reading ?? '', query.pos ?? '');
}

/** A reader's own uploaded Yomitan dictionaries bypass the shared cache. */
async function usesReaderStack(event: H3Event): Promise<boolean> {
  return (await customDictionaryStack(event)).hasStack;
}

const handler = defineEventHandler(async (event) => {
  const query = lookupQuery(event);
  if (!query) throw createError({ statusCode: 400, statusMessage: 'lemma is required' });
  const { lemma } = query;

  // Resolve reader-specific stack only on a cache miss.
  const custom = await customDictionaryStack(event);
  const forwardedCookie = custom.hasStack ? readerCookie(event) || undefined : undefined;
  const answeredAsReader = Boolean(forwardedCookie);

  try {
    const answer = await nadeshikoDictionary.identify(query, {
      ...(forwardedCookie ? { readerCookie: forwardedCookie } : {}),
    });

    const body = shapeWordAnswer(answer, answeredAsReader);
    // Custom stacks include private uploads; only default answers can be shared-cached. An answer still missing one
    // of the reader's dictionaries is cached nowhere.
    setResponseHeader(
      event,
      'cache-control',
      answer.pending
        ? 'no-store'
        : custom.hasStack
          ? `private, max-age=${DICTIONARY_CACHE_SECONDS}`
          : `public, max-age=${DICTIONARY_CACHE_SECONDS}`,
    );
    return body;
  } catch (error: unknown) {
    // Keep our no-entry 404 separate from upstream failure classification.
    if ((error as { statusCode?: number })?.statusCode === 404) throw error;

    const failure = error instanceof DictionaryError ? error : undefined;

    if (failure?.kind === 'misconfigured') {
      logger.error({ lemma }, 'The dictionary answered with a configuration error -- check the internal proxy secret');
      throw createError({ statusCode: 502, statusMessage: 'Dictionary lookup failed' });
    }

    logger.warn({ lemma, status: failure?.status, err: failure?.upstream ?? error }, 'Dictionary identify failed');
    // Optional enrichment failures are retryable 503s, not missing words. no-store prevents caching an outage for a day.
    throw dictionaryUnavailable(event, 'Dictionary temporarily unavailable');
  }
});

// Cache only shared answers; readers with custom dictionaries bypass server caching.
// Browser-private caching covers repeated custom-stack lookups without risking cross-reader dictionary leakage.
export default defineCachedEventHandler(handler, {
  swr: true,
  maxAge: DICTIONARY_CACHE_SECONDS,
  shouldBypassCache: usesReaderStack,
  getKey: lookupCacheKey,
});
