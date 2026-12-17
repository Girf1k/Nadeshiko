#!/usr/bin/env node
/**
 * The i+N allow rule lives in `@brigadasos/nadeshiko-shared/smartSearchAccess`.
 *
 * On 96a57536 the backend returned `access.unlimited` and the frontend read that field again in
 * ComprehensionFilterMenu.vue, MediaHeader.vue, and media/index.vue. The formula also treated an
 * in-app trial and SMART_SEARCH_BETA_OPEN as access. Patreon owns the trial (a trial patron is an
 * active paid tier), and there is no beta flag.
 *
 * Access is an active Seed, Flower, or Nadeshiko membership, an admin, or an admin-assigned account
 * tier that includes `smart-search`. The membership is loaded in `effectiveQuota.ts` (the same cache
 * API quota uses). The controllers and the allow rule must not read the account tier themselves:
 * linking Patreon does not write it, so a direct read locks paying members who are still stored as Free.
 *
 * The `User.smart_search_trial_ends_at` column stays: migration 1792600000000 is already on main.
 * This check fails if the app still grants, routes, or copies that trial.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const CALL_SITES = [
  'frontend/app/components/search/ComprehensionFilterMenu.vue',
  'frontend/app/components/media/MediaHeader.vue',
  'frontend/app/pages/media/index.vue',
  'backend/app/services/vocabulary/quota.ts',
];

/** These decide i+N. They must not read the account tier; `effectiveQuota.ts` is the loader. */
const TIER_BLIND = [
  'backend/app/services/vocabulary/quota.ts',
  'backend/app/controllers/smartSearchController.ts',
  'backend/app/controllers/vocabularyController.ts',
  ...CALL_SITES.slice(0, 3),
];

const SERVER_GATES = [
  'backend/app/controllers/smartSearchController.ts',
  'backend/app/controllers/vocabularyController.ts',
];

/**
 * @param {string} dir
 * @returns {Generator<string>}
 */
function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'generated' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(ts|vue)$/.test(entry) && !/\.(test|spec)\.[jt]sx?$/.test(entry)) yield path;
  }
}

/**
 * @param {string} source
 * @returns {string[]}
 */
export function unlimitedReads(source) {
  /** @type {string[]} */
  const hits = [];
  for (const raw of source.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '');
    // An i18n key such as t('support.limits.unlimited') is copy, not a read of access.unlimited.
    const code = line.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
    if (/\.unlimited\b/.test(code)) hits.push(raw.trim());
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findAccessDrift(root) {
  /** @type {string[]} */
  const errors = [];
  for (const dir of ['frontend/app', 'backend/app']) {
    for (const file of walk(join(root, dir))) {
      const rel = relative(root, file);
      for (const line of unlimitedReads(readFileSync(file, 'utf8'))) {
        errors.push(
          `${rel}: \`${line}\` reads access.unlimited. Call isSmartSearchFilterAllowed from @brigadasos/nadeshiko-shared/smartSearchAccess.`,
        );
      }
    }
  }
  for (const rel of CALL_SITES) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (!source.includes('isSmartSearchFilterAllowed')) {
      errors.push(`${rel} does not call isSmartSearchFilterAllowed.`);
    }
  }
  const quota = readFileSync(join(root, 'backend/app/services/vocabulary/quota.ts'), 'utf8');
  if (!quota.includes('hasTierFeature || isAdmin')) {
    errors.push('quota.ts must set unlimited from the smart-search feature or admin, and nothing else.');
  }
  if (!quota.includes('loadAssignedAndPatreonTiers') || !quota.includes('patreonTier?.features')) {
    errors.push('quota.ts must fold the Patreon-earned tier features into the i+N decision.');
  }
  if (!quota.includes('resolveUserSmartSearchAccess')) {
    errors.push('quota.ts must export resolveUserSmartSearchAccess for the controllers.');
  }
  for (const rel of TIER_BLIND) {
    const source = readFileSync(join(root, rel), 'utf8');
    if (/\btierId\b|\btier_id\b|\bTier\.find/.test(source)) {
      errors.push(
        `${rel} reads the account tier directly. i+N has to go through resolveUserSmartSearchAccess, which loads the linked membership.`,
      );
    }
  }
  for (const rel of SERVER_GATES) {
    const source = readFileSync(join(root, rel), 'utf8');
    const withoutLoader = source.replaceAll('resolveUserSmartSearchAccess', '');
    if (withoutLoader.includes('resolveSmartSearchAccess') || !source.includes('resolveUserSmartSearchAccess')) {
      errors.push(`${rel} must call resolveUserSmartSearchAccess and not resolveSmartSearchAccess.`);
    }
  }
  for (const banned of ['smartSearchTrialEndsAt', 'betaOpen', 'grantSmartSearchTrial', 'TRIAL_DURATION_DAYS']) {
    if (quota.includes(banned)) errors.push(`quota.ts still mentions ${banned}.`);
  }
  const routes = readFileSync(join(root, 'backend/config/routes.ts'), 'utf8');
  if (routes.includes('/v1/user/vocabulary/trial') || routes.includes('activateSmartSearchTrial')) {
    errors.push('routes.ts still exposes the in-app trial.');
  }
  const quotaTest = readFileSync(join(root, 'backend/tests/services/vocabulary/quota.test.ts'), 'utf8');
  if (!quotaTest.includes("role: 'ADMIN'")) errors.push("quota.test.ts does not cover role: 'ADMIN'.");
  if (!quotaTest.includes("['smart-search']")) {
    errors.push('quota.test.ts does not cover the Seed smart-search feature.');
  }
  if (!quotaTest.includes('unlimited: false')) errors.push('quota.test.ts does not cover a free reader.');
  for (const needle of [
    "tierId: 'free'",
    'active_patron',
    'declined_patron',
    'former_patron',
    'PATREON_QUOTA_STALE_MS',
  ]) {
    if (!quotaTest.includes(needle)) errors.push(`quota.test.ts does not cover ${needle}.`);
  }
  const controllerTest = readFileSync(join(root, 'backend/tests/controllers/smartSearchController.test.ts'), 'utf8');
  if (!controllerTest.includes('toBe(401)')) {
    errors.push('smartSearchController.test.ts does not cover a logged-out reader.');
  }
  for (const needle of ["tierId: 'free'", "role: 'ADMIN'", 'active_patron', 'declined_patron', 'former_patron']) {
    if (!controllerTest.includes(needle)) errors.push(`smartSearchController.test.ts does not cover ${needle}.`);
  }
  const menuTest = readFileSync(join(root, 'frontend/app/components/search/ComprehensionFilterMenu.test.ts'), 'utf8');
  for (const needle of ['Seed', 'Flower', 'Nadeshiko', '/plus']) {
    if (!menuTest.includes(needle)) errors.push(`ComprehensionFilterMenu.test.ts does not cover ${needle}.`);
  }
  for (const locale of ['en', 'es', 'ja', 'id', 'pt-BR', 'zh-CN', 'zh-Hant', 'ru']) {
    const data = JSON.parse(readFileSync(join(root, `frontend/i18n/locales/${locale}.json`), 'utf8'));
    for (const key of ['startTrial', 'trialDaysLeft']) {
      if (data.vocabulary?.[key] !== undefined) {
        errors.push(`${locale}.json still has vocabulary.${key}. The in-app trial is gone; Patreon owns it.`);
      }
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findAccessDrift(root);
  if (errors.length > 0) {
    console.error(`Smart Search access check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log(
    'Smart Search access check passed: active Patreon tier, assigned tier, or admin; no raw account-tier reads; no in-app trial',
  );
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
