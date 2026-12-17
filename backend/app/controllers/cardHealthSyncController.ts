import type { Request, Response } from 'express';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { z } from 'zod';
import { AppDataSource } from '@config/database';

const unpack = promisify(gunzip);
const id = z.int().positive();
const count = z.int().nonnegative();
const text = z.string().max(4096);
const check = z.enum([
  'word',
  'image',
  'sentence',
  'sentenceAudio',
  'wordAudio',
  'duplicates',
  'missing',
  'offTarget',
  'difficult',
]);
const metadata = z.object({
  decks: z.array(text),
  lastLapse: count.nullable(),
  lapses: count.optional(),
  followUp: z
    .object({
      since: id,
      passed: count,
      total: count,
      latestFailed: z.boolean(),
      before: z.array(z.boolean()).max(10),
      recent: z.array(z.boolean()).max(10),
    })
    .optional(),
});
const settings = z.object({
  automatic: z.boolean(),
  threshold: z.int().min(2).max(5),
  disabled: z.array(check).max(10),
  minimumLapses: z.int().min(1).max(50),
  autoplay: z.boolean(),
});
const index = z.object({
  updatedAt: id,
  scope: text,
  minimumLapses: count.optional(),
  rows: z.array(
    z.object({
      noteId: id,
      headword: text,
      reading: text.nullable(),
      lapses: count,
      cardCount: count,
      suspendedCount: count,
      isLeech: z.boolean(),
      details: metadata,
    }),
  ),
});
const report = z.object({
  unverified: count.optional(),
  plus: z.boolean().optional(),
  scope: text,
  revision: count.nullable(),
  checkedAt: id,
  checked: count.nullable(),
  rows: z.array(
    z.object({
      id,
      word: text,
      reading: text,
      sentence: text,
      sentenceTarget: text.optional(),
      issues: z.array(z.object({ key: check, detail: text })).max(20),
      unknown: z.array(text).optional(),
      present: z.boolean().optional(),
    }),
  ),
});
const date = id.refine((v) => v <= Date.now() + 300000);
// What the rescue replaced, kept as the note's original. Text and file names only, never media.
const original = z
  .record(z.string().min(1).max(256), z.string().max(32768))
  .refine((fields) => Object.keys(fields).length > 0 && JSON.stringify(fields).length <= 65536);
const event = z.object({
  noteId: id,
  updatedAt: date,
  headword: text,
  reverted: z.boolean().optional(),
  original: original.optional(),
  undo: z
    .object({
      wordId: z.int(),
      expectedDigest: z.string().length(44).optional(),
      previousFields: z.record(z.string().min(1).max(256), z.string().max(262144)),
      removedLeechTag: z.boolean(),
      unsuspendedCardIds: z.array(id).max(2000),
      segmentPublicId: text,
    })
    .optional(),
});
const sections = { settings, index, report, progress: z.record(z.string().regex(/^[1-9]\d*$/), metadata) };
const request = z.object({
  profile: z.string().max(256),
  epoch: count.default(0),
  account: z.string(),
  operation: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('clear'),
      target: z.enum(['analysis', 'history', 'originals', 'all']),
      confirm: z.string().optional(),
    }),
    z.object({ kind: z.literal('read'), versions: z.record(z.string(), count.max(2147483647)).optional() }),
    z.object({ kind: z.literal('events'), events: z.array(event).min(1).max(500) }),
    z.object({ kind: z.literal('original'), noteId: id }),
    z.object({ kind: z.literal('restore'), noteId: id }),
    z.object({
      kind: z.literal('write'),
      section: z.enum(['settings', 'index', 'report', 'progress']),
      version: count,
      value: z.unknown().optional(),
      gzip: z.string().optional(),
    }),
  ]),
});

