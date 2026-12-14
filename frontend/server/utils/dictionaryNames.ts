import { createError } from 'h3';
import type { DictionaryAnswer } from './dictionary/types';

// Slug-only detection is a fallback for candidates without the `name` flag: JMdict can contain JMnedict rows.
// Prefer the flag.
const NAME_DICTIONARY = 'jmnedict';

// Filter names so ordinary words win; the caller decides how to present an all-name result.
export function withoutNameEntries<T extends { name?: boolean; dictionary?: string }>(candidates: readonly T[]): T[] {
  return candidates.filter((candidate) =>
    candidate.name === undefined ? candidate.dictionary !== NAME_DICTIONARY : !candidate.name,
  );
}

interface GlossCandidate {
  entries?: unknown;
}

interface GlossDefinition {
  lang?: unknown;
  text?: unknown;
}

// Use one language for signatures so translations do not count as distinct answers.
const SIGNATURE_LANGUAGE = 'en';

function definitionsOf(candidate: GlossCandidate): GlossDefinition[] {
  const entries = Array.isArray(candidate.entries) ? candidate.entries : [];
  return entries.flatMap((entry) => {
    const senses = Array.isArray((entry as { senses?: unknown })?.senses)
      ? (entry as { senses: unknown[] }).senses
      : [];
    return senses.flatMap((sense) => {
      const definitions = Array.isArray((sense as { definitions?: unknown })?.definitions)
        ? (sense as { definitions: unknown[] }).definitions
        : [];
      return definitions as GlossDefinition[];
    });
  });
}

// Count distinct glosses, not name candidates: repeated definitions should remain readable, while lists of
// different people collapse to the name-only state. Fall back to all definitions when English is absent.
export function distinctNameAnswers(candidates: readonly GlossCandidate[]): number {
  const signatures = new Set<string>();

  for (const candidate of candidates) {
    const definitions = definitionsOf(candidate);
    const preferred = definitions.filter((definition) => definition.lang === SIGNATURE_LANGUAGE);
    const chosen = preferred.length > 0 ? preferred : definitions;

    const texts = chosen
      .map((definition) => (typeof definition.text === 'string' ? definition.text.trim() : ''))
      .filter((text) => text.length > 0);

    // Unreadable candidates are unknown answers, never a single blank definition.
    if (texts.length === 0) return Number.POSITIVE_INFINITY;

    signatures.add([...new Set(texts)].sort().join('\u0000'));
  }

  return signatures.size;
}

/** Ranked candidates as the card wants them; a 404 when the dictionary has no entry. */
export function shapeWordAnswer(answer: DictionaryAnswer, answeredAsReader: boolean) {
  // Prefer ordinary words when present; preserve name candidates when they are the only answer.
  const all = answer.candidates;
  const words = withoutNameEntries(all);
  const candidates = words.length > 0 ? words : all;
  // A pending answer may only lack the entry because the dictionary that has it is not ready: an empty 200 the
  // browser does not keep, rather than a 404 it remembers as "no entry".
  if (!candidates.length && answer.pending) return { candidates: [], nameOnly: false, pending: true };
  if (!candidates.length) throw createError({ statusCode: 404, statusMessage: 'No entry for this word' });

  // Collapse multiple distinct name glosses, not repeated copies of one useful definition.
  const nameOnly = words.length === 0 && distinctNameAnswers(all) > 1;

  // Expose a fingerprint only for actual reader answers; shared answers must not re-key browser caches.
  return {
    candidates,
    nameOnly,
    ...(answeredAsReader && answer.stackFingerprint ? { stackFingerprint: answer.stackFingerprint } : {}),
    // Tells the browser not to keep this answer either (see `fetchWord`).
    ...(answer.pending ? { pending: true } : {}),
  };
}
