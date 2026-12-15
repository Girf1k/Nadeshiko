import { expect, test, vi } from 'vitest';
import { afterRescue, readLeechMetadata, rescueImpact, rescueState } from './leechMetadata';

test('groups cards by note and ignores learning, relearning and successful reviews', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [{ cards: [1, 2] }] })
    .mockResolvedValueOnce({
      result: [
        { cardId: 1, note: 20, deckName: 'Mining' },
        { cardId: 2, note: 20, deckName: 'Anime' },
      ],
    })
    .mockResolvedValueOnce({
      result: {
        1: [
          { type: 1, ease: 1, id: 100 },
          { type: 1, ease: 3, id: 500 },
        ],
        2: [
          { type: 1, ease: 1, id: 200 },
          { type: 0, ease: 1, id: 400 },
          { type: 2, ease: 1, id: 300 },
        ],
      },
    });
  expect(await readLeechMetadata([20], invoke)).toEqual({
    20: { decks: ['Mining', 'Anime'], lastLapse: 200 },
  });
});

test('keeps the deck when AnkiConnect cannot return reviews', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [{ cards: [1] }] })
    .mockResolvedValueOnce({ result: [{ cardId: 1, note: 20, deckName: 'Mining' }] })
    .mockRejectedValueOnce(new Error('Unavailable'));
  expect(await readLeechMetadata([20], invoke)).toEqual({ 20: { decks: ['Mining'], lastLapse: null } });
});

test('counts only scheduled reviews after a rescue across all siblings, regardless of log order', () => {
  const logs = {
    1: [
      { type: 1, ease: 1, id: 100 },
      { type: 1, ease: 3, id: 500 },
    ],
    2: [
      { type: 2, ease: 1, id: 700 },
      { type: 1, ease: 1, id: 600 },
      { type: 1, ease: 2, id: 400 },
    ],
  };
  expect(afterRescue([1, 2], logs, 100)).toEqual({
    since: 100,
    total: 3,
    passed: 2,
    latestFailed: true,
    before: [],
    recent: [true, true, false],
  });
  expect(afterRescue([1], logs, 100)?.latestFailed).toBe(false);
  expect(afterRescue([1], logs, 500)?.total).toBe(0);
  expect(afterRescue([1, 3], logs, 100)).toBeUndefined();
  expect(afterRescue([], logs, 100)).toBeUndefined();
});

test('reuses the page review request for rescued notes outside the lapse queue', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ result: [{ cardId: 1, note: 20, deckName: 'Mining' }] })
    .mockResolvedValueOnce({ result: { 1: [{ type: 1, ease: 3, id: 120 }] } });
  const result = await readLeechMetadata([20], invoke, undefined, { cardIds: [1], rescues: new Map([[20, 110]]) });
  expect(result[20]?.followUp).toEqual({
    since: 110,
    total: 1,
    passed: 1,
    latestFailed: false,
    before: [],
    recent: [true],
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});

test('distinguishes progress from missing data and flags relapses immediately', () => {
  const state = (before: number[], after: number[]) =>
    rescueState(
      afterRescue(
        [1],
        {
          1: [...before, ...after].map((ease, i) => ({ type: 1, id: 101 + 2 * (i - before.length), ease })),
        },
        100,
      ),
    );
  expect(rescueState()).toBe('unavailable');
  expect(state([], [])).toBe('waiting');
  expect(state([], [3, 3, 3])).toBe('monitoring');
  expect(state([1, 3], [3, 3, 3])).toBe('improving');
  expect(state([3, 3], [3, 3, 3])).toBe('monitoring');
  expect(state([1], [3, 3, 3, 3, 3])).toBe('recovered');
  expect(state([1], [3, 3, 3, 3, 3, 1])).toBe('attention');
  expect(state([], [1, 1, 3])).toBe('attention');
});

test('claims a rescue result only from cards with enough reviews on both sides', () => {
  const card = (before: boolean[], after: boolean[]) => ({
    since: 1,
    before,
    recent: after.slice(-10),
    total: after.length,
    passed: after.filter(Boolean).length,
    latestFailed: after.at(-1) === false,
  });
  const helped = card([false, false, true, false], [true, true, true]);
  const worse = card([true, true, true], [true, false, false]);
  const thin = card([false, false, false], [true]);
  // Four qualifying cards and one too thin to judge: no claim yet.
  expect(rescueImpact([helped, helped, helped, worse, thin, undefined])).toBeNull();
  expect(rescueImpact([helped, helped, helped, helped, worse, thin])).toEqual({
    cards: 5,
    improved: 4,
    before: 37,
    after: 87,
  });
});
