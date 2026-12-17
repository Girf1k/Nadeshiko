import { getRouterParam, setResponseHeader } from 'h3';
import { apiErrorStatus } from '~/utils/apiError';
import { stableCacheKey } from '~~/server/utils/cacheKey';
import { dictionaryUnavailable } from '~~/server/utils/dictionaryRoute';
import { buildInternalBackendHeaders, internalBackendUrl } from '~~/server/utils/internalBackend';
import { logger } from '~~/server/utils/logger';

/** Figures for one episode of a title (task 72), the same for every reader. */
export interface EpisodeStats {
  episode: number;
  segments: number;
  durationMs: number;
  /** How long its segments last, so roughly how long people speak. */
  speechMs: number;
  /** Word occurrences, each word once per segment. */
  words: number;
  uniqueWords: number;
  charsPerMinute: number;
  averageSegmentChars: number;
  /** Coverage (%) of a reader who knows our 1k / 3k / 5k / 10k most frequent words. */
  estimates: { k1000: number; k3000: number; k5000: number; k10000: number };
  difficulty: 'easy' | 'medium' | 'hard';
  thumbnailUrl: string | null;
}

const PUBLIC_ID = /^[A-Za-z0-9_-]{12}$/;
const TIMEOUT_MS = 8000;
/** A title's figures only change when it is ingested again. */
const CACHE_SECONDS = 60 * 60;

// Every episode's figures for /media/<slug>/episodes, from a server-only backend route.
const handler = defineEventHandler(async (event): Promise<EpisodeStats[]> => {
  const publicId = getRouterParam(event, 'publicId') ?? '';
  if (!PUBLIC_ID.test(publicId)) throw createError({ statusCode: 400, statusMessage: 'Invalid media id' });

  const config = useRuntimeConfig();
  try {
    const answer = await $fetch<{ episodes: EpisodeStats[] }>(
      internalBackendUrl(config, `/v1/media/${publicId}/episode-stats`),
      { headers: buildInternalBackendHeaders(config), timeout: TIMEOUT_MS },
    );
    setResponseHeader(event, 'cache-control', `public, max-age=${CACHE_SECONDS}`);
    return answer.episodes;
  } catch (error: unknown) {
    if (apiErrorStatus(error) === 404) throw createError({ statusCode: 404, statusMessage: 'Media Not Found' });
    logger.warn({ publicId, err: error }, 'Episode stats lookup failed');
    throw dictionaryUnavailable(event, 'Episode figures temporarily unavailable');
  }
});

export default defineCachedEventHandler(handler, {
  name: 'media-episode-stats',
  swr: true,
  maxAge: CACHE_SECONDS,
  getKey: (event) => stableCacheKey(getRouterParam(event, 'publicId') ?? ''),
});
