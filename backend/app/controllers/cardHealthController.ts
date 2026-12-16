import type { Request, Response } from 'express';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  analyzeExamples,
  cardHealthAnalysisVersion,
  encodeIdDeltas,
  unknownWords,
} from '@app/services/vocabulary/cardHealthAnalysis';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { cardRescueQuota, type RescueOperation } from '@app/services/vocabulary/cardRescueQuota';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';
import { CARD_HEALTH_EXAMPLE_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { logger } from '@config/log';
import { AppDataSource } from '@config/database';
import { readBoundedInt } from '@app/controllers/readRequestInt';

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
      const analyses = await analyzeExamples(examples);
      stage = 'version';
      const analysis = await cardHealthAnalysisVersion(AppDataSource);
      return {
        analysis,
        results: analyses.map((result) => {
          if (!result) return null;
          // Free accounts check presence only: the words of a sentence are the personalized difficulty report.
          if (!unlimited) return { present: result.present, unknown: [] };
          // `unknown` serves tabs opened before `tokens` existed; current clients compute it from `tokens`.
          return { present: result.present, unknown: unknownWords(result, vocabulary), tokens: result.tokens };
        }),
      };
    });
    if (slot.busy) {
      res.sendStatus(503);
      return;
    }
    if (!slot.value) {
      res.sendStatus(422);
      return;
    }
    res.json(slot.value);
  } catch (err) {
    // Never log private examples or error messages that could contain them.
    logger.warn({ stage, errorType: err instanceof Error ? err.name : 'unknown' }, 'Card Health sentence check failed');
    res.sendStatus(503);
  }
}

/**
 * What the browser needs to turn cached sentence analyses into a reader's unknown words, without sending a sentence
 * again: the analysis version, and the vocabulary at its current revision. `?revision=` is the revision the browser
 * already holds; when it is current the sets are left out. Only for readers with Smart Search, who are the only ones
 * given `tokens`.
 */
export async function handleCardHealthVocabulary(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.sendStatus(401);
    return;
  }
  const held = req.query.revision === undefined ? null : readBoundedInt(req.query.revision, REVISION_BOUNDS);
  if (req.query.revision !== undefined && held === null) {
    res.sendStatus(400);
    return;
  }
  const [{ unlimited }, analysis, revision] = await Promise.all([
    resolveUserSmartSearchAccess(user),
    cardHealthAnalysisVersion(AppDataSource),
    currentVocabularyRevision(user.id),
  ]);
  if (!unlimited || held === revision) {
    res.json({ analysis, revision });
    return;
  }
  const vocabulary = await getCachedUserVocabulary(AppDataSource, user.id, revision);
  res.json({
    analysis,
    revision,
    known: encodeIdDeltas(vocabulary.knownSet),
    ignored: encodeIdDeltas(vocabulary.ignoredSet),
  });
}

const REVISION_BOUNDS = { min: 0, max: 2_147_483_647, fallback: 0 };

/** Read from the row, not `req.user`: the auth cache can lag a word marked a moment ago. */
async function currentVocabularyRevision(userId: number): Promise<number> {
  const [row]: Array<{ vocabulary_revision: number }> = await AppDataSource.query(
    'SELECT vocabulary_revision FROM "User" WHERE id = $1',
    [userId],
  );
  return row?.vocabulary_revision ?? 0;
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
