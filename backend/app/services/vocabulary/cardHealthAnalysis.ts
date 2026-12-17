import type { DataSource } from 'typeorm';
import { segmentParser } from '@app/services/parser';
import { isCountableToken, tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';

/**
 * Card Health's sentence check, split in two so a vocabulary change never sends a sentence back to the parser.
 *
 * - The analysis of an example (is the target word in the sentence, and which other words does it use) depends only
 *   on the parser and the dictionary. It is computed once per example and cached by the browser under
 *   `cardHealthAnalysisVersion()`.
 * - Which of those words a reader does not know is a set difference against their vocabulary, done wherever the
 *   vocabulary is (`unknownWords` here, the same rule in the browser).
 */

export interface CardHealthExample {
  word: string;
  sentence: string;
}

/** A dictionary word in the sentence, other than the target: `[wordId, form as written]`, once per word. */
export type AnalysisToken = [wordId: number, form: string];

export interface ExampleAnalysis {
  /** The target word is in the sentence, as written or inflected. */
  present: boolean;
  /** Countable words besides the target, in sentence order. */
  tokens: AnalysisToken[];
}

/** Null for an example the parser could not read: never reported as easy. */
export async function analyzeExamples(examples: readonly CardHealthExample[]): Promise<Array<ExampleAnalysis | null>> {
  const parsed = await segmentParser.parse(examples.flatMap(({ sentence, word }) => [sentence, word]));
  const ids = await attributeTokensOnDemand(parsed.flat());
  return examples.map(({ word, sentence }, i) => {
    const tokens = parsed[2 * i] ?? [];
    const target = parsed[2 * i + 1] ?? [];
    if (!tokens.length || !target.length) return null;
    const targetIds = new Set(target.map((t) => ids.get(tokenAttributionCacheKey(t))).filter(Boolean));
    const isTarget = (t: (typeof tokens)[number]) =>
      t.d === word ||
      t.s === word ||
      (target.length === 1 && (t.d === target[0]?.d || targetIds.has(ids.get(tokenAttributionCacheKey(t)))));
    const present =
      sentence.includes(word) ||
      tokens.some(isTarget) ||
      tokens.some((_, start) => target.every((part, j) => !!part.d && part.d === tokens[start + j]?.d));
    const words = new Map<number, string>();
    for (const token of tokens) {
      if (!isCountableToken(token) || isTarget(token)) continue;
      const id = ids.get(tokenAttributionCacheKey(token));
      if (!id || targetIds.has(id) || words.has(id)) continue;
      words.set(id, token.d || token.s);
    }
    return { present, tokens: [...words] };
  });
}

/** The words of an analysis the reader neither knows nor ignores. Mirrored by `unknownWords` in the frontend. */
export function unknownWords(
  analysis: ExampleAnalysis,
  vocabulary: { knownSet: ReadonlySet<number>; ignoredSet: ReadonlySet<number> },
): string[] {
  return analysis.tokens
    .filter(([id]) => !vocabulary.knownSet.has(id) && !vocabulary.ignoredSet.has(id))
    .map(([, form]) => form);
}

const VERSION_TTL_MS = 5 * 60_000;
let cachedVersion: { value: string; at: number } | null = null;

/**
 * What a cached analysis was computed with: the parser revision and the dictionary's import time. A new parser or a
 * weekly dictionary refresh changes word ids and tokens, so the browser drops analyses made under another version.
 */
export async function cardHealthAnalysisVersion(ds: DataSource): Promise<string> {
  if (cachedVersion && Date.now() - cachedVersion.at < VERSION_TTL_MS) return cachedVersion.value;
  const [row]: Array<{ at: Date | null }> = await ds.query('SELECT max(imported_at) AS at FROM dict.source');
  const value = `${segmentParser.version}:${row?.at ? new Date(row.at).getTime() : 0}`;
  cachedVersion = { value, at: Date.now() };
  return value;
}

export function resetCardHealthAnalysisVersionForTests(): void {
  cachedVersion = null;
}

/**
 * Word ids as gaps between sorted ids: `[3, 7, 8]` → `[3, 4, 1]`. Small numbers keep a reader's whole vocabulary
 * (tens of thousands of ids) a few dozen KB on the wire. Decoded by `decodeIdDeltas` in the frontend.
 */
export function encodeIdDeltas(ids: Iterable<number>): number[] {
  let previous = 0;
  return [...new Set(ids)]
    .sort((a, b) => a - b)
    .map((id) => {
      const gap = id - previous;
      previous = id;
      return gap;
    });
}
