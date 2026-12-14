import { createError, defineEventHandler, getRequestHeader, readBody, setResponseHeader } from 'h3';
import { z } from 'zod';
import { dictionaryLookupLimit, enforceIpRateLimit } from '~~/server/utils/v1ProxyPolicy';
import { nadeshikoDictionary } from '~~/server/utils/dictionary/nadeshiko';
import { customDictionaryStack, readerCookie } from '~~/server/utils/dictionaryReader';
import { shapeWordAnswer } from '~~/server/utils/dictionaryNames';

const hint = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .refine((s) => !s.includes('\0'));
const batch = z
  .object({
    locale: z.enum(['en', 'es']),
    words: z
      .array(
        z
          .object({
            lemma: hint(100).refine((s) => s.length > 0),
            surface: hint(100),
            reading: hint(200),
            pos: hint(16),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();

// Cap speculative work independently of ordinary clicks. No queue across readers.
let active = 0;
const MAX_BATCHES = 3;
const MAX_BYTES = 128 * 1024;

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'private, no-store');
  const length = Number(getRequestHeader(event, 'content-length'));
  if (!(length > 0 && length <= 16_384) || !getRequestHeader(event, 'content-type')?.startsWith('application/json')) {
    throw createError({ statusCode: 400, statusMessage: 'Expected a bounded JSON batch' });
  }
  await enforceIpRateLimit(event, {
    ...dictionaryLookupLimit,
    route: 'api.dictionary.prefetch',
    max: Math.max(1, Math.floor(dictionaryLookupLimit.max / 8)),
  });
  const parsed = batch.safeParse(await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid word batch' });
  if (active >= MAX_BATCHES) return { answers: [] };

  active++;
  try {
    const { words, locale } = parsed.data;
    const stack = await customDictionaryStack(event);
    const cookie = stack.hasStack ? readerCookie(event) : '';
    if (stack.hasStack && !cookie) return { answers: [] };
    const answers = new Array<ReturnType<typeof shapeWordAnswer> | null>(words.length).fill(null);
    let remaining = MAX_BYTES - 128;
    const seen = new Set<string>();
    const deadline = Date.now() + 1000;
    // At most two upstream calls per batch at a time. Skip incomplete entries,
    // never truncate a dictionary or change its position in the response.
    for (let i = 0; i < words.length; i += 2) {
      if (remaining <= 0 || Date.now() >= deadline || event.node.res.destroyed) break;
      await Promise.all(
        words.slice(i, i + 2).map(async (word, offset) => {
          const key = JSON.stringify(word);
          if (seen.has(key)) return;
          seen.add(key);
          try {
            const answer = await nadeshikoDictionary.identify(
              { ...word, locale },
              cookie ? { readerCookie: cookie } : {},
            );
            if (!answer.candidates.length || answer.pending || (answer.stackFingerprint ?? null) !== stack.fingerprint)
              return;
            const shaped = shapeWordAnswer(answer, stack.hasStack);
            const bytes = Buffer.byteLength(JSON.stringify(shaped));
            remaining -= bytes;
            if (remaining >= 0) answers[i + offset] = shaped;
          } catch {
            // A failed prediction can still be looked up through the ordinary route.
          }
        }),
      );
    }
    return { answers };
  } finally {
    active--;
  }
});
