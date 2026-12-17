/**
 * Background AnkiConnect import.
 *
 * The browser reads Anki and uploads the notes in chunks. Each chunk is staged in `UserVocabularyImportChunk` under
 * one `UserVocabularyImport` row and answered at once; the last chunk queues a pg-boss job that matches every note,
 * replaces the reader's Anki vocabulary in one transaction and merges the profile once. Nothing is written to the
 * vocabulary until that job, and a failure inside it rolls everything back, so the previous list stays whole.
 */

import type { DataSource, EntityManager } from 'typeorm';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { captureVocabularyImportJob } from '@app/services/analytics/posthog';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { getOptionalPgBoss } from '@app/workers/pgBossClient';
import { VOCABULARY_ANKI_IMPORT_QUEUE } from '@app/workers/queueNames';
import { countUnmatchedByReason, matchAnkiItems, type AnkiMatchResult, type AnkiNoteItem } from './importers';
import { replaceSourceVocabulary } from './repository';
import { VOCAB_STATE, type MergedVocabularyProfile, type VocabStateCode } from './types';

/** Notes per uploaded chunk. The browser sends 2,000; the cap keeps one request well inside the JSON body limit. */
export const MAX_ANKI_CHUNK_ITEMS = 5_000;
/** Notes per import, across every chunk. Staged chunks are held in the DB and the job loads them all into the web
 *  process, so the total is bounded; 100,000 is twice the old per-request cap and past any real vocabulary deck. */
export const MAX_ANKI_IMPORT_ITEMS = 100_000;
/** Chunks per import: the browser's 2,000-note chunks reach MAX_ANKI_IMPORT_ITEMS in 50. */
export const MAX_ANKI_CHUNKS = 100;
/** Review-queue rows kept per kind (unmatched, ambiguous), as before. */
const MAX_REVIEW_ROWS = 2_000;
/** A field longer than this is not a word; keep staged rows small. */
const MAX_FIELD_LENGTH = 400;
/** Uploads abandoned this long ago (tab closed mid-upload) are cancelled and their chunks dropped. */
const STALE_UPLOAD_MS = 6 * 60 * 60 * 1000;
/** The queue's `expireInSeconds`: pg-boss fails a job still running after this long. */
export const ANKI_IMPORT_JOB_EXPIRE_SECONDS = 900;
/** The worker refreshes a running job's heartbeat; pg-boss fails the job once it goes this long without one (the
 *  process died, e.g. in a deploy) and copies it to the dead letter queue (`failLostAnkiImport`). */
export const ANKI_IMPORT_JOB_HEARTBEAT_SECONDS = 120;
/** Boot-time safety net for an import no job will ever settle (`failInterruptedAnkiImports`). */
const INTERRUPTED_IMPORT_SECONDS = 60 * 60;

export type AnkiImportStatusName = 'reading' | 'processing' | 'applied' | 'failed' | 'cancelled';

export interface AnkiImportConfig {
  decksQuery?: string;
  noteType?: string;
  wordField?: string;
  readingField?: string;
  matureIntervalDays?: number;
  includeSuspended?: boolean;
}

export interface AnkiImportStatus {
  importId: number;
  status: AnkiImportStatusName;
  chunkTotal: number;
  chunksReceived: number;
  totalItems: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
  skipped: number;
  durationMs: number | null;
  /** A stable code for the UI; details stay in the server log. */
  error: string | null;
}

export interface AnkiApplyOutcome {
  result: AnkiMatchResult;
  merged: MergedVocabularyProfile & { revision: number };
}

export class AnkiImportError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Queryable = Pick<DataSource, 'query'> | EntityManager;

function toInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function clampString(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_FIELD_LENGTH) : '';
}