export async function syncCardHealth(req: Request, res: Response) {
  const user = req.user;
  if (!user) {
    res.sendStatus(401);
    return;
  }
  const parsed = request.safeParse(req.body);
  if (!parsed.success) {
    res.sendStatus(400);
    return;
  }
  const { profile, operation } = parsed.data;
  if (parsed.data.account !== String(user.id)) {
    res.sendStatus(403);
    return;
  }
  if (operation.kind === 'clear' && operation.target === 'all' && operation.confirm !== 'DELETE') {
    res.sendStatus(400);
    return;
  }
  if (operation.kind !== 'clear' && (!profile || !user.preferences?.ankiProfiles?.some((p) => p.id === profile))) {
    res.sendStatus(404);
    return;
  }
  const payload = operation.kind === 'write' ? await validateWrite(operation) : undefined;
  if (payload === null) {
    res.sendStatus(400);
    return;
  }
  const response = await AppDataSource.transaction(async (db) => {
    // Serialize account-wide resets with writes from every Anki profile.
    await db.query('SELECT pg_advisory_xact_lock(74701, $1)', [user.id]);
    const [marker] = await db.query(
      `SELECT payload FROM "CardHealthState" WHERE user_id=$1 AND profile='' AND section='reset'`,
      [user.id],
    );
    const reset = marker?.payload ?? { epoch: 0, analysis: 0, history: 0, all: 0 };
    const epoch: number = reset.epoch;
    if (operation.kind === 'clear') {
      const { target } = operation;
      if (target === 'all') await db.query(`DELETE FROM "KanjiStudy" WHERE user_id=$1`, [user.id]);
      if (target === 'analysis')
        await db.query(`UPDATE "KanjiStudy" SET archive=NULL,synced_at=NULL,version=version+1 WHERE user_id=$1`, [
          user.id,
        ]);
      if (target === 'analysis' || target === 'all')
        await db.query(`DELETE FROM "StudioDaily" WHERE user_id=$1 AND kind='kanji'`, [user.id]);
      if (target === 'all') await db.query(`DELETE FROM "StudioDaily" WHERE user_id=$1 AND kind='health'`, [user.id]);
      else if (target !== 'originals')
        await db.query(`UPDATE "StudioDaily" SET metrics=metrics-$2::text[] WHERE user_id=$1 AND kind='health'`, [
          user.id,
          target === 'history' ? ['states'] : ['atRisk', 'leeches', 'risk', 'difficult', 'issues'],
        ]);
      const next = epoch + 1;
      const updated = {
        epoch: next,
        analysis: target === 'analysis' || target === 'all' ? next : reset.analysis,
        history: target === 'history' || target === 'all' ? next : reset.history,
        originalsClearedAt: target === 'originals' || target === 'all' ? Date.now() : reset.originalsClearedAt,
        all: target === 'all' ? next : reset.all,
      };
      if (target === 'history' || target === 'all') {
        await db.query('DELETE FROM "CardHealthRescue" WHERE user_id=$1', [user.id]);
      }
      if (target === 'originals' || target === 'all') {
        await db.query('DELETE FROM "CardHealthOriginal" WHERE user_id=$1', [user.id]);
      }
      const remove =
        target === 'analysis'
          ? ['index', 'report']
          : target === 'history'
            ? ['progress']
            : ['index', 'report', 'progress', 'settings'];
      if (target !== 'originals') {
        await db.query('DELETE FROM "CardHealthState" WHERE user_id=$1 AND section=ANY($2::text[])', [user.id, remove]);
      }
      // Only counters survive a full reset. Older clients cannot republish deleted data.
      await db.query(
        `INSERT INTO "CardHealthState"(user_id,profile,section,payload) VALUES ($1,'','reset',$2::jsonb)
        ON CONFLICT(user_id,profile,section) DO UPDATE SET payload=excluded.payload`,
        [user.id, JSON.stringify(updated)],
      );
      return { reset: updated };
    }
    if (operation.kind !== 'read' && epoch !== parsed.data.epoch) return 409;
    const keys = [user.id, profile];
    const cutoff = Date.now() - 7 * 86400000;
    if (operation.kind === 'read') {
      const states = await db.query(
        `SELECT section, version, payload FROM "CardHealthState"
       WHERE user_id=$1 AND profile=$2 AND version IS DISTINCT FROM ($3::jsonb->>section)::integer`,
        [...keys, JSON.stringify(epoch === parsed.data.epoch ? (operation.versions ?? {}) : {})],
      );
      const events = await db.query(
        `SELECT note_id::float8 AS "noteId", rescued_at::float8 AS "updatedAt", headword, reverted,
              CASE WHEN rescued_at > $3 THEN undo END AS undo
       FROM "CardHealthRescue" WHERE user_id=$1 AND profile=$2
       ORDER BY note_id, rescued_at`,
        [...keys, cutoff],
      );
      const kept = await db.query(
        'SELECT note_id::float8 AS "noteId" FROM "CardHealthOriginal" WHERE user_id=$1 AND profile=$2',
        keys,
      );
      return { states, events, reset, originals: kept.map((row: { noteId: number }) => row.noteId) };
    }
    if (operation.kind === 'original') {
      const [row] = await db.query(
        `SELECT captured_at::float8 AS "capturedAt", fields FROM "CardHealthOriginal"
         WHERE user_id=$1 AND profile=$2 AND note_id=$3`,
        [...keys, operation.noteId],
      );
      return { original: row ?? null };
    }
    if (operation.kind === 'restore') {
      // The note is back to its original: none of its rescues is tracked or undoable any more.
      await db.query(
        'UPDATE "CardHealthRescue" SET reverted=true, undo=NULL WHERE user_id=$1 AND profile=$2 AND note_id=$3',
        [...keys, operation.noteId],
      );
      return { restored: true };
    }
    if (operation.kind === 'events') {
      // Reverts are tombstones. Re-importing an old browser must never resurrect them.
      if (new Set(operation.events.map((e) => e.noteId + '-' + e.updatedAt)).size !== operation.events.length) {
        return 400;
      }
      const batch = operation.events.map((e) => ({ ...e, undo: e.reverted || e.updatedAt <= cutoff ? null : e.undo }));
      await db.query(
        `INSERT INTO "CardHealthRescue" AS old (user_id,profile,note_id,rescued_at,headword,undo,reverted)
       SELECT $1,$2,"noteId","updatedAt",headword,undo,coalesce(reverted,false)
       FROM jsonb_to_recordset($3::jsonb) AS e("noteId" bigint,"updatedAt" bigint,headword text,undo jsonb,reverted boolean)
       ON CONFLICT(user_id,profile,note_id,rescued_at) DO UPDATE
       SET reverted = old.reverted OR excluded.reverted,
           undo = CASE WHEN old.reverted OR excluded.reverted THEN NULL ELSE coalesce(old.undo,excluded.undo) END,
           headword = coalesce(nullif(old.headword,''),excluded.headword)`,
        [...keys, JSON.stringify(batch)],
      );
      // The earliest rescue's value wins for each field, so events arriving out of order keep the true original.
      const originals = operation.events
        // A later rescue may resend the entire undo chain, including copies the user deleted.
        .filter((e) => e.original && e.updatedAt > (reset.originalsClearedAt ?? 0))
        .map((e) => ({ noteId: e.noteId, updatedAt: e.updatedAt, fields: e.original }));
      if (originals.length) {
        const kept = await db.query(
          `INSERT INTO "CardHealthOriginal" AS old (user_id,profile,note_id,captured_at,fields)
         SELECT DISTINCT ON ("noteId") $1,$2,"noteId","updatedAt",fields
         FROM jsonb_to_recordset($3::jsonb) AS e("noteId" bigint,"updatedAt" bigint,fields jsonb)
         -- After a kept rescue, the fields replaced are that rescue's, not the mined card: no original to keep.
         WHERE NOT EXISTS (SELECT 1 FROM "CardHealthRescue" r WHERE r.user_id=$1 AND r.profile=$2
                           AND r.note_id=e."noteId" AND r.rescued_at < e."updatedAt" AND NOT r.reverted)
            OR EXISTS (SELECT 1 FROM "CardHealthOriginal" o WHERE o.user_id=$1 AND o.profile=$2 AND o.note_id=e."noteId")
         ORDER BY "noteId","updatedAt"
         ON CONFLICT(user_id,profile,note_id) DO UPDATE
         SET fields = CASE WHEN excluded.captured_at < old.captured_at
                           THEN old.fields || excluded.fields ELSE excluded.fields || old.fields END,
             captured_at = least(old.captured_at, excluded.captured_at)
         WHERE pg_column_size(old.fields || excluded.fields) <= 65536
         RETURNING note_id::float8 AS "noteId"`,
          [...keys, JSON.stringify(originals)],
        );
        return { saved: true, originals: kept.map((row: { noteId: number }) => row.noteId) };
      }
      return { saved: true };
    }
    const { section, version } = operation;
    // Compare and swap each section independently so a stale laptop cannot replace newer data.
    const result = await db.query(
      `INSERT INTO "CardHealthState" AS old(user_id,profile,section,payload)
     VALUES ($1,$2,$3,$4::jsonb)
     ON CONFLICT(user_id,profile,section) DO UPDATE SET payload=excluded.payload,version=old.version+1
     WHERE old.version=$5 RETURNING version`,
      [...keys, section, JSON.stringify(payload), version],
    );
    if (!result.length) {
      return 409;
    }
    return { version: result[0].version };
  });
  if (typeof response === 'number') res.sendStatus(response);
  else res.json(response);
}

async function validateWrite(operation: Extract<z.infer<typeof request>['operation'], { kind: 'write' }>) {
  const { section, gzip } = operation;
  let value = operation.value;
  if (gzip) {
    try {
      const raw = await unpack(Buffer.from(gzip, 'base64'), { maxOutputLength: 64 * 1024 * 1024 });
      value = JSON.parse(raw.toString());
    } catch {
      return null;
    }
  }
  const payload = sections[section].safeParse(value);
  if (!payload.success) {
    return null;
  }
  return payload.data;
}
