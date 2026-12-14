import type { Request, Response } from 'express';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { z } from 'zod';
import { AppDataSource as db } from '@config/database';
import { catalog, loadGridWords, readingProgress, replayWords } from '@app/services/kanjiGrid';
import {
  classify,
  type Grid,
  type GridDay,
  type ReviewSignal,
  type GridAppearance,
} from '@brigadasos/nadeshiko-shared/kanjiGrid';

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const appearance = z.object({
  size: z.int().min(32).max(72),
  colors: z.object({ familiar: color, learning: color, weak: color, struggling: color, unseen: color }),
});
const strength = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
const archive = z
  .array(
    z.object({
      note: z.int().positive(),
      deck: z.string().min(1).max(1024),
      interval: z.number().finite(),
      retention: z.int().min(0).max(100).nullable(),
      stable: z.boolean().nullable(),
      strength,
      changes: z.array(z.tuple([z.int().min(1).max(50000), strength])).max(20000),
    }),
  )
  .max(150000);
const unpack = promisify(gunzip);
const token =
  "concat(u.vocabulary_revision,':',coalesce(c.version,0),':',coalesce(k.version,0),':',coalesce(r.payload->>'epoch','0'))";
const from = `FROM "User" u LEFT JOIN "CardHealthState" c ON c.user_id=u.id AND c.profile=$2 AND c.section='index'
 LEFT JOIN "CardHealthState" r ON r.user_id=u.id AND r.profile='' AND r.section='reset'
 LEFT JOIN "KanjiStudy" k ON k.user_id=u.id AND k.profile=$2`;

const hasAnkiProfile = (user: NonNullable<Request['user']>, profile: string) =>
  !profile || Boolean(user.preferences?.ankiProfiles?.some((p) => p.id === profile));

export async function saveKanjiStudy(req: Request, res: Response) {
  const user = req.user;
  if (!user) return res.sendStatus(401);
  const { profile, account, kind } = req.body ?? {};
  if (String(user.id) !== account || typeof profile !== 'string' || !hasAnkiProfile(user, profile))
    return res.sendStatus(403);
  if (kind === 'appearance') {
    const parsed = appearance.safeParse(req.body.value);
    if (!parsed.success) return res.sendStatus(400);
    await db.query(
      `INSERT INTO "KanjiStudy"(user_id,profile,appearance) VALUES($1,$2,$3)
    ON CONFLICT(user_id,profile) DO UPDATE SET appearance=excluded.appearance`,
      [user.id, profile, JSON.stringify(parsed.data)],
    );
    return res.json({ saved: true });
  }
  if (!profile || kind !== 'anki' || typeof req.body.token !== 'string') return res.sendStatus(400);
  let value = req.body.value;
  try {
    if (typeof req.body.gzip === 'string')
      value = JSON.parse(
        (await unpack(Buffer.from(req.body.gzip, 'base64'), { maxOutputLength: 48 * 1024 * 1024 })).toString(),
      );
  } catch {
    return res.sendStatus(400);
  }
  const parsed = archive.safeParse(value);
  if (!parsed.success) return res.sendStatus(400);
  const saved = await db.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock(74701,$1)', [user.id]);
    const result = await manager.query(
      `INSERT INTO "KanjiStudy" AS old(user_id,profile,archive,synced_at,version)
     SELECT u.id,$2,$3::jsonb,now(),1 ${from} WHERE u.id=$1 AND ${token}=$4
     ON CONFLICT(user_id,profile) DO UPDATE SET archive=excluded.archive,synced_at=now(),version=old.version+1 RETURNING version`,
      [user.id, profile, JSON.stringify(parsed.data), req.body.token],
    );
    return result.length;
  });
  if (!saved) return res.sendStatus(409);
  res.json({ saved: true });
}