/** Keeps only the fields the matcher reads, so a staged chunk is the shape the job expects and nothing else. */
export function sanitizeAnkiItems(raw: unknown): AnkiNoteItem[] | null {
  if (!Array.isArray(raw)) return null;
  const items: AnkiNoteItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const e = entry as Record<string, unknown>;
    const reading = clampString(e.rawReading);
    items.push({
      noteId: toInt(e.noteId),
      rawWord: clampString(e.rawWord),
      ...(reading ? { rawReading: reading } : {}),
      intervalDays: Math.max(0, toInt(e.intervalDays)),
      reps: Math.max(0, toInt(e.reps)),
      lapses: Math.max(0, toInt(e.lapses)),
      isLeech: e.isLeech === true,
      cardCount: Math.max(0, toInt(e.cardCount)),
      suspendedCount: Math.max(0, toInt(e.suspendedCount)),
      suspended: e.suspended === true,
    });
  }
  return items;
}

export function sanitizeAnkiConfig(raw: unknown): AnkiImportConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 1_000) : undefined);
  const mature = Number(c.matureIntervalDays);
  return {
    decksQuery: str(c.decksQuery),
    noteType: str(c.noteType),
    wordField: str(c.wordField),
    readingField: str(c.readingField),
    matureIntervalDays: Number.isFinite(mature) && mature > 0 ? Math.min(3650, Math.round(mature)) : undefined,
    includeSuspended: c.includeSuspended === true,
  };
}

/** One multi-row insert for the review queue instead of a round trip per note. */
async function insertReviewRows(db: Queryable, userId: number, result: AnkiMatchResult): Promise<void> {
  const rows = [
    ...result.unmatched
      .slice(0, MAX_REVIEW_ROWS)
      .map((u) => ({ noteId: u.noteId, raw: u.raw, reason: u.reason, candidates: '' })),
    ...result.ambiguous
      .slice(0, MAX_REVIEW_ROWS)
      .map((a) => ({ noteId: a.noteId, raw: a.raw, reason: 'ambiguous', candidates: a.candidates.join(',') })),
  ];
  if (rows.length === 0) return;
  await db.query(
    `INSERT INTO "UserVocabularyUnmatched" (user_id, source, note_id, raw, reason, candidates)
     SELECT $1, 'anki', u.note_id, u.raw, u.reason,
            CASE WHEN u.candidates = '' THEN NULL ELSE string_to_array(u.candidates, ',')::int[] END
       FROM unnest($2::bigint[], $3::text[], $4::text[], $5::text[]) AS u(note_id, raw, reason, candidates)`,
    [
      userId,
      rows.map((r) => r.noteId),
      rows.map((r) => r.raw),
      rows.map((r) => r.reason),
      rows.map((r) => r.candidates),
    ],
  );
}

async function upsertAnkiSyncConfig(
  db: Queryable,
  userId: number,
  config: AnkiImportConfig,
  fullRead: boolean,
): Promise<void> {
  await db.query(
    `INSERT INTO "AnkiSyncConfig" (user_id, decks_query, note_type, word_field, reading_field, mature_interval_days, include_suspended, last_refresh_at, last_full_read_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), CASE WHEN $8 THEN now() ELSE NULL END, now())
     ON CONFLICT (user_id) DO UPDATE SET
       decks_query = EXCLUDED.decks_query,
       note_type = EXCLUDED.note_type,
       word_field = EXCLUDED.word_field,
       reading_field = EXCLUDED.reading_field,
       mature_interval_days = EXCLUDED.mature_interval_days,
       include_suspended = EXCLUDED.include_suspended,
       last_refresh_at = now(),
       last_full_read_at = CASE WHEN $8 THEN now() ELSE "AnkiSyncConfig".last_full_read_at END,
       updated_at = now()`,
    [
      userId,
      config.decksQuery ?? '',
      config.noteType ?? null,
      config.wordField ?? null,
      config.readingField ?? null,
      config.matureIntervalDays ?? 21,
      config.includeSuspended ?? false,
      fullRead,
    ],
  );
}

interface PackedAnkiEntry {
  state: VocabStateCode;
  observedAt: number;
  lapses: number;
  isLeech: boolean;
  cardCount: number;
  suspendedCount: number;
  noteId: number;
}

