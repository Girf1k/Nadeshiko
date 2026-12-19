#!/usr/bin/env node
/**
 * `scope` on a table cell is a header. `scope` on `<i18n-t>` is vue-i18n's translation scope.
 * Biome's noHeaderScope rule cannot tell them apart, so it is off for Vue files.
 *
 * 4ebb723b copied `biome-ignore lint/a11y/noHeaderScope` onto the supporters page, and c0243bb6
 * (#747) copied it onto Card Health. Delete the suppression. This check allows the attribute on
 * th, td, and i18n-t only.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = new Set(['th', 'td', 'i18n-t', 'I18nT']);

/**
 * @param {string} source
 * @param {number} index
 * @returns {string | null}
 */
function tagAt(source, index) {
  for (let i = index; i >= 0; i--) {
    if (source[i] === '>') return null;
    if (source[i] !== '<') continue;
    if (source[i + 1] === '/' || source[i + 1] === '!') continue;
    const match = /^([A-Za-z][\w:-]*)/.exec(source.slice(i + 1));
    return match ? match[1] : null;
  }
  return null;
}

/**
 * @param {string} rel
 * @param {string} source
 * @returns {string[]}
 */
export function headerScopeIssues(rel, source) {
  /** @type {string[]} */
  const errors = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('lint/a11y/noHeaderScope')) continue;
    errors.push(
      `${rel}:${i + 1} delete the noHeaderScope suppression. vue-i18n's scope is not a table header; ` +
        'scope is allowed on th, td, and i18n-t. 4ebb723b copied this ignore onto the supporters page, ' +
        'and c0243bb6 (#747) copied it onto Card Health.',
    );
  }
  const template = source
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<style\b[\s\S]*?<\/style>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  for (const match of template.matchAll(/\bscope\s*=/g)) {
    const tag = tagAt(template, match.index ?? 0);
    if (tag && ALLOWED.has(tag)) continue;
    const shown = tag ? `<${tag} scope>` : 'scope';
    errors.push(
      `${rel}: ${shown} is not a column or row header. Put scope on th or td. ` +
        'i18n-t may use scope="global" for vue-i18n. Do not suppress lint/a11y/noHeaderScope.',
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
    else if (entry.endsWith('.vue')) yield path;
  }
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findHeaderScopeIssues(root) {
  /** @type {string[]} */
  const errors = [];
  for (const file of walk(join(root, 'frontend'))) {
    const rel = relative(root, file);
    errors.push(...headerScopeIssues(rel, readFileSync(file, 'utf8')));
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findHeaderScopeIssues(root);
  if (errors.length > 0) {
    console.error(`Header scope check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Header scope check passed: scope is only on th, td, and i18n-t, with no suppression');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
