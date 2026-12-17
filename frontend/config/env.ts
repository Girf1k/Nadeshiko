import { z } from 'zod/v4';

const optionalString = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  });

/** Scripts opt in with the string "1". Anything else, including unset, stays off. */
const oneFlag = z
  .string()
  .optional()
  .transform((value) => value === '1');

/** A worker count that is missing or not a positive integer is "not configured", not a boot failure. */
const workerCount = z.preprocess((value) => {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : undefined;
}, z.number().int().positive().optional());

const envSchema = z.object({
  NUXT_RELEASE_SHA: z.string().trim().default('unknown'),
  NUXT_PUBLIC_ENVIRONMENT: z.preprocess(
    (val) => (val === '' ? undefined : val),
    z.enum(['local', 'development', 'production']).default('production'),
  ),
  NUXT_BACKEND_INTERNAL_URL: z.string().trim().default(''),
  NUXT_NADESHIKO_API_KEY: z.string().trim().default(''),
  // Exempts proxied backend requests from its per-IP limiter; match INTERNAL_PROXY_SECRET.
  NUXT_INTERNAL_PROXY_SECRET: z.string().trim().default(''),
  // E2E bypass for HTML and /v1 IP limits and SSR admission; prevents throttling
  // from masquerading as feature failures. Empty disables it; never set in production.
  NUXT_RATE_LIMIT_BYPASS_SECRET: z.string().trim().default(''),
  NUXT_BACKEND_HOST_HEADER: optionalString,
  NUXT_MEDIA_FILES_PATH: optionalString,
  // Persist old /_nuxt/* assets across deploys for open tabs (assetArchive.ts).
  // Use a mounted path outside the image; empty disables the archive in dev/CI.
  NUXT_ASSET_ARCHIVE_DIR: z.string().trim().default(''),
  NUXT_SITEMAP_SNAPSHOT_DIR: z.string().trim().default(''),
  // Retention days vary with deploy frequency; see ASSET_ARCHIVE_RETENTION_DAYS.
  NUXT_ASSET_ARCHIVE_DAYS: z.coerce.number().int().positive().default(30),
  NUXT_RATE_LIMIT_V1_AUTH_MAX: z.coerce.number().int().positive().default(30),
  NUXT_RATE_LIMIT_V1_API_MAX: z.coerce.number().int().positive().default(120),
  // A signed-in reader's own /v1 budget, and what one address may send in total while presenting session cookies.
  NUXT_RATE_LIMIT_V1_SESSION_MAX: z.coerce.number().int().positive().default(300),
  NUXT_RATE_LIMIT_V1_SESSION_IP_MAX: z.coerce.number().int().positive().default(900),
  // Separate low budget for unauthenticated feedback writes, which each queue an email.
  NUXT_RATE_LIMIT_V1_FEEDBACK_MAX: z.coerce.number().int().positive().default(5),
  // Word-card and kanji lookups by readers; hovering through a long page stays well below this.
  NUXT_RATE_LIMIT_DICTIONARY_MAX: z.coerce.number().int().positive().default(120),
  NUXT_RATE_LIMIT_HTML_MAX: z.coerce.number().int().positive().default(60),
  // Per-process SSR admission cap: excess gets 503. Workers cannot share event-loop
  // capacity; see server/middleware/99-ssr-admission.ts for default sizing.
  NUXT_SSR_MAX_INFLIGHT: z.coerce.number().int().positive().default(8),
  // Optional cap for bulk crawlers inside NUXT_SSR_MAX_INFLIGHT; defaults to min(3, floor(max/2))
  // so humans and live unfurlers always keep dedicated render slots.
  NUXT_SSR_BOT_MAX_INFLIGHT: workerCount,
  LOG_LEVEL: optionalString,
  // Set by the process supervisor when Nitro actually forked. Reading it ad hoc, and trusting it when no worker
  // was forked, divided every limit by 3 in production. `perWorkerShare` still ignores it unless `cluster.isWorker`.
  NITRO_CLUSTER_WORKERS: workerCount,
  // Operational HTTP caching. Off unless the edge is known to preserve ETags. Not a product feature.
  NUXT_HTML_CONDITIONAL_GET: oneFlag,
  // Operational process role: the sitemap publisher runs Nitro in production mode and must not serve readers.
  NADESHIKO_SITEMAP_GENERATOR: oneFlag,
  // Operational telemetry for that same process. It must not report fixture errors to PostHog.
  NADESHIKO_POSTHOG_DISABLED: oneFlag,
});

export const env: Readonly<z.infer<typeof envSchema>> = Object.freeze(envSchema.parse(process.env));
