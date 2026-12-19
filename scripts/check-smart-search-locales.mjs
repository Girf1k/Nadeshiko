#!/usr/bin/env node
/**
 * Smart Search filter copy that is still the English sentence in another locale.
 *
 * On 96a57536 `comprehensionFilter` and `vocabulary.startTrial` were translated in Spanish
 * and left as English in ja, id, pt-BR, zh-CN, and zh-Hant. `comprehensionFilter.off` ("Off")
 * was English in every locale, including Spanish. Key parity does not catch that.
 *
 * 4e31d1f4 copied the supporters-page sentence glosses (`support.smartSearch.demo`) into ja.json
 * as the English sentence. es, id, pt-BR, zh-CN, and zh-Hant were translated in that same commit.
 *
 * `vocabulary.startTrial` and `vocabulary.trialDaysLeft` are part of the check when they exist.
 * #722 deletes them (Patreon owns the trial). A translation has to keep the same `{placeholders}`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = ['en', 'es', 'ja', 'id', 'pt-BR', 'zh-CN', 'zh-Hant', 'ru'];
const LATIN_WORD = /[A-Za-z]{3,}/;

/**
 * @param {unknown} value
 * @param {string} prefix
 * @param {Record<string, string>} out
 */
function flatten(value, prefix, out) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }
  if (typeof value === 'string') out[prefix] = value;
}

/**
 * @param {string} text
 * @returns {string}
 */
export function placeholders(text) {
  return [...text.matchAll(/\{[A-Za-z0-9_]+\}/g)]
    .map((match) => match[0])
    .sort()
    .join(',');
}

/**
 * @param {string} key
 * @returns {boolean}
 */
export function isSmartSearchCopy(key) {
  return (
    key === 'vocabulary.startTrial' ||
    key === 'vocabulary.trialDaysLeft' ||
    key.startsWith('comprehensionFilter.') ||
    key.startsWith('support.smartSearch.demo.')
  );
}

/**
 * @param {Record<string, Record<string, string>>} flat
 * @returns {string[]}
 */
export function copiedSmartSearchCopy(flat) {
  /** @type {string[]} */
  const errors = [];
  const english = flat.en ?? {};
  for (const [key, en] of Object.entries(english)) {
    if (!isSmartSearchCopy(key) || !LATIN_WORD.test(en)) continue;
    for (const locale of LOCALES) {
      if (locale === 'en') continue;
      const value = flat[locale]?.[key];
      if (value === undefined) {
        errors.push(`${locale}.json is missing ${key}`);
        continue;
      }
      if (value === en) {
        const why = key.startsWith('support.smartSearch.demo.')
          ? 'Translate the supporters demo gloss. 4e31d1f4 copied this English sentence into ja.json; es, id, pt-BR, zh-CN, and zh-Hant were already translated.'
          : 'On 96a57536 ja, id, pt-BR, zh-CN, and zh-Hant copied the filter and trial copy, and every locale left "Off" in English.';
        errors.push(`${locale}.json ${key} is still the English sentence (${JSON.stringify(en)}). ${why}`);
        continue;
      }
      if (
        /Hear the word you're learning|Unlock with Seed|Sentences at your level|Continue with regular search/.test(
          value,
        )
      ) {
        errors.push(`${locale}.json ${key} still contains an English filter sentence.`);
        continue;
      }
      if (placeholders(value) !== placeholders(en)) {
        errors.push(
          `${locale}.json ${key} placeholders are ${placeholders(value) || '(none)'}; English has ${placeholders(en) || '(none)'}.`,
        );
      }
    }
  }
  return errors;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findCopiedSmartSearchCopy(root) {
  /** @type {Record<string, Record<string, string>>} */
  const flat = {};
  for (const locale of LOCALES) {
    /** @type {Record<string, string>} */
    const out = {};
    flatten(JSON.parse(readFileSync(join(root, `frontend/i18n/locales/${locale}.json`), 'utf8')), '', out);
    flat[locale] = out;
  }
  return copiedSmartSearchCopy(flat);
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findCopiedSmartSearchCopy(root);
  if (errors.length > 0) {
    console.error(`Smart Search locale check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Smart Search locale check passed: filter copy is translated, placeholders match');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
