import { expect, test } from 'vitest';
import { collectReviews, reviewSignal, withReplay } from './kanjiReview';
const card = { note: 7, cardId: 42, deckName: 'JP', interval: 90 };
const logs = [1, 2, 3, 4].map((day) => ({ id: Date.UTC(2025, 0, day), ease: 3, type: 1, ivl: day * 8 }));
test('separates historical interval evidence and current FSRS stability', () => {
  const low = reviewSignal(card, logs, false);
  expect(low?.strength).toBe(3);
  expect(low?.changes.at(-1)?.[1]).toBe(4);
  expect(reviewSignal(card, logs, true)?.strength).toBe(4);
  expect(reviewSignal(card, logs, null)?.strength).toBe(4);
  expect(reviewSignal(card, [], null)).toBeNull();
  const failed = reviewSignal(card, [...logs, { ...logs[0]!, id: Date.UTC(2025, 0, 5), ease: 1 }], true);
  expect(failed?.retention).toBe(80);
  expect(failed?.strength).toBe(1);
});
test('reconstructs earlier dates without applying future results or overriding recorded days', () => {
  const grid = { familiar: '月', weak: '', learning: '', struggling: '' };
  const days = withReplay({
    days: [
      { day: '2025-01-02', grid },
      { day: '2026-01-01', grid },
    ],
    index: [],
    replay: [
      {
        text: '食事',
        changes: [
          [20089, 2],
          [20090, 3],
          [20091, 4],
        ],
      },
      { text: '食堂', changes: [[20091, 4]] },
    ],
  });
  expect(days.map((d) => d.day)).toEqual(['2025-01-01', '2025-01-02', '2025-01-03', '2026-01-01']);
  expect(days[0]?.grid.learning).toContain('食');
  expect(days[1]?.grid.familiar).toBe('月');
  expect(days[2]?.grid.familiar).toBe('食');
});
test('uses intervals with a legacy scheduler and rejects incomplete review responses', async () => {
  const invoke = async (action: string, params: object) => {
    if (action === 'findCards') return { result: JSON.stringify(params).includes('nid:') ? [42] : null };
    if (action === 'cardsInfo') return { result: [card] };
    return { result: { 42: logs } };
  };
  const result = await collectReviews([7], invoke, () => {});
  expect(result[0]).toMatchObject({ note: 7, retention: 100, stable: null, strength: 4 });
  await expect(
    collectReviews(
      [7],
      (action, params) => (action === 'getReviewsOfCards' ? Promise.resolve({ result: {} }) : invoke(action, params)),
      () => {},
    ),
  ).rejects.toThrow();
});
