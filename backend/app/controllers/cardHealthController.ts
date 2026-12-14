import type { Request, Response } from 'express';
import { segmentParser } from '@app/services/parser';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import { isCountableToken, tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { cardRescueQuota, type RescueOperation } from '@app/services/vocabulary/cardRescueQuota';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';
import { CARD_HEALTH_EXAMPLE_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { logger } from '@config/log';
import { AppDataSource } from '@config/database';

interface Example {
  word: string;
  sentence: string;
}

function validExample(value: unknown): value is Example {
  if (!value || typeof value !== 'object') return false;
  const { word, sentence } = value as Partial<Example>;
  return (
    typeof word === 'string' &&
    !!word.trim() &&
    word.length <= 80 &&
    typeof sentence === 'string' &&
    !!sentence.trim() &&
    sentence.length <= 400
  );
}

// Only receive the example and its target. No Anki identifiers, media or other fields.
export async function checkCardExamples(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.sendStatus(401);
    return;
  }
  const examples: unknown = req.body?.examples;
  if (
    !Array.isArray(examples) ||
    !examples.length ||
    examples.length > CARD_HEALTH_EXAMPLE_BATCH_SIZE ||
    !examples.every(validExample)
  ) {
    res.sendStatus(400);
    return;
  }
  let stage = 'access';
  try {
    const { unlimited } = await resolveUserSmartSearchAccess(user);
    const slot = await smartSearchSemaphore.run(async () => {
      stage = 'vocabulary';
      const vocabulary = await getCachedUserVocabulary(AppDataSource, user.id, user.vocabularyRevision ?? 0);
      if (!vocabulary.knownSet.size) return null;
      stage = 'parser';
      const parsed = await segmentParser.parse(examples.flatMap(({ sentence, word }) => [sentence, word]));
      stage = 'dictionary';
      const ids = await attributeTokensOnDemand(parsed.flat());
      return examples.map(({ word, sentence }, i) => {
        const tokens = parsed[2 * i] ?? [];
        const target = parsed[2 * i + 1] ?? [];
        if (!tokens.length || !target.length) return null;
        const targetIds = new Set(target.map((t) => ids.get(tokenAttributionCacheKey(t))).filter(Boolean));
        const matches = (t: (typeof tokens)[number]) =>
          t.d === word ||
          t.s === word ||
          (target.length === 1 && (t.d === target[0]?.d || targetIds.has(ids.get(tokenAttributionCacheKey(t)))));
        const present =
          sentence.includes(word) ||
          tokens.some(matches) ||
          tokens.some((_, start) => target.every((part, j) => !!part.d && part.d === tokens[start + j]?.d));
        if (!unlimited) return { present, unknown: [] };
        const unknown = new Map<number, string>();
        for (const token of tokens) {
          if (!isCountableToken(token)) continue;
          const id = ids.get(tokenAttributionCacheKey(token));
          if (
            token.d === word ||
            token.s === word ||
            (target.length === 1 && (token.d === target[0]?.d || targetIds.has(id)))
          )
            continue;
          if (!id || targetIds.has(id) || vocabulary.knownSet.has(id) || vocabulary.ignoredSet.has(id)) continue;
          unknown.set(id, token.d || token.s);
        }
        return { present, unknown: [...unknown.values()] };
      });
    });
    if (slot.busy) {
      res.sendStatus(503);
      return;
    }
    if (!slot.value) {
      res.sendStatus(422);
      return;
    }
    res.json({ results: slot.value });
  } catch (err) {
    // Never log private examples or error messages that could contain them.
    logger.warn({ stage, errorType: err instanceof Error ? err.name : 'unknown' }, 'Card Health sentence check failed');
    res.sendStatus(503);
  }
}

export async function handleCardRescueQuota(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    res.sendStatus(401);
    return;
  }
  let operation: RescueOperation | undefined;
  if (req.method === 'POST') {
    const { action, id } = req.body ?? {};
    if (
      !['reserve', 'confirm', 'release'].includes(action) ||
      typeof id !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
    ) {
      res.sendStatus(400);
      return;
    }
    operation = { action, id };
  }
  const { unlimited } = await resolveUserSmartSearchAccess(req.user);
  res.json(await cardRescueQuota(AppDataSource, req.user.id, unlimited, operation));
}