/** An incremental read only carries changed notes: fold them into the stored list. A note still waiting in Anki's
 *  new queue does not replace a studied state another note of the same word already gave. */
async function mergeWithExistingAnki(
  db: Queryable,
  userId: number,
  result: AnkiMatchResult,
): Promise<Map<number, PackedAnkiEntry>> {
  const map = new Map<number, PackedAnkiEntry>();
  const existingRows: Array<{
    word_ids: number[];
    states: number[];
    observed_at: string[];
    lapses?: number[];
    is_leech?: boolean[];
    card_count?: number[];
    suspended_count?: number[];
    note_ids?: string[];
  }> = await db.query(
    `SELECT word_ids, states, observed_at, lapses, is_leech, card_count, suspended_count, note_ids
       FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'anki' FOR UPDATE`,
    [userId],
  );
  const existing = existingRows[0];
  const wordIds = existing?.word_ids ?? [];
  wordIds.forEach((wordId, i) => {
    map.set(wordId, {
      state: existing?.states[i] as VocabStateCode,
      observedAt: Number(existing?.observed_at[i] ?? 0),
      lapses: Number(existing?.lapses?.[i] ?? 0),
      isLeech: Boolean(existing?.is_leech?.[i]),
      cardCount: Number(existing?.card_count?.[i] ?? 0),
      suspendedCount: Number(existing?.suspended_count?.[i] ?? 0),
      noteId: Number(existing?.note_ids?.[i] ?? 0),
    });
  });
  for (const m of result.matched) {
    const prev = map.get(m.wordId);
    if (prev && m.state === VOCAB_STATE.NEW && prev.state !== VOCAB_STATE.NEW) continue;
    map.set(m.wordId, {
      state: m.state,
      observedAt: m.observedAtMs,
      lapses: m.lapses ?? 0,
      isLeech: Boolean(m.isLeech),
      cardCount: m.cardCount ?? 0,
      suspendedCount: m.suspendedCount ?? 0,
      noteId: m.noteId ?? prev?.noteId ?? 0,
    });
  }
  return map;
}

/**
 * Matches every note and writes the reader's Anki vocabulary in one transaction: the review queue, the sync
 * settings, the packed source row and the merged profile. A throw anywhere rolls all of it back.
 */
