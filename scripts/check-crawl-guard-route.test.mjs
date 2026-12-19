import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  crawlSurfaces,
  findCrawlGuardRouteDrift,
  isCopiedCrawlRoute,
  missingCrawlSurfaces,
} from './check-crawl-guard-route.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const SENTENCE_ONLY = String.raw`const route = /^\/(en|es|ja|zh|zh-hant|pt-BR|id)\/sentence\/[^/]+\/?$/;`;
const COPIED_BOTH = String.raw`if (!/^\/(en|es|ja|zh|zh-hant|pt-BR|id)\/(sentence|search|kanji)\/[^/]+\/?$/.test(path)) return;`;

test('flags the sentence-only route from 1a62ddaa (#756)', () => {
  assert.deepEqual(crawlSurfaces(SENTENCE_ONLY), ['sentence']);
  assert.deepEqual(missingCrawlSurfaces(SENTENCE_ONLY), ['search', 'kanji']);
  assert.equal(isCopiedCrawlRoute(SENTENCE_ONLY), true);
});

test('flags the copied search/kanji regex that c6130d4d (#758) had to keep in two files', () => {
  assert.deepEqual(missingCrawlSurfaces(COPIED_BOTH), []);
  assert.equal(isCopiedCrawlRoute(COPIED_BOTH), true);
});

test('the working tree has one crawl-guard route', () => {
  assert.deepEqual(findCrawlGuardRouteDrift(repoRoot), []);
});
