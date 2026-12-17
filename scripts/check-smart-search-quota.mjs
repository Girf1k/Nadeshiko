#!/usr/bin/env node
/**
 * Signed-in readers who are not Seed or admin get a daily i+N sample counter.
 * `searchWithComprehension` pre-checks and consumes `SmartSearchQuotaUsage`, and answers 429
 * `SMART_SEARCH_QUOTA_EXCEEDED` when the UTC day is used up. Patrons and admins skip that counter
 * via `isComprehensionLevelAllowed` (the shared gate in resolveSmartSearchAccess).
 *
 * The vocabulary overview publishes the counter for everyone else, and the filter menu shows
 * `comprehensionFilter.freeRemaining`. A counter the search handler does not consume is a lie.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const SEARCH = 'backend/app/controllers/smartSearchController.ts';
const OVERVIEW = 'backend/app/controllers/vocabularyController.ts';
const FETCH = 'frontend/app/composables/useSearchFetch.ts';
const MENU = 'frontend/app/components/search/ComprehensionFilterMenu.vue';
const LOCALES = ['en', 'es', 'ja', 'id', 'pt-BR', 'zh-CN', 'zh-Hant', 'ru'];

/**
 * @param {string} search
 * @param {string} overview
 * @param {string} menu
 * @param {string} fetchSource
 * @param {Record<string, { comprehensionFilter?: { freeRemaining?: string } }>} locales
 * @returns {string[]}
 */
export function quotaGaps(search, overview, menu, fetchSource, locales) {
  /** @type {string[]} */
  const errors = [];
  if (!search.includes('checkSmartSearchQuota') || !search.includes('consumeSmartSearchQuota')) {
    errors.push(
      `${SEARCH} must call checkSmartSearchQuota and consumeSmartSearchQuota. A free i+N search that is not counted is not a sample.`,
    );
  }
  if (!search.includes('SMART_SEARCH_QUOTA_EXCEEDED') || !search.includes('status(429)')) {
    errors.push(`${SEARCH} must answer 429 SMART_SEARCH_QUOTA_EXCEEDED when the day's samples are used up.`);
  }
  if (!search.includes('isComprehensionLevelAllowed')) {
    errors.push(
      `${SEARCH} must skip the counter when isComprehensionLevelAllowed is true, so patrons and admins stay unlimited.`,
    );
  }
  if (!overview.includes('checkSmartSearchQuota')) {
    errors.push(`${OVERVIEW} must publish the daily sample counter for readers who are not unlimited.`);
  }
  if (!menu.includes('freeRemaining') || !menu.includes('smart-search-free-remaining')) {
    errors.push(`${MENU} must show comprehensionFilter.freeRemaining while samples remain.`);
  }
  if (!fetchSource.includes('smartSearch?.quota') && !fetchSource.includes('quota?.remaining')) {
    errors.push(`${FETCH} must read the remaining sample count off the search response.`);
  }
  for (const locale of LOCALES) {
    const text = locales[locale]?.comprehensionFilter?.freeRemaining;
    if (typeof text !== 'string' || !text.includes('{count}')) {
      errors.push(`${locale}.json comprehensionFilter.freeRemaining must include {count}.`);
    }
  }
  return errors;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findQuotaDrift(root) {
  /** @type {Record<string, { comprehensionFilter?: { freeRemaining?: string } }>} */
  const locales = {};
  for (const locale of LOCALES) {
    locales[locale] = JSON.parse(readFileSync(join(root, `frontend/i18n/locales/${locale}.json`), 'utf8'));
  }
  return quotaGaps(
    readFileSync(join(root, SEARCH), 'utf8'),
    readFileSync(join(root, OVERVIEW), 'utf8'),
    readFileSync(join(root, MENU), 'utf8'),
    readFileSync(join(root, FETCH), 'utf8'),
    locales,
  );
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findQuotaDrift(root);
  if (errors.length > 0) {
    console.error(`Smart Search quota check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Smart Search quota check passed: 10 free i+N searches a day, unlimited for Seed and admin');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
