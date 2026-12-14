import type { KanjiIndexRow } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import type { DataSource } from 'typeorm';
import { loadUserDetailedVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';

import { classify, type GridWord, type ReviewSignal, type Strength } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import { readingKey, readingInWord } from './dictionary/kanji';
export { classify, type GridWord };
export interface StudyFilter {
  source: string;
  deck: string;
  archive: ReviewSignal[];
  replayOnly?: boolean;
}
export async function loadGridWords(
  db: DataSource,
  userId: number,
  profile: string,
  filter: StudyFilter,
  character = '',
) {
  const signals = new Map<number, ReviewSignal[]>();
  for (const signal of filter.archive) {
    if (filter.replayOnly && !signal.changes.length) continue;
    if (filter.deck && signal.deck !== filter.deck) continue;
    const siblings = signals.get(signal.note) ?? [];
    siblings.push(signal);
    signals.set(signal.note, siblings);
  }
  const vocabulary = await loadUserDetailedVocabulary(db, userId);
  const ids: number[] = [];
  for (const [id, item] of vocabulary) {
    if ((filter.deck || filter.replayOnly) && !signals.has(item.ankiNoteId ?? 0)) continue;
    const active = filter.source
      ? item.contributors.some((c) => c.source === filter.source && (c.state === 'known' || c.state === 'learning'))
      : item.state === VOCAB_STATE.KNOWN || item.state === VOCAB_STATE.LEARNING;
    if (active) ids.push(id);
  }
  if (!ids.length) return [];
  const rows = await db.query<Array<{ id: number; text: string; reading: string | null; parts: GridWord['parts'] }>>(
    filter.replayOnly
      ? `SELECT ids.id, spelling.text, NULL AS reading, NULL AS parts FROM unnest($1::int[]) AS ids(id)
         CROSS JOIN LATERAL (
           SELECT text FROM dict.form WHERE word_id=ids.id AND active AND NOT kana ORDER BY idx LIMIT 1
         ) spelling`
      : `
    WITH words AS MATERIALIZED (
      SELECT id, (SELECT text FROM dict.form WHERE word_id=ids.id AND active AND NOT kana ORDER BY idx LIMIT 1) AS spelling,
        (SELECT text FROM dict.form WHERE word_id=ids.id AND active AND kana ORDER BY idx LIMIT 1) AS kana
      FROM unnest($1::int[]) AS ids(id) WHERE $2::text='' OR ids.id IN (SELECT f.word_id FROM dict.form f WHERE f.active AND NOT f.kana AND string_to_array(f.text,NULL) @> ARRAY[$2::text])
    )
    SELECT id,spelling AS text,words.kana AS reading,(SELECT segments FROM dict.furigana
       WHERE text=spelling AND reading=words.kana AND source='jmdict-furigana' LIMIT 1) AS parts
    FROM words WHERE spelling IS NOT NULL AND ($2='' OR strpos(spelling,$2)>0)`,
    filter.replayOnly ? [ids] : [ids, character],
  );
  const anki = !filter.source || filter.source === 'anki';
  const recent =
    profile && anki && !filter.replayOnly
      ? await db.query<{ id: string }[]>(
          `
    SELECT item->>'noteId' AS id FROM "CardHealthState" CROSS JOIN LATERAL jsonb_array_elements(payload->'rows') item
    WHERE user_id=$1 AND profile=$2 AND section='index' AND (item->'details'->>'lastLapse')::bigint >= $3`,
          [userId, profile, Date.now() - 30 * 86400000],
        )
      : [];
  const failed = new Set(recent.map((item) => Number(item.id)));

  return rows.map((row) => {
    const entry = vocabulary.get(row.id);
    const source = filter.source ? entry?.contributors.find((c) => c.source === filter.source) : undefined;
    const cards = anki ? (signals.get(entry?.ankiNoteId ?? 0) ?? []) : [];
    const strength = cards.length ? (Math.min(...cards.map((c) => c.strength)) as Strength) : undefined;
    return {
      ...row,
      cards,
      strength,
      known: source ? source.state === 'known' : entry?.state === VOCAB_STATE.KNOWN,
      trouble:
        anki &&
        (strength !== undefined
          ? strength === 1
          : Boolean(entry?.isLeech || (entry?.lapses ?? 0) >= 4 || failed.has(entry?.ankiNoteId ?? 0))),
    };
  });
}

export function replayWords(rows: Awaited<ReturnType<typeof loadGridWords>>) {
  return rows.flatMap((row) =>
    row.cards.flatMap((card) => (card.changes.length ? [{ text: row.text, changes: card.changes }] : [])),
  );
}

const isKnownWord = (word: Pick<GridWord, 'strength' | 'known'>) =>
  word.strength !== undefined ? word.strength >= 3 : word.known;

export async function readingProgress(
  db: DataSource,
  userId: number,
  profile: string,
  filter: StudyFilter,
  character: string,
) {
  const words = await loadGridWords(db, userId, profile, filter, character);
  const [kanji] = await db.query<{ readings: string[] }[]>(
    `SELECT coalesce(on_readings,'{}')||coalesce(kun_readings,'{}') AS readings FROM dict.kanji WHERE character=$1`,
    [character],
  );
  const readings = kanji?.readings ?? [];
  const keys = readings.map(readingKey);
  const evidence = readings.map(() => ({ known: 0, learning: 0 }));
  for (const word of words) {
    const index = readingInWord(word.parts ?? [], character, keys);
    if (index === null) continue;
    const record = evidence[index];
    if (record) record[isKnownWord(word) && !word.trouble ? 'known' : 'learning']++;
  }
  return {
    readings: Object.fromEntries(readings.map((r, i) => [r, evidence[i]])),
    words: words.map((word) => ({
      wordId: word.id,
      headword: word.text,
      reading: word.reading,
      state: isKnownWord(word) ? 'known' : 'learning',
      trouble: word.trouble,
      metrics: word.cards.map(({ interval, retention, stable }) => ({ interval, retention, stable })),
    })),
  };
}

export function catalog(db: DataSource) {
  return db.query<KanjiIndexRow[]>(`
    SELECT k.character,k.grade,k.stroke_count AS strokes,kk.level AS kanken,j.level AS jlpt,f.rank::int AS rank FROM dict.kanji k
    LEFT JOIN dict.kanji_kanken kk ON kk.character=k.character LEFT JOIN dict.kanji_jlpt j ON j.character=k.character
    LEFT JOIN dict.kanji_frequency f ON f.character=k.character
    WHERE k.grade IN (1,2,3,4,5,6,8) OR j.level IS NOT NULL OR f.rank IS NOT NULL OR kk.level IS NOT NULL
    ORDER BY f.rank NULLS LAST,k.character`);
}
