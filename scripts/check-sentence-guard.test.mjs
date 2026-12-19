import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findSentenceGuardDrift, sentenceGuardProblems } from './check-sentence-guard.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the ND_SENTENCE_GUARD switch introduced in 1a62ddaa', () => {
  const source = `
if (['shadow', 'enforce'].includes(process.env.ND_SENTENCE_GUARD) && process.env.NADESHIKO_SITEMAP_GENERATOR !== '1') {
  installShadow(metrics.getMeter('nadeshiko-frontend'), process.env.ND_SENTENCE_GUARD === 'enforce');
}
`;
  const errors = sentenceGuardProblems(source);
  assert.ok(errors.some((error) => error.includes('ND_SENTENCE_GUARD') && error.includes('1a62ddaa')));
  assert.ok(errors.some((error) => error.includes('installShadow')));
});

test('accepts an always-on guard that still skips the sitemap generator', () => {
  const source = `
if (process.env.NADESHIKO_SITEMAP_GENERATOR !== '1') {
  installShadow(metrics.getMeter('nadeshiko-frontend'), true);
}
`;
  assert.deepEqual(sentenceGuardProblems(source), []);
});

test('the working tree keeps the crawl guard on', () => {
  assert.deepEqual(findSentenceGuardDrift(repoRoot), []);
});
