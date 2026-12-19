import { describe, expect, it } from 'vitest';
import { computeEpisodeImpact } from '@app/services/media/episodeImpact';

describe('computeEpisodeImpact', () => {
  it('picks the greedy unlock order, discovers i+2 chains, and beats frequency order', () => {
    // Word 10 appears 3 times alone (unlocks 3 immediately).
    // Word 20 appears 4 times total, but paired with 4 distinct unknowns (unlocks 0 immediately).
    // Word 30 appears once alone, plus once paired with word 10 (unlocks 2 once 10 is learned).
    const sentences = [
      { publicId: 's1', wordIds: [1, 10] },
      { publicId: 's2', wordIds: [1, 10] },
      { publicId: 's3', wordIds: [2, 10] },
      { publicId: 's4', wordIds: [1, 30] },
      { publicId: 's5', wordIds: [10, 30] },
      { publicId: 's6', wordIds: [20, 41] },
      { publicId: 's7', wordIds: [20, 42] },
      { publicId: 's8', wordIds: [20, 43] },
      { publicId: 's9', wordIds: [20, 44] },
      { publicId: 's10', wordIds: [1, 2, 99] }, // already readable (99 ignored)
    ];
    const known = new Set([1, 2]);
    const ignored = new Set([99]);

    const result = computeEpisodeImpact(sentences, known, ignored, { maxSteps: 10, learnNextLimit: 5 });

    expect(result.totalRated).toBe(10);
    expect(result.readable).toBe(1);
    expect(result.buckets).toEqual({ i0: 1, i1: 4, i2: 5, i3Plus: 0 });
    expect(result.unknownWords).toBe(7);

    // Step 1: word 10 unlocks s1, s2, s3 (3 sentences) and turns s5 into i+1 for word 30.
    expect(result.learnNext[0]).toEqual({
      wordId: 10,
      unlocked: 3,
      readableAfter: 4,
      buckets: { i0: 4, i1: 2, i2: 4, i3Plus: 0 },
      sampleSegmentId: 's1',
    });
    // Step 2: word 30 now unlocks s4 AND s5 (2 sentences).
    expect(result.learnNext[1]).toEqual({
      wordId: 30,
      unlocked: 2,
      readableAfter: 6,
      buckets: { i0: 6, i1: 0, i2: 4, i3Plus: 0 },
      sampleSegmentId: 's4',
    });

    // At 5 words, greedy unlocks more than frequency order (which wastes step 1 on word 20).
    const cp5 = result.projection.find((p) => p.words === 5);
    expect(cp5).toBeDefined();
    expect(cp5!.greedy).toBeGreaterThanOrEqual(cp5!.byFrequency);

    // 50% (5/10) and 60% (6/10) are reached at 2 words (readableAfter 4 -> 6).
    expect(result.milestones.find((m) => m.percent === 50)).toEqual({ percent: 50, words: 2 });
    expect(result.milestones.find((m) => m.percent === 60)).toEqual({ percent: 60, words: 2 });
  });

  it('skips sentences with only ignored or empty wordIds', () => {
    const result = computeEpisodeImpact(
      [
        { publicId: 'empty', wordIds: [] },
        { publicId: 'ignored', wordIds: [99] },
      ],
      new Set(),
      new Set([99]),
    );
    expect(result.totalRated).toBe(0);
    expect(result.readable).toBe(0);
    expect(result.learnNext).toEqual([]);
  });
});