export async function applyAnkiImport(
  db: DataSource,
  userId: number,
  items: readonly AnkiNoteItem[],
  options: { replace: boolean; config: AnkiImportConfig | null },
): Promise<AnkiApplyOutcome> {
  const [lookup, aliasRows] = await Promise.all([
    loadWordAttributionLookup(),
    db.query(`SELECT raw, word_id FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]) as Promise<
      Array<{ raw: string; word_id: number | null }>
    >,
  ]);
  const aliases = new Map<string, number | null>(aliasRows.map((r) => [r.raw, r.word_id]));
  const result = matchAnkiItems(items, lookup, aliases, {
    matureIntervalDays: options.config?.matureIntervalDays ?? 21,
    includeSuspended: options.config?.includeSuspended ?? false,
  });

  const merged = await db.transaction(async (tx) => {
    if (options.replace) {
      await tx.query(`DELETE FROM "UserVocabularyUnmatched" WHERE user_id = $1 AND source = 'anki'`, [userId]);
    }
    await insertReviewRows(tx, userId, result);
    if (options.config) await upsertAnkiSyncConfig(tx, userId, options.config, options.replace);

    let entries: Array<[number, PackedAnkiEntry]>;
    if (options.replace) {
      entries = result.matched.map((m) => [
        m.wordId,
        {
          state: m.state,
          observedAt: m.observedAtMs,
          lapses: m.lapses ?? 0,
          isLeech: Boolean(m.isLeech),
          cardCount: m.cardCount ?? 0,
          suspendedCount: m.suspendedCount ?? 0,
          noteId: m.noteId ?? 0,
        },
      ]);
    } else {
      entries = [...(await mergeWithExistingAnki(tx, userId, result)).entries()].sort((a, b) => a[0] - b[0]);
    }

    return replaceSourceVocabulary(
      tx,
      userId,
      'anki',
      entries.map(([id]) => id),
      entries.map(([, v]) => v.state),
      entries.map(([, v]) => v.observedAt),
      entries.map(([, v]) => v.lapses),
      entries.map(([, v]) => v.isLeech),
      entries.map(([, v]) => v.cardCount),
      entries.map(([, v]) => v.suspendedCount),
      entries.map(([, v]) => v.noteId),
    );
  });

  return { result, merged };
}

interface ImportRow {
  id: number;
  user_id: number;
  status: AnkiImportStatusName;
  chunk_total: number;
  replace_existing: boolean;
  config: AnkiImportConfig | null;
  total_items: number;
  matched_count: number;
  ambiguous_count: number;
  unmatched_count: number;
  skipped_count: number;
  duration_ms: number | null;
  error_message: string | null;
  created_at: Date | string;
  started_at?: Date | string | null;
  chunks_received?: number | string;
}

function toStatus(row: ImportRow, chunksReceived?: number): AnkiImportStatus {
  const received =
    chunksReceived ??
    (row.status === 'applied' || row.status === 'processing' ? row.chunk_total : toInt(row.chunks_received));
  return {
    importId: row.id,
    status: row.status,
    chunkTotal: row.chunk_total,
    chunksReceived: received,
    totalItems: row.total_items,
    matched: row.matched_count,
    ambiguous: row.ambiguous_count,
    unmatched: row.unmatched_count,
    skipped: row.skipped_count,
    durationMs: row.duration_ms,
    error: row.status === 'failed' ? 'import_failed' : null,
  };
}

/** Puts the job on the queue; without workers (scripts, tests) it runs in this process after the response. */
export async function enqueueAnkiImport(importId: number): Promise<void> {
  const boss = getOptionalPgBoss();
  if (boss) {
    await boss.send(VOCABULARY_ANKI_IMPORT_QUEUE, { importId });
    return;
  }
  setImmediate(() => {
    void processAnkiImportJob(importId).catch((error) =>
      logger.error({ err: error, importId }, 'Inline Anki import failed'),
    );
  });
}

export interface StageChunkInput {
  importId?: number;
  /** Notes across every chunk, declared with the first one so an oversized import is refused before any upload. */
  totalItems?: number;
  chunkIndex: number;
  chunkTotal: number;
  items: AnkiNoteItem[];
  config: AnkiImportConfig | null;
  replace: boolean;
}

function tooLargeError(): AnkiImportError {
  return new AnkiImportError(
    400,
    'IMPORT_TOO_LARGE',
    `An Anki import holds at most ${MAX_ANKI_IMPORT_ITEMS.toLocaleString('en-US')} notes.`,
  );
}

/**
 * Stores one chunk and answers at once. Re-sending a chunk overwrites it, so a retried request is harmless. The
 * chunk that completes the set moves the import to `processing` and queues the job; only one request can do that.
 */
export async function stageAnkiChunk(
  db: DataSource,
  userId: number,
  input: StageChunkInput,
  enqueue: (importId: number) => Promise<void> = enqueueAnkiImport,
): Promise<AnkiImportStatus> {
  const { chunkIndex, chunkTotal, items } = input;
  if (!Number.isInteger(chunkTotal) || chunkTotal < 1 || chunkTotal > MAX_ANKI_CHUNKS) {
    throw new AnkiImportError(400, 'INVALID_REQUEST', `chunkTotal must be 1 to ${MAX_ANKI_CHUNKS}.`);
  }
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkTotal) {
    throw new AnkiImportError(400, 'INVALID_REQUEST', 'chunkIndex must be between 0 and chunkTotal - 1.');
  }
  if (items.length > MAX_ANKI_CHUNK_ITEMS) {
    throw new AnkiImportError(400, 'INVALID_REQUEST', `A chunk holds at most ${MAX_ANKI_CHUNK_ITEMS} notes.`);
  }

  let importId = input.importId;
  if (importId === undefined) {
    if (chunkIndex !== 0) {
      throw new AnkiImportError(400, 'INVALID_REQUEST', 'importId is required after the first chunk.');
    }
    if (input.totalItems !== undefined && input.totalItems > MAX_ANKI_IMPORT_ITEMS) throw tooLargeError();
    // A new read supersedes any upload of this reader's that never finished (closed tab, lost connection).
    await db.query(
      `UPDATE "UserVocabularyImport"
          SET status = 'cancelled', completed_at = now(), updated_at = now()
        WHERE source = 'anki' AND status = 'reading'
          AND (user_id = $1 OR updated_at < now() - ($2 || ' milliseconds')::interval)`,
      [userId, String(STALE_UPLOAD_MS)],
    );
    await db.query(
      `DELETE FROM "UserVocabularyImportChunk" c
        USING "UserVocabularyImport" i
        WHERE c.import_id = i.id AND i.status IN ('cancelled', 'failed', 'applied')`,
    );
    const created: Array<{ id: number }> = await db.query(
      `INSERT INTO "UserVocabularyImport" (user_id, source, status, chunk_total, replace_existing, config, apply_mode)
       VALUES ($1, 'anki', 'reading', $2, $3, $4::jsonb, 'auto')
       RETURNING id`,
      [userId, chunkTotal, input.replace, input.config ? JSON.stringify(input.config) : null],
    );
    const createdId = created[0]?.id;
    if (createdId === undefined) throw new Error('Could not create the import row');
    importId = createdId;
    // Load the dictionary while the rest of the chunks upload, so the job does not wait for it.
    void loadWordAttributionLookup().catch(() => undefined);
  }

  const id = importId;
  const outcome = await db.transaction(async (tx) => {
    const rows: ImportRow[] = await tx.query(
      `SELECT * FROM "UserVocabularyImport" WHERE id = $1 AND user_id = $2 AND source = 'anki' FOR UPDATE`,
      [id, userId],
    );
    const row = rows[0];
    if (!row) throw new AnkiImportError(404, 'NOT_FOUND', 'Import not found.');
    if (row.chunk_total !== chunkTotal) {
      throw new AnkiImportError(400, 'INVALID_REQUEST', 'chunkTotal does not match this import.');
    }
    if (row.status !== 'reading') {
      // A retried last chunk after the import moved on: report where it is instead of failing.
      if (row.status === 'processing' || row.status === 'applied') return { row, transitioned: false, received: null };
      throw new AnkiImportError(409, 'IMPORT_CLOSED', `Import is ${row.status}.`);
    }

    await tx.query(
      `INSERT INTO "UserVocabularyImportChunk" (import_id, chunk_index, item_count, items)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (import_id, chunk_index) DO UPDATE SET item_count = EXCLUDED.item_count, items = EXCLUDED.items`,
      [id, chunkIndex, items.length, JSON.stringify(items)],
    );
    const counts: Array<{ chunks: string; items: string }> = await tx.query(
      `SELECT count(*) AS chunks, coalesce(sum(item_count), 0) AS items
         FROM "UserVocabularyImportChunk" WHERE import_id = $1`,
      [id],
    );
    const received = toInt(counts[0]?.chunks);
    const total = toInt(counts[0]?.items);
    if (total > MAX_ANKI_IMPORT_ITEMS) {
      // Close the import and drop what it staged; the error is raised once this is committed.
      await tx.query(`DELETE FROM "UserVocabularyImportChunk" WHERE import_id = $1`, [id]);
      await markImportFailed(tx, id, 'too_many_items');
      return { row, transitioned: false, received, tooLarge: true };
    }
    const complete = received >= row.chunk_total;
    const updated: ImportRow[] = await tx.query(
      `WITH u AS (
         UPDATE "UserVocabularyImport"
            SET total_items = $2, processed_items = 0, updated_at = now(),
                status = CASE WHEN $3 THEN 'processing' ELSE status END
          WHERE id = $1
        RETURNING *
       )
       SELECT * FROM u`,
      [id, total, complete],
    );
    const next = updated[0];
    if (!next) throw new Error(`Import ${id} vanished while staging`);
    return { row: next, transitioned: complete, received };
  });

  // Browsers that do not declare the total find out here, at the chunk that crosses the cap.
  if (outcome.tooLarge) throw tooLargeError();
  if (outcome.transitioned) {
    try {
      await enqueue(id);
    } catch (error) {
      logger.error({ err: error, importId: id }, 'Could not queue Anki import');
      await markImportFailed(db, id, 'enqueue_failed');
      throw error;
    }
  }
  return toStatus(outcome.row, outcome.received ?? undefined);
}

async function markImportFailed(db: Pick<DataSource, 'query'>, importId: number, message: string): Promise<void> {
  await db.query(
    `UPDATE "UserVocabularyImport"
        SET status = 'failed', error_message = $2, completed_at = now(), updated_at = now()
      WHERE id = $1`,
    [importId, message.slice(0, 500)],
  );
}

function errorKind(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return `pg_${error.code}`;
  }
  return error instanceof Error ? error.name : 'unknown';
}

/** The pg-boss job: apply the staged chunks, record the outcome, drop the chunks. */
export async function processAnkiImportJob(
  importId: number,
  ds: DataSource = AppDataSource,
): Promise<AnkiImportStatus | null> {
  // A CTE, because TypeORM hands back a raw `UPDATE ... RETURNING` as [rows, count] rather than rows.
  const claimed: ImportRow[] = await ds.query(
    `WITH u AS (
       UPDATE "UserVocabularyImport"
          SET started_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'processing'
      RETURNING *
     )
     SELECT * FROM u`,
    [importId],
  );
  const row = claimed[0];
  if (!row) return null;

  const started = Date.now();
  const createdAtMs = new Date(row.created_at).getTime();
  try {
    const chunkRows: Array<{ items: AnkiNoteItem[] }> = await ds.query(
      `SELECT items FROM "UserVocabularyImportChunk" WHERE import_id = $1 ORDER BY chunk_index`,
      [importId],
    );
    if (chunkRows.length < row.chunk_total) {
      throw new Error(`Import ${importId} has ${chunkRows.length} of ${row.chunk_total} chunks`);
    }
    const items = chunkRows.flatMap((c) => c.items);
    const { result, merged } = await applyAnkiImport(ds, row.user_id, items, {
      replace: row.replace_existing,
      config: row.config,
    });
    const durationMs = Date.now() - started;
    const done: ImportRow[] = await ds.query(
      `WITH u AS (
         UPDATE "UserVocabularyImport"
            SET status = 'applied', processed_items = total_items, matched_count = $2, ambiguous_count = $3,
                unmatched_count = $4, skipped_count = $5, duration_ms = $6, error_message = NULL,
                completed_at = now(), updated_at = now()
          WHERE id = $1
        RETURNING *
       )
       SELECT * FROM u`,
      [importId, result.matched.length, result.ambiguous.length, result.unmatched.length, result.skipped, durationMs],
    );
    captureVocabularyImportJob({
      userId: row.user_id,
      outcome: 'applied',
      source: 'anki',
      importId,
      noteCount: items.length,
      chunkTotal: row.chunk_total,
      replace: row.replace_existing,
      durationMs,
      totalDurationMs: Number.isFinite(createdAtMs) ? Date.now() - createdAtMs : undefined,
      matched: result.matched.length,
      ambiguous: result.ambiguous.length,
      unmatched: result.unmatched.length,
      unmatchedByReason: countUnmatchedByReason(result.unmatched),
      skipped: result.skipped,
      newCount: merged.newCount,
    });
    return toStatus(done[0] ?? { ...row, status: 'applied' });
  } catch (error) {
    const durationMs = Date.now() - started;
    logger.error({ err: error, importId, userId: row.user_id }, 'Anki import job failed');
    await markImportFailed(ds, importId, error instanceof Error ? error.message : String(error)).catch((markError) =>
      logger.error({ err: markError, importId }, 'Could not mark Anki import as failed'),
    );
    captureVocabularyImportJob({
      userId: row.user_id,
      outcome: 'failed',
      source: 'anki',
      importId,
      noteCount: row.total_items,
      chunkTotal: row.chunk_total,
      replace: row.replace_existing,
      durationMs,
      errorKind: errorKind(error),
    });
    return toStatus({ ...row, status: 'failed' });
  } finally {
    await ds
      .query(`DELETE FROM "UserVocabularyImportChunk" WHERE import_id = $1`, [importId])
      .catch((error) => logger.warn({ err: error, importId }, 'Could not drop staged Anki chunks'));
  }
}

export async function getAnkiImportStatus(
  db: Pick<DataSource, 'query'>,
  userId: number,
  importId: number,
): Promise<AnkiImportStatus | null> {
  const rows: ImportRow[] = await db.query(
    `SELECT i.*, (SELECT count(*) FROM "UserVocabularyImportChunk" c WHERE c.import_id = i.id) AS chunks_received
       FROM "UserVocabularyImport" i
      WHERE i.id = $1 AND i.user_id = $2 AND i.source = 'anki'`,
    [importId, userId],
  );
  const row = rows[0];
  return row ? toStatus(row) : null;
}

/**
 * The dead letter queue's job: the import's job failed without settling the row, because the process running it died
 * (lost heartbeat), it ran past the expiry, or it threw before claiming the row. Marks the import failed and drops its
 * chunks. A job that finishes after its heartbeat was lost still writes `applied` over this.
 */
export async function failLostAnkiImport(
  importId: number,
  ds: Pick<DataSource, 'query'> = AppDataSource,
): Promise<boolean> {
  const rows: ImportRow[] = await ds.query(
    `WITH u AS (
       UPDATE "UserVocabularyImport"
          SET status = 'failed', error_message = 'job_lost', completed_at = now(), updated_at = now()
        WHERE id = $1 AND source = 'anki' AND status = 'processing'
      RETURNING *
     )
     SELECT * FROM u`,
    [importId],
  );
  const row = rows[0];
  if (!row) return false;
  await ds.query(`DELETE FROM "UserVocabularyImportChunk" WHERE import_id = $1`, [importId]);
  const startedMs = row.started_at ? new Date(row.started_at).getTime() : Number.NaN;
  captureVocabularyImportJob({
    userId: row.user_id,
    outcome: 'failed',
    source: 'anki',
    importId,
    noteCount: row.total_items,
    chunkTotal: row.chunk_total,
    replace: row.replace_existing,
    durationMs: Number.isFinite(startedMs) ? Date.now() - startedMs : 0,
    errorKind: 'job_lost',
  });
  return true;
}

/**
 * At boot: an import still `processing` an hour on has no job left to settle it (the process died between marking it
 * and queuing the job). Lost jobs are normally settled within minutes by `failLostAnkiImport`; this is the net.
 */
export async function failInterruptedAnkiImports(db: Pick<DataSource, 'query'>): Promise<number> {
  const rows: Array<{ id: number }> = await db.query(
    `WITH u AS (
       UPDATE "UserVocabularyImport"
          SET status = 'failed', error_message = 'interrupted', completed_at = now(), updated_at = now()
        WHERE source = 'anki' AND status = 'processing'
          AND updated_at < now() - ($1 || ' seconds')::interval
      RETURNING id
     )
     SELECT id FROM u`,
    [String(INTERRUPTED_IMPORT_SECONDS)],
  );
  if (rows.length > 0) {
    await db.query(`DELETE FROM "UserVocabularyImportChunk" WHERE import_id = ANY($1::int[])`, [rows.map((r) => r.id)]);
  }
  return rows.length;
}
