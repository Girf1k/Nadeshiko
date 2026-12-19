import { getQuery, getRouterParam, setResponseHeader } from 'h3';
import type { EpisodeWordList } from '~/utils/episodePrep';
import { apiErrorStatus } from '~/utils/apiError';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { dictionaryLocale, dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { logger } from '~~/server/utils/logger';

const PUBLIC_ID = /^[A-Za-z0-9_-]{12}$/;
const TIMEOUT_MS = 8000;
/** An episode's words only change when the title is ingested again or the dictionary is refreshed. */
const CACHE_SECONDS = 60 * 60;

function input(event: Parameters<typeof getRouterParam>[0]) {
  const publicId = getRouterParam(event, 'publicId') ?? '';
  const raw = getRouterParam(event, 'episode') ?? '';
  // 0 is a real episode: movies and specials.
  const episode = /^\d{1,5}$/.test(raw) ? Number(raw) : -1;
  return { publicId, episode, locale: dictionaryLocale(getQuery(event).locale) };
}

// One episode's words for the prep panel (task 72), from a server-only backend route. The same for every reader.
const handler = defineEventHandler(async (event): Promise<EpisodeWordList> => {
  const { publicId, episode, locale } = input(event);
  if (!PUBLIC_ID.test(publicId) || episode < 0)
    throw createError({ statusCode: 400, statusMessage: 'Invalid episode' });

  const config = useRuntimeConfig();
  try {
    const answer = await $fetch<EpisodeWordList>(
      internalBackendUrl(config, `/v1/media/${publicId}/episodes/${episode}/words`),
      { query: { locale }, headers: buildInternalBackendHeaders(config), timeout: TIMEOUT_MS },
    );
    setResponseHeader(event, 'cache-control', `public, max-age=${CACHE_SECONDS}`);
    return answer;
  } catch (error: unknown) {
    if (apiErrorStatus(error) === 404) throw createError({ statusCode: 404, statusMessage: 'Episode Not Found' });
    logger.warn({ publicId, episode, err: error }, 'Episode words lookup failed');
    throw dictionaryUnavailable(event, 'Episode words temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  name: 'media-episode-words-v2',
  swr: true,
  maxAge: CACHE_SECONDS,
  getKey: (event) => {
    const { publicId, episode, locale } = input(event);
    return stableCacheKey(publicId, String(episode), locale);
  },
});