export async function kanjiGrid(req: Request, res: Response) {
  const user = req.user;
  if (!user) return res.sendStatus(401);
  const profile = req.query.profile ?? '';
  if (typeof profile !== 'string' || !hasAnkiProfile(user, profile)) return res.sendStatus(404);
  if (req.query.media !== undefined) {
    if (typeof req.query.media !== 'string' || !/^[\w-]{1,64}$/.test(req.query.media)) return res.sendStatus(400);
    const [row] = await db.query<{ characters: string }[]>(
      `
     SELECT string_agg(DISTINCT glyph,'') AS characters FROM "Media" m
     JOIN "Segment" s ON s.media_id=m.id CROSS JOIN LATERAL unnest(string_to_array(s.content,NULL)) glyph
     WHERE m.public_id=$1 AND s.status='ACTIVE' AND glyph ~ '[一-鿿㐀-䶿]'`,
      [req.query.media],
    );
    return res.json({ characters: row?.characters ?? '' });
  }
  const args = [user.id, profile];
  const [state] = await db.query<
    {
      token: string;
      day: string;
      grid: Grid | null;
      archive: ReviewSignal[] | null;
      appearance: GridAppearance | null;
      synced: string | null;
    }[]
  >(
    `
   SELECT ${token} AS token,(now() AT TIME ZONE 'UTC')::date::text AS day,k.appearance,k.synced_at AS synced,
    CASE WHEN d.metrics->>'token'=${token} THEN d.metrics->'grid' END AS grid,
    k.archive AS archive
   ${from} LEFT JOIN "StudioDaily" d ON d.user_id=u.id AND d.profile=$2 AND d.kind='kanji' AND d.day=(now() AT TIME ZONE 'UTC')::date
   WHERE u.id=$1`,
    args,
  );
  if (!state) return res.sendStatus(404);
  const filter = {
    source: typeof req.query.source === 'string' ? req.query.source : '',
    deck: typeof req.query.deck === 'string' ? req.query.deck : '',
    archive: state.archive ?? [],
  };
  if (filter.deck) filter.source = 'anki';
  if (req.query.character !== undefined) {
    if (typeof req.query.character !== 'string' || !/^\p{Unified_Ideograph}$/u.test(req.query.character))
      return res.sendStatus(400);
    return res.json(await readingProgress(db, user.id, profile, filter, req.query.character));
  }
  const filtered = Boolean(filter.source);
  // A valid daily grid only needs spellings for the review timeline.
  const replayOnly = !filtered && !!state.grid;
  const words =
    !replayOnly || filter.archive.some((card) => card.changes.length)
      ? await loadGridWords(db, user.id, profile, { ...filter, replayOnly })
      : [];
  const grid = (!filtered && state.grid) || classify(words);
  if (!state.grid && !filtered) {
    await db.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(74701,$1)', [user.id]);
      await manager.query(
        `INSERT INTO "StudioDaily"(user_id,profile,kind,day,metrics)
       SELECT u.id,$2,'kanji',$3::date,$4::jsonb ${from}
       WHERE u.id=$1 AND ${token}=$5
       ON CONFLICT(user_id,profile,kind,day) DO UPDATE SET metrics=excluded.metrics`,
        [...args, state.day, JSON.stringify({ token: state.token, grid }), state.token],
      );
    });
  }
  const [history, sources, index] = await Promise.all([
    filtered
      ? Promise.resolve<GridDay[]>([])
      : db.query<GridDay[]>(
          `
   SELECT day::text AS day,metrics->'grid' AS grid FROM "StudioDaily"
   WHERE user_id=$1 AND profile=$2 AND kind='kanji' AND day<$3::date AND day>=$3::date-364 ORDER BY day`,
          [...args, state.day],
        ),
    db.query<{ source: string; notes: number[] }[]>(
      `
   SELECT source,CASE WHEN source='anki' THEN note_ids ELSE NULL END AS notes FROM "UserVocabularySource" WHERE user_id=$1
   UNION ALL SELECT 'manual',NULL WHERE EXISTS(SELECT FROM "UserVocabularyMark" WHERE user_id=$1)
   UNION ALL SELECT 'word_set',NULL WHERE EXISTS(SELECT FROM "UserWordSet" WHERE user_id=$1)
   UNION ALL SELECT 'frequency',NULL WHERE EXISTS(SELECT FROM "User" WHERE id=$1 AND frequency_bootstrap_rank IS NOT NULL)`,
      [user.id],
    ),
    catalog(db),
  ]);
  const notes = [...new Set((sources.find((s) => s.source === 'anki')?.notes ?? []).map(Number).filter((n) => n > 0))];
  const replay = !filter.source || filter.source === 'anki' ? replayWords(words) : [];
  res.json({
    days: [...history, { day: state.day, grid }],
    index,
    replay,
    sources: sources.map((s) => s.source),
    decks: [...new Set(filter.archive.map((c) => c.deck))].sort(),
    notes,
    synced: state.synced,
    token: state.token,
    appearance: state.appearance,
    fsrs: filter.archive.some((c) => c.stable !== null),
  });
}
