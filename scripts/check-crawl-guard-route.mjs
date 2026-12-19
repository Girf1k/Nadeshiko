#!/usr/bin/env node
/**
 * The crawl guard's path lives once, in `CRAWL_GUARD_PATH`.
 *
 * 1a62ddaa (#756) matched only `/sentence/`, and the same regex was copied into
 * frontend/server/middleware/97-sentence-shadow.ts. c6130d4d (#758) had to add search and kanji
 * in both files. A later edit of one copy would guard a different set of pages than the other.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const SURFACES = ['sentence', 'search', 'kanji'];
const DEFINITION = 'frontend/route-normalization.mjs';
const CONSUMERS = ['frontend/sentence-shadow.mjs', 'frontend/server/middleware/97-sentence-shadow.ts'];

/**
 * Surfaces named by a copied locale regex, or by the CRAWL_GUARD_SURFACES array.
 * The #756 regex names only `sentence`.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function crawlSurfaces(source) {
  const declared = source.match(/CRAWL_GUARD_SURFACES\s*=\s*\[([^\]]*)\]/);
  if (declared) return [...declared[1].matchAll(/['"]([a-z]+)['"]/g)].map((match) => match[1]);
  const grouped = source.match(/\\\/\((sentence(?:\|[a-z]+)*)\)\\\//);
  if (grouped) return grouped[1].split('|');
  if (/\(en\|es\|ja\|zh[\s\S]{0,120}\\\/sentence\\\//.test(source)) return ['sentence'];
  return [];
}

/**
 * @param {string} source
 * @returns {string[]}
 */
export function missingCrawlSurfaces(source) {
  const have = new Set(crawlSurfaces(source));
  return SURFACES.filter((name) => !have.has(name));
}

/**
 * The locale/path regex pasted into a second file. #756 and #758 each edited both copies.
 *
 * @param {string} source
 * @returns {boolean}
 */
export function isCopiedCrawlRoute(source) {
  return /\(en\|es\|ja\|zh/.test(source);
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findCrawlGuardRouteDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const definition = readFileSync(join(root, DEFINITION), 'utf8');
  if (!definition.includes('export const CRAWL_GUARD_PATH')) {
    errors.push(`${DEFINITION} must export CRAWL_GUARD_PATH. That is the only crawl-guard route.`);
  }
  const missing = missingCrawlSurfaces(definition);
  if (missing.length > 0) {
    errors.push(
      `${DEFINITION} CRAWL_GUARD_SURFACES is missing ${missing.join(', ')}. ` +
        '1a62ddaa (#756) guarded only /sentence/, so search and kanji crawls were not throttled until c6130d4d (#758).',
    );
  }
  for (const rel of CONSUMERS) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (!source.includes('CRAWL_GUARD_PATH')) {
      errors.push(`${rel} must use CRAWL_GUARD_PATH from ${DEFINITION}.`);
    }
    if (isCopiedCrawlRoute(source)) {
      errors.push(
        `${rel} copies the crawl-guard regex. Use CRAWL_GUARD_PATH. ` +
          '1a62ddaa (#756) and c6130d4d (#758) each had to patch this copy and frontend/sentence-shadow.mjs.',
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findCrawlGuardRouteDrift(root);
  if (errors.length > 0) {
    console.error(`Crawl guard route check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Crawl guard route check passed: one path covers sentence, search, and kanji');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
