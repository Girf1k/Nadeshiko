#!/usr/bin/env node
/**
 * The multilingual crawl guard is always on. An env mode must not turn it off or leave it in shadow.
 *
 * 1a62ddaa (#756) installed it behind ND_SENTENCE_GUARD: unset meant the guard did not run, and
 * `shadow` counted crawls without refusing them. Deployed hosts set `enforce`, which is the
 * feature. The sitemap generator still skips it via NADESHIKO_SITEMAP_GENERATOR, because that
 * process would throttle itself.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const INSTRUMENTATION = 'frontend/instrumentation.mjs';
const ENFORCE_CALL = /installShadow\(\s*metrics\.getMeter\([^)]*\)\s*,\s*true\s*\)/;

/**
 * @param {string} source
 * @returns {string[]}
 */
export function sentenceGuardProblems(source) {
  /** @type {string[]} */
  const errors = [];
  if (source.includes('ND_SENTENCE_GUARD')) {
    errors.push(
      'Delete ND_SENTENCE_GUARD and call installShadow(meter, true). ' +
        '1a62ddaa (#756) left the crawl guard off unless the host set shadow or enforce.',
    );
  }
  if (!ENFORCE_CALL.test(source)) {
    errors.push(
      'frontend/instrumentation.mjs must call installShadow(metrics.getMeter(...), true). ' +
        '1a62ddaa (#756) passed ND_SENTENCE_GUARD === "enforce", so an unset variable did not refuse crawls.',
    );
  }
  return errors;
}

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
    if (entry === 'node_modules' || entry === '.nuxt' || entry === 'dist' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(mjs|ts|vue|js)$/.test(entry) && !/\.(test|spec)\.[jt]sx?$/.test(entry) && !entry.endsWith('.test.mjs'))
      yield path;
  }
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findSentenceGuardDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const instrumentation = readFileSync(join(root, INSTRUMENTATION), 'utf8');
  for (const problem of sentenceGuardProblems(instrumentation)) errors.push(`${INSTRUMENTATION}: ${problem}`);
  for (const file of walk(join(root, 'frontend'))) {
    const rel = relative(root, file).split(sep).join('/');
    if (rel === INSTRUMENTATION) continue;
    const source = readFileSync(file, 'utf8');
    if (!source.includes('ND_SENTENCE_GUARD')) continue;
    errors.push(
      `${rel}: delete ND_SENTENCE_GUARD. 1a62ddaa (#756) used it as an env feature flag. The crawl guard stays on.`,
    );
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findSentenceGuardDrift(root);
  if (errors.length > 0) {
    console.error(`Sentence guard check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Sentence guard check passed: the crawl guard is on, with no ND_SENTENCE_GUARD flag');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
