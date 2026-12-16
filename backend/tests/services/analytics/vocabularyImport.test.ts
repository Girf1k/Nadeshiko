import { captureVocabularyImportJob, resetAnalyticsClientForTests } from '@app/services/analytics/posthog';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const capture = vi.fn();

vi.mock('posthog-node', () => ({
  PostHog: class {
    capture = capture;
    shutdown = async () => {};
  },
}));

vi.mock('@config/config', () => ({
  config: { POSTHOG_API_KEY: 'phc_test', POSTHOG_HOST: 'https://example.test' },
}));

beforeEach(() => {
  capture.mockClear();
  resetAnalyticsClientForTests();
});

describe('captureVocabularyImportJob', () => {
  it('sends unmatched notes per reason as flat properties', () => {
    captureVocabularyImportJob({
      userId: 386,
      outcome: 'applied',
      source: 'anki',
      importId: 7,
      noteCount: 209,
      chunkTotal: 1,
      replace: true,
      durationMs: 120,
      matched: 19,
      unmatched: 130,
      unmatchedByReason: { not_in_dict: 112, sentence: 18 },
    });

    const properties = capture.mock.calls[0]?.[0].properties;
    expect(properties).toMatchObject({ unmatched: 130, unmatched_not_in_dict: 112, unmatched_sentence: 18 });
    expect(properties).not.toHaveProperty('unmatched_empty');
  });

  it('adds no reason properties to a failed job', () => {
    captureVocabularyImportJob({
      userId: 386,
      outcome: 'failed',
      source: 'anki',
      importId: 8,
      noteCount: 209,
      chunkTotal: 1,
      replace: true,
      durationMs: 5,
      errorKind: 'job_lost',
    });

    const keys = Object.keys(capture.mock.calls[0]?.[0].properties ?? {});
    expect(keys.some((k) => k.startsWith('unmatched_'))).toBe(false);
  });
});
