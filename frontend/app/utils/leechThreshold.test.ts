import { expect, test, vi } from 'vitest';
import { frequentLapses, readLeechThreshold } from './leechThreshold';

test('frequent lapses start at half of the leech threshold', () => {
  expect(frequentLapses(8)).toBe(4);
  expect(frequentLapses(12)).toBe(6);
  expect(frequentLapses(7)).toBe(4);
  expect(frequentLapses(1)).toBe(1);
});

test('reads the lowest leech threshold among valid deck options', async () => {
  const invoke = vi.fn(async (action: string) => {
    if (action === 'deckNames') return { result: ['A', 'B', 'C', 'D'] };
    return {
      result: [
        { result: { lapse: { leechFails: 12 } }, error: null },
        { result: { lapse: { leechFails: 9 } }, error: null },
        { result: false, error: null },
        { lapse: { leechFails: 0 } },
      ],
    };
  });
  await expect(readLeechThreshold(invoke)).resolves.toBe(9);
  expect(invoke).toHaveBeenCalledWith(
    'multi',
    { actions: expect.arrayContaining([{ action: 'getDeckConfig', params: { deck: 'B' } }]) },
    { silent: true },
  );
});

test('returns null when Anki does not report any deck options', async () => {
  await expect(readLeechThreshold(async () => ({ result: [] }))).resolves.toBeNull();
  await expect(readLeechThreshold(async () => null)).resolves.toBeNull();
});
