import { expect, test, vi } from 'vitest';
import { readLeechMetadata } from './leechMetadata';
import { readUrgency, scanLeeches, urgencyTier } from './liveLeeches';

const scope = { decks: 'deck:Mining', word: 'Term', reading: 'Kana', threshold: 4 };

test('batches by note, preserving duplicate spellings and the worst sibling lapse count', async () => {
  const ids = Array.from({ length: 21 }, (_, i) => i + 1);
  const invoke = vi.fn(async (action: string, params: { notes?: number[]; cards?: number[] }) => {
    if (action === 'findNotes') return { result: ids };
    if (action === 'notesInfo')
      return {
        result: params.notes!.map((noteId) => ({
          noteId,
          cards: [noteId * 2, noteId * 2 + 1],
          tags: ['Leech'],
          fields: { Term: { value: '<b>勇気</b>' }, Kana: { value: '勇気[ゆうき]' } },
        })),
      };
    if (action === 'cardsInfo')
      return {
        result: params.cards!.map((cardId) => ({
          cardId,
          note: Math.floor(cardId / 2),
          deckName: 'Mining',
          queue: cardId % 2 ? -1 : 2,
          lapses: cardId % 2 ? 7 : 3,
        })),
      };
    return { result: { 2: [{ id: 100, ease: 1, type: 1 }] } };
  });
  const progress: number[][] = [];
  const result = await scanLeeches(
    scope,
    invoke,
    () => false,
    (rows, _, completed, total) => {
      progress.push([rows.length, completed, total]);
    },
  );
  expect(progress).toEqual([[20, 20, 21]]);
  expect(invoke).toHaveBeenCalledWith(
    'findNotes',
    { query: '(deck:Mining) (tag:leech OR prop:lapses>=4)' },
    { silent: true },
  );
  expect(invoke.mock.calls.filter(([action]) => action === 'notesInfo')).toHaveLength(2);
  expect(result?.rows).toHaveLength(21);
  expect(result?.rows[0]).toMatchObject({
    headword: '勇気',
    reading: 'ゆうき',
    isLeech: true,
    lapses: 7,
    suspendedCount: 1,
    details: { decks: ['Mining'], lastLapse: 100 },
  });
  expect(result?.snapshots[21]?.suspendedCardIds).toEqual([43]);
});

test('a failed batch cannot replace the cache with a partial list', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [1, 2] })
    .mockResolvedValueOnce({ result: [] });
  await expect(scanLeeches(scope, invoke, () => false)).rejects.toThrow('Incomplete notesInfo');
});

test('keeps first paint small and bounds round trips on a large collection', async () => {
  const ids = Array.from({ length: 2232 }, (_, i) => i + 1);
  const batches: number[] = [];
  const result = await scanLeeches(
    scope,
    async (action, raw) => {
      const params = raw as { notes: number[]; cards: number[] };
      if (action === 'findNotes') return { result: ids };
      if (action === 'notesInfo') {
        batches.push(params.notes.length);
        return {
          result: params.notes.map((noteId) => ({
            noteId,
            cards: [noteId],
            fields: { Term: { value: '猫' } },
          })),
        };
      }
      if (action === 'cardsInfo')
        return { result: params.cards.map((cardId) => ({ cardId, note: cardId, lapses: 4 })) };
      return { result: {} };
    },
    () => false,
  );
  expect(batches[0]).toBe(20);
  expect(batches.length).toBeLessThanOrEqual(15);
  expect(result?.rows.map((row) => row.noteId)).toEqual(ids);
});

test('asks only for table metadata and falls back for older AnkiConnect versions', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: null, error: "unexpected keyword argument 'fields'" })
    .mockResolvedValueOnce({ result: [{ cardId: 3, note: 1, deckName: 'Mining', queue: 0, lapses: 5 }] });
  const result = await readLeechMetadata([1], invoke, undefined, { cardIds: [3], deferReviews: true });
  expect(invoke.mock.calls[0]?.[1]).toEqual({ cards: [3], fields: ['cardId', 'note', 'deckName', 'queue', 'lapses'] });
  expect(invoke.mock.calls[1]?.[1]).toEqual({ cards: [3] });
  expect(result[1]?.lapses).toBe(5);
});

test('reads urgency with two scoped searches and ranks due, failed and suspended notes', async () => {
  const queries: string[] = [];
  const invoke = vi.fn(async (_action: string, params: { query?: string }) => {
    queries.push(params.query ?? '');
    return { result: params.query?.includes('rated:30:1') ? [2, 3] : [1, 2] };
  });
  const urgency = await readUrgency(scope, invoke as never);
  expect(queries).toEqual([
    '(deck:Mining) (tag:leech OR prop:lapses>=4) -is:suspended (prop:due<=7 OR is:learn)',
    '(deck:Mining) (tag:leech OR prop:lapses>=4) rated:30:1',
  ]);
  expect([1, 2, 3, 4].map((id) => urgencyTier(id, urgency, false))).toEqual([1, 0, 2, 3]);
  expect(urgencyTier(4, urgency, true)).toBe(4);
  expect(urgencyTier(1, null, false)).toBeUndefined();
});
