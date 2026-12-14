import type { SlimToken } from '@app/models/Segment';

/*
 * Grammar point matcher (task 57): finds grammar points in a sentence from the tokens our parser already stored, with
 * no new parse. A rule is a list of alternative patterns; a pattern is a sequence of token tests, optionally with
 * gaps, plus tests on the token right before or after the match.
 */

type OneOrMany = string | string[];

/** Conditions on one token. Every field given must hold; `anyOf` holds when one of its tests does. */
export interface TokenTest {
  /** Surface equals one of. */
  s?: OneOrMany;
  /** Surface matches this regular expression. */
  sRe?: string;
  /** Surface equals dictionary form (`d`) plus one of these suffixes (`大切な` with `d: 大切` matches `suffix: な`). */
  suffix?: OneOrMany;
  /** Dictionary form (`d`) equals one of. */
  d?: OneOrMany;
  /** Lemma: the inflection's base when there is one (行動している → 行動する), else `d`. */
  lemma?: OneOrMany;
  /** Short POS tag (`pt`: verb, noun, adj, aux, prt, exp…) equals one of. */
  pt?: OneOrMany;
  /** Token kind (word, inflected, function, expression, compound…) equals one of. */
  kind?: OneOrMany;
  /** Reading (`r`, katakana) equals one of. */
  r?: OneOrMany;
  /** Reading matches this regular expression. */
  rRe?: string;
  /** Some inflection label starts with one of these (`desiderative` matches `desiderative (〜たい)`). */
  label?: OneOrMany;
  /** The outermost inflection label starts with one of these. */
  outer?: OneOrMany;
  /** These labels appear consecutively, outermost first (`[volitional, polite]` for 〜ましょう). */
  labelSeq?: string[];
  anyOf?: TokenTest[];
  not?: TokenTest;
}

/** A step of a pattern: a token test (skippable when `optional`), or a gap of up to `gap` tokens that never crosses a
 * sentence end. */
export type Step = (TokenTest & { optional?: boolean }) | { gap: number };

export interface Pattern {
  seq: Step[];
  /** The token right before the match must pass (no token there fails). */
  before?: TokenTest;
  /** The token right before the match must not pass (no token there is fine). */
  notBefore?: TokenTest;
  after?: TokenTest;
  notAfter?: TokenTest;
  /** No other token in the same clause (bounded by sentence ends) outside the match may pass. */
  notInClause?: TokenTest;
  /** Reject an adjacent token pair earlier in this sentence, outside the match. */
  notEarlierPair?: [TokenTest, TokenTest];
  /** Reject an adjacent pair starting immediately after the match. */
  notAfterPair?: [TokenTest, TokenTest];
}

export interface GrammarRule {
  slug: string;
  patterns: Pattern[];
}

export interface GrammarMatch {
  slug: string;
  /** Character offsets in the sentence, as the token offsets (`b`, `e`). */
  b: number;
  e: number;
}

export interface CompiledGrammarMatcher {
  /** Match every compiled rule against `tokens`, in the original rule order. */
  match(tokens: readonly SlimToken[]): GrammarMatch[];
}

/** Bump whenever matcher semantics change so `grammar:tag` re-tags points whose YAML did not change. */
export const MATCHER_VERSION = 3;

const SENTENCE_END = /^[。．！？!?]+$/;

const asList = (value: OneOrMany): string[] => (Array.isArray(value) ? value : [value]);

const regexCache = new Map<string, RegExp>();
function regex(source: string): RegExp {
  let compiled = regexCache.get(source);
  if (!compiled) {
    compiled = new RegExp(source, 'u');
    regexCache.set(source, compiled);
  }
  return compiled;
}

export function lemmaOf(token: SlimToken): string {
  return token.inflection?.base || token.d;
}

/** Fast membership matcher: plain array loop for tiny lists (1–4 items), Set for larger ones. */
interface StringMatcher {
  readonly list: readonly string[];
  readonly set: ReadonlySet<string> | null;
}

function compileStrings(value: OneOrMany | undefined): StringMatcher | undefined {
  if (value === undefined) return undefined;
  const list = asList(value);
  return { list, set: list.length > 4 ? new Set(list) : null };
}

function matchesStrings(value: string | undefined, matcher: StringMatcher): boolean {
  if (value === undefined) return false;
  if (matcher.set) return matcher.set.has(value);
  const list = matcher.list;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === value) return true;
  }
  return false;
}

function startsWithAny(value: string, prefixes: readonly string[]): boolean {
  for (let i = 0; i < prefixes.length; i++) {
    if (value.startsWith(prefixes[i] as string)) return true;
  }
  return false;
}

interface CompiledTest {
  readonly s?: StringMatcher;
  readonly sRe?: RegExp;
  readonly suffix?: readonly string[];
  readonly d?: StringMatcher;
  readonly lemma?: StringMatcher;
  readonly pt?: StringMatcher;
  readonly ptHasExp: boolean;
  readonly kind?: StringMatcher;
  readonly r?: StringMatcher;
  readonly rRe?: RegExp;
  readonly label?: readonly string[];
  readonly outer?: readonly string[];
  readonly labelSeq?: readonly string[];
  readonly anyOf?: readonly CompiledTest[];
  readonly not?: CompiledTest;
}

type CompiledStep =
  | { readonly isGap: true; readonly gap: number }
  | {
      readonly isGap: false;
      readonly optional: boolean;
      readonly test: CompiledTest;
      readonly mergeableLits: readonly string[] | null;
    };

interface CompiledPattern {
  readonly seq: readonly CompiledStep[];
  readonly singleTest: CompiledTest | null;
  readonly before?: CompiledTest;
  readonly notBefore?: CompiledTest;
  readonly after?: CompiledTest;
  readonly notAfter?: CompiledTest;
  readonly notInClause?: CompiledTest;
  readonly notEarlierPair?: CompiledPair;
  readonly notAfterPair?: CompiledPair;
}

interface CompiledRule {
  readonly slug: string;
  readonly patterns: readonly CompiledPattern[];
}

const isGap = (step: Step): step is { gap: number } => 'gap' in step;

/** Maximum concatenated literal strings derived from a slice of steps when matching a parser-merged token. */
const MAX_MERGED_LITERALS = 64;

/**
 * Literal surface/dictionary/lemma candidates for a step that can participate in a parser-merged token.
 * Returns `null` if the step has morphological or negative constraints that string concatenation cannot preserve.
 */
function mergeableLiterals(step: Step): string[] | null {
  if (isGap(step)) return null;
  if (
    step.sRe !== undefined ||
    step.suffix !== undefined ||
    step.r !== undefined ||
    step.rRe !== undefined ||
    step.label !== undefined ||
    step.outer !== undefined ||
    step.labelSeq !== undefined ||
    step.anyOf !== undefined ||
    step.not !== undefined
  ) {
    return null;
  }
  const out = new Set<string>();
  // Respect the most specific literal constraint: when a step constrains surface `s` (e.g. `s: あれ, lemma: ある`),
  // never widen it with dictionary/lemma forms like `ある`.
  if (step.s !== undefined) {
    for (const v of asList(step.s)) if (v) out.add(v);
  } else if (step.d !== undefined) {
    for (const v of asList(step.d)) if (v) out.add(v);
  } else if (step.lemma !== undefined) {
    for (const v of asList(step.lemma)) if (v) out.add(v);
  }
  return out.size > 0 ? [...out] : null;
}

function compileTest(test: TokenTest): CompiledTest {
  const pt = compileStrings(test.pt);
  return {
    s: compileStrings(test.s),
    sRe: test.sRe !== undefined ? regex(test.sRe) : undefined,
    suffix: test.suffix !== undefined ? asList(test.suffix) : undefined,
    d: compileStrings(test.d),
    lemma: compileStrings(test.lemma),
    pt,
    ptHasExp: pt !== undefined && matchesStrings('exp', pt),
    kind: compileStrings(test.kind),
    r: compileStrings(test.r),
    rRe: test.rRe !== undefined ? regex(test.rRe) : undefined,
    label: test.label !== undefined ? asList(test.label) : undefined,
    outer: test.outer !== undefined ? asList(test.outer) : undefined,
    labelSeq: test.labelSeq,
    anyOf: test.anyOf !== undefined ? test.anyOf.map(compileTest) : undefined,
    not: test.not !== undefined ? compileTest(test.not) : undefined,
  };
}

type CompiledPair = readonly [CompiledTest, CompiledTest];

function compilePair(pair?: [TokenTest, TokenTest]): CompiledPair | undefined {
  if (!pair) return undefined;
  if (!Array.isArray(pair) || pair.length !== 2) throw new Error('Expected two adjacent token tests');
  return [compileTest(pair[0]), compileTest(pair[1])];
}

function compilePattern(pattern: Pattern): CompiledPattern {
  const seq: CompiledStep[] = pattern.seq.map((step) =>
    isGap(step)
      ? { isGap: true, gap: step.gap }
      : {
          isGap: false,
          optional: Boolean(step.optional),
          test: compileTest(step),
          mergeableLits: mergeableLiterals(step),
        },
  );
  const first = seq[0];
  const singleTest = seq.length === 1 && first && !first.isGap && !first.optional ? first.test : null;
  return {
    seq,
    singleTest,
    before: pattern.before ? compileTest(pattern.before) : undefined,
    notBefore: pattern.notBefore ? compileTest(pattern.notBefore) : undefined,
    after: pattern.after ? compileTest(pattern.after) : undefined,
    notAfter: pattern.notAfter ? compileTest(pattern.notAfter) : undefined,
    notEarlierPair: compilePair(pattern.notEarlierPair),
    notAfterPair: compilePair(pattern.notAfterPair),
    notInClause: pattern.notInClause ? compileTest(pattern.notInClause) : undefined,
  };
}

function compileRule(rule: GrammarRule): CompiledRule {
  return { slug: rule.slug, patterns: rule.patterns.map(compilePattern) };
}

function hasLabelSequence(labels: readonly string[], seq: readonly string[]): boolean {
  if (seq.length === 0) return true;
  for (let i = 0; i + seq.length <= labels.length; i++) {
    let ok = true;
    for (let j = 0; j < seq.length; j++) {
      const label = labels[i + j];
      if (!label?.startsWith(seq[j] as string)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function testCompiledToken(token: SlimToken, test: CompiledTest): boolean {
  if (test.s !== undefined && !matchesStrings(token.s, test.s)) return false;
  if (test.sRe !== undefined && !test.sRe.test(token.s)) return false;
  if (test.suffix !== undefined) {
    let ok = false;
    for (let i = 0; i < test.suffix.length; i++) {
      if (token.s === `${token.d}${test.suffix[i] as string}`) {
        ok = true;
        break;
      }
    }
    if (!ok) return false;
  }
  if (test.d !== undefined && !matchesStrings(token.d, test.d)) return false;
  if (test.lemma !== undefined && !matchesStrings(lemmaOf(token), test.lemma)) return false;
  if (test.pt !== undefined) {
    // Multi-word expressions from the parser frequently arrive with empty/missing `pt` (even as `kind: 'word'`)
    // or `pt: 'noun'` while rules ask for `pt: 'exp'`. Allow `kind: 'expression'` or missing `pt` to satisfy `pt: 'exp'`.
    const matched =
      (token.pt !== undefined && matchesStrings(token.pt, test.pt)) ||
      (test.ptHasExp && (token.kind === 'expression' || !token.pt));
    if (!matched) return false;
  }
  if (test.kind !== undefined && !matchesStrings(token.kind, test.kind)) return false;
  if (test.r !== undefined && !matchesStrings(token.r, test.r)) return false;
  if (test.rRe !== undefined && !test.rRe.test(token.r ?? '')) return false;

  if (test.label !== undefined || test.outer !== undefined || test.labelSeq !== undefined) {
    const labels = token.inflection?.labels;
    if (test.label !== undefined) {
      if (!labels || labels.length === 0) return false;
      let found = false;
      for (let i = 0; i < labels.length; i++) {
        if (startsWithAny(labels[i] as string, test.label)) {
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    if (test.outer !== undefined) {
      const firstLabel = labels?.[0];
      if (firstLabel === undefined || !startsWithAny(firstLabel, test.outer)) return false;
    }
    if (test.labelSeq !== undefined && !hasLabelSequence(labels ?? [], test.labelSeq)) return false;
  }

  if (test.anyOf !== undefined) {
    let any = false;
    for (let i = 0; i < test.anyOf.length; i++) {
      if (testCompiledToken(token, test.anyOf[i] as CompiledTest)) {
        any = true;
        break;
      }
    }
    if (!any) return false;
  }
  if (test.not !== undefined && testCompiledToken(token, test.not)) return false;
  return true;
}

export function testToken(token: SlimToken, test: TokenTest): boolean {
  return testCompiledToken(token, compileTest(test));
}

/** Tokens the rules see: symbols dropped, except sentence ends, which gaps may not cross. */
export function ruleTokens(tokens: readonly SlimToken[]): SlimToken[] {
  const out: SlimToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as SlimToken;
    if (t.kind !== 'symbol' || SENTENCE_END.test(t.s)) out.push(t);
  }
  return out;
}

/**
 * Check whether a single parser-merged token (`恐れがある`, `だけでなく`, `おかげで`, `ては`, …) matches
 * `k >= 2` consecutive literal steps starting at `seq[stepIdx]`, returning all step counts `k` that matched.
 */
function mergedStepCounts(token: SlimToken, seq: readonly CompiledStep[], stepIdx: number): number[] {
  if (seq.length - stepIdx < 2) return [];
  const firstStep = seq[stepIdx];
  if (!firstStep || firstStep.isGap || !firstStep.mergeableLits) return [];

  const lemma = lemmaOf(token);
  const c0 = token.s.length >= 2 ? token.s : null;
  const c1 = token.d.length >= 2 && token.d !== token.s ? token.d : null;
  const c2 = lemma.length >= 2 && lemma !== token.s && lemma !== token.d ? lemma : null;
  if (!c0 && !c1 && !c2) return [];

  // Fast exit: at least one candidate form of the token must begin with one of step 0's literals.
  const firstLits = firstStep.mergeableLits;
  let prefixes: string[] | null = null;
  for (let i = 0; i < firstLits.length; i++) {
    const lit = firstLits[i] as string;
    if (c0?.startsWith(lit) || c1?.startsWith(lit) || c2?.startsWith(lit)) {
      prefixes ??= [];
      prefixes.push(lit);
    }
  }
  if (!prefixes) return [];

  const matchedCounts: number[] = [];
  for (let k = 1; stepIdx + k < seq.length; k++) {
    const step = seq[stepIdx + k];
    if (!step || step.isGap || !step.mergeableLits) break;
    const stepLits = step.mergeableLits;
    const nextPrefixes: string[] = step.optional ? [...prefixes] : [];
    let matchedHere = false;
    for (let p = 0; p < prefixes.length; p++) {
      const prefix = prefixes[p] as string;
      for (let l = 0; l < stepLits.length; l++) {
        const joined = prefix + (stepLits[l] as string);
        if (c0 === joined || c1 === joined || c2 === joined) {
          // Guard against short 2-char ordinary nouns (e.g. かな) matching two merged particles.
          if (token.kind !== 'word' || joined.length >= 3) {
            matchedHere = true;
          }
        }
        if (
          nextPrefixes.length < MAX_MERGED_LITERALS &&
          ((c0 !== null && c0.length > joined.length && c0.startsWith(joined)) ||
            (c1 !== null && c1.length > joined.length && c1.startsWith(joined)) ||
            (c2 !== null && c2.length > joined.length && c2.startsWith(joined)))
        ) {
          nextPrefixes.push(joined);
        }
      }
    }
    if (matchedHere) matchedCounts.push(k + 1);
    if (nextPrefixes.length === 0) break;
    prefixes = nextPrefixes;
  }
  return matchedCounts;
}

function matchesPair(tokens: readonly SlimToken[], at: number, pair: CompiledPair): boolean {
  const first = tokens[at];
  const second = tokens[at + 1];
  return (
    !!first &&
    !!second &&
    first.kind !== 'symbol' &&
    second.kind !== 'symbol' &&
    testCompiledToken(first, pair[0]) &&
    testCompiledToken(second, pair[1])
  );
}

function hasEarlierPair(tokens: readonly SlimToken[], start: number, pair: CompiledPair): boolean {
  for (let j = start - 1; j >= 0; j--) {
    // ruleTokens removes every symbol except sentence boundaries.
    if (tokens[j]?.kind === 'symbol') break;
    if (j + 1 < start && matchesPair(tokens, j, pair)) return true;
  }
  return false;
}

function hasOtherInClause(
  tokens: readonly SlimToken[],
  matchStart: number,
  matchEnd: number,
  test: CompiledTest,
): boolean {
  for (let j = matchStart - 1; j >= 0; j--) {
    const tok = tokens[j];
    if (!tok) break;
    if (tok.kind === 'symbol' && SENTENCE_END.test(tok.s)) break;
    if (tok.kind !== 'symbol' && testCompiledToken(tok, test)) return true;
  }
  for (let j = matchEnd; j < tokens.length; j++) {
    const tok = tokens[j];
    if (!tok) break;
    if (tok.kind === 'symbol' && SENTENCE_END.test(tok.s)) break;
    if (tok.kind !== 'symbol' && testCompiledToken(tok, test)) return true;
  }
  return false;
}

/** Shortest end index (exclusive) of any way `seq[stepIdx..]` matches starting at `start`, or `-1`. */
function matchSeqShortest(
  tokens: readonly SlimToken[],
  seq: readonly CompiledStep[],
  stepIdx: number,
  start: number,
): number {
  const step = seq[stepIdx];
  if (step === undefined) return start;
  const nextIdx = stepIdx + 1;

  if (step.isGap) {
    let best = -1;
    for (let skip = 0; skip <= step.gap; skip++) {
      const at = start + skip;
      if (at > tokens.length) break;
      if (skip > 0) {
        const prev = tokens[at - 1];
        if (prev && SENTENCE_END.test(prev.s)) break;
      }
      const end = matchSeqShortest(tokens, seq, nextIdx, at);
      if (end !== -1 && (best === -1 || end < best)) best = end;
    }
    return best;
  }

  let best = step.optional ? matchSeqShortest(tokens, seq, nextIdx, start) : -1;
  const token = tokens[start];
  if (!token || token.kind === 'symbol') return best;

  if (testCompiledToken(token, step.test)) {
    const end = matchSeqShortest(tokens, seq, nextIdx, start + 1);
    if (end !== -1 && (best === -1 || end < best)) best = end;
  }

  if (step.mergeableLits && seq.length - stepIdx >= 2) {
    const consumedList = mergedStepCounts(token, seq, stepIdx);
    for (let c = 0; c < consumedList.length; c++) {
      const consumed = consumedList[c] as number;
      const end = matchSeqShortest(tokens, seq, stepIdx + consumed, start + 1);
      if (end !== -1 && (best === -1 || end < best)) best = end;
    }
  }
  return best;
}

function matchCompiledRule(tokens: readonly SlimToken[], rule: CompiledRule, out: GrammarMatch[]): void {
  let coveredUntil = -1;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    if (!first || first.b < coveredUntil) continue;
    for (let p = 0; p < rule.patterns.length; p++) {
      const pattern = rule.patterns[p] as CompiledPattern;
      let end: number;
      if (pattern.singleTest !== null) {
        end = first.kind !== 'symbol' && testCompiledToken(first, pattern.singleTest) ? i + 1 : -1;
      } else {
        end = matchSeqShortest(tokens, pattern.seq, 0, i);
      }
      if (end <= i) continue;
      const last = tokens[end - 1];
      if (!last) continue;
      const prev = tokens[i - 1];
      const next = tokens[end];
      if (pattern.before && !(prev && testCompiledToken(prev, pattern.before))) continue;
      if (pattern.notBefore && prev && testCompiledToken(prev, pattern.notBefore)) continue;
      if (pattern.after && !(next && testCompiledToken(next, pattern.after))) continue;
      if (pattern.notAfter && next && testCompiledToken(next, pattern.notAfter)) continue;
      if (pattern.notEarlierPair && hasEarlierPair(tokens, i, pattern.notEarlierPair)) continue;
      if (pattern.notAfterPair && matchesPair(tokens, end, pattern.notAfterPair)) continue;
      if (pattern.notInClause && hasOtherInClause(tokens, i, end, pattern.notInClause)) continue;
      out.push({ slug: rule.slug, b: first.b, e: last.e });
      coveredUntil = last.e;
      break;
    }
  }
}

function addIndex(map: Map<string, number[]>, key: string, ruleIdx: number): void {
  let list = map.get(key);
  if (!list) {
    list = [ruleIdx];
    map.set(key, list);
  } else if (list[list.length - 1] !== ruleIdx) {
    list.push(ruleIdx);
  }
}

interface RuleIndexTables {
  readonly byLabel3: Map<string, number[]>;
  readonly bySurface: Map<string, number[]>;
  readonly byDict: Map<string, number[]>;
  readonly byLemma: Map<string, number[]>;
  readonly byPrefix2: Map<string, number[]>;
  readonly byMergedSubstr2: Map<string, number[]>;
  readonly bySuffix: Map<string, number[]>;
  readonly alwaysCheck: number[];
}

function indexTestLiterals(tables: RuleIndexTables, test: CompiledTest, ruleIdx: number): boolean {
  if (test.s) {
    for (const v of test.s.list) addIndex(tables.bySurface, v, ruleIdx);
    return true;
  }
  if (test.d) {
    for (const v of test.d.list) addIndex(tables.byDict, v, ruleIdx);
    return true;
  }
  if (test.lemma) {
    for (const v of test.lemma.list) addIndex(tables.byLemma, v, ruleIdx);
    return true;
  }
  return false;
}

function indexTestLabels(tables: RuleIndexTables, test: CompiledTest, ruleIdx: number): boolean {
  const prefixes =
    test.label ?? test.outer ?? (test.labelSeq && test.labelSeq.length > 0 ? [test.labelSeq[0] as string] : undefined);
  if (!prefixes || prefixes.length === 0) return false;
  if (!prefixes.every((p) => p.length >= 3)) return false;
  for (const p of prefixes) addIndex(tables.byLabel3, p.slice(0, 3), ruleIdx);
  return true;
}

/**
 * Sound necessary-condition indexing for one pattern: registers `ruleIdx` in index bucket(s) such that ANY sentence
 * matching `pattern` is guaranteed to hit at least one bucket. Falls back to `alwaysCheck` if no sound anchor exists.
 */
function indexPattern(tables: RuleIndexTables, pattern: CompiledPattern, ruleIdx: number): void {
  const seq = pattern.seq;
  const requiredSteps: Array<{ idx: number; step: Extract<CompiledStep, { isGap: false }> }> = [];
  for (let idx = 0; idx < seq.length; idx++) {
    const step = seq[idx];
    if (step && !step.isGap && !step.optional) requiredSteps.push({ idx, step });
  }

  // Priority 1: inflection label / outer / labelSeq on any required step, before, or after (never absorbed by merges).
  for (const { step } of requiredSteps) {
    if (indexTestLabels(tables, step.test, ruleIdx)) return;
  }
  if (pattern.before && indexTestLabels(tables, pattern.before, ruleIdx)) return;
  if (pattern.after && indexTestLabels(tables, pattern.after, ruleIdx)) return;

  // Priority 2: exact literal on a non-mergeable required step, or on before/after.
  for (const { idx, step } of requiredSteps) {
    const prev = seq[idx - 1];
    const next = seq[idx + 1];
    const prevMergeable = prev !== undefined && !prev.isGap && prev.mergeableLits !== null;
    const nextMergeable = next !== undefined && !next.isGap && next.mergeableLits !== null;
    const canMerge = step.mergeableLits !== null && (prevMergeable || nextMergeable);
    if (!canMerge && indexTestLiterals(tables, step.test, ruleIdx)) return;
  }
  if (pattern.before && indexTestLiterals(tables, pattern.before, ruleIdx)) return;
  if (pattern.after && indexTestLiterals(tables, pattern.after, ruleIdx)) return;

  // Priority 3: required step 0 with all literals of length >= 2 (unmerged OR merged match starts with lit.slice(0,2)).
  const firstReq = requiredSteps[0];
  if (firstReq && firstReq.idx === 0 && firstReq.step.mergeableLits) {
    const lits = firstReq.step.mergeableLits;
    if (lits.every((lit) => lit.length >= 2)) {
      for (const lit of lits) addIndex(tables.byPrefix2, lit.slice(0, 2), ruleIdx);
      return;
    }
  }

  // Priority 4: any required mergeable step at idx > 0 whose literals all have length >= 2.
  for (const { idx, step } of requiredSteps) {
    if (idx > 0 && step.mergeableLits && step.mergeableLits.every((lit) => lit.length >= 2)) {
      indexTestLiterals(tables, step.test, ruleIdx);
      for (const lit of step.mergeableLits) addIndex(tables.byMergedSubstr2, lit.slice(0, 2), ruleIdx);
      return;
    }
  }

  // Priority 5: required step 0 with 1-char literal(s) followed by mergeable step(s) — unmerged hits exact literal,
  // merged hits 2-char prefix of step0 + next reachable mergeable step(s).
  if (firstReq && firstReq.idx === 0 && firstReq.step.mergeableLits) {
    const lits0 = firstReq.step.mergeableLits;
    const mergedPrefixes = new Set<string>();
    let canSoundlyIndex = true;
    for (let k = 1; k < seq.length; k++) {
      const nextStep = seq[k];
      if (!nextStep || nextStep.isGap || !nextStep.mergeableLits) break;
      for (const a of lits0) {
        if (a.length >= 2) {
          mergedPrefixes.add(a.slice(0, 2));
          continue;
        }
        for (const b of nextStep.mergeableLits) {
          const joined = a + b;
          if (joined.length >= 2) mergedPrefixes.add(joined.slice(0, 2));
          else canSoundlyIndex = false;
        }
      }
      if (!nextStep.optional) break;
    }
    if (canSoundlyIndex) {
      indexTestLiterals(tables, firstReq.step.test, ruleIdx);
      for (const p2 of mergedPrefixes) addIndex(tables.byPrefix2, p2, ruleIdx);
      return;
    }
  }

  // Priority 6: required step with `suffix` (e.g. `suffix: な` on adnominal na-adjectives).
  for (const { step } of requiredSteps) {
    if (step.test.suffix && step.test.suffix.length > 0) {
      for (const suf of step.test.suffix) addIndex(tables.bySuffix, suf, ruleIdx);
      return;
    }
  }

  if (tables.alwaysCheck[tables.alwaysCheck.length - 1] !== ruleIdx) {
    tables.alwaysCheck.push(ruleIdx);
  }
}

/**
 * Compile a set of grammar rules once into an indexed matcher for bulk tagging (`tagGrammar` / `tagSegments`).
 * Produces the exact same matches and order as calling `matchRules(tokens, rules)`.
 */
export function compileGrammarRules(rules: readonly GrammarRule[]): CompiledGrammarMatcher {
  const compiled = rules.map(compileRule);
  const tables: RuleIndexTables = {
    byLabel3: new Map(),
    bySurface: new Map(),
    byDict: new Map(),
    byLemma: new Map(),
    byPrefix2: new Map(),
    byMergedSubstr2: new Map(),
    bySuffix: new Map(),
    alwaysCheck: [],
  };

  for (let ruleIdx = 0; ruleIdx < compiled.length; ruleIdx++) {
    const rule = compiled[ruleIdx] as CompiledRule;
    for (let p = 0; p < rule.patterns.length; p++) {
      indexPattern(tables, rule.patterns[p] as CompiledPattern, ruleIdx);
    }
  }

  const ruleCount = compiled.length;
  const seenStamp = new Uint32Array(ruleCount);
  const candidates: number[] = [];
  let stamp = 0;
  const hasSuffixIndex = tables.bySuffix.size > 0;
  const hasMergedSubstr2 = tables.byMergedSubstr2.size > 0;

  const markList = (list: number[] | undefined) => {
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const idx = list[i] as number;
      if (seenStamp[idx] !== stamp) {
        seenStamp[idx] = stamp;
        candidates.push(idx);
      }
    }
  };

  const scanSubstr2 = (str: string) => {
    for (let j = 0; j + 2 <= str.length; j++) {
      markList(tables.byMergedSubstr2.get(str.slice(j, j + 2)));
    }
  };

  return {
    match(allTokens: readonly SlimToken[]): GrammarMatch[] {
      const tokens = ruleTokens(allTokens);
      if (tokens.length === 0 || ruleCount === 0) return [];

      stamp++;
      if (stamp === 0xffffffff) {
        seenStamp.fill(0);
        stamp = 1;
      }
      candidates.length = 0;
      markList(tables.alwaysCheck);

      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i] as SlimToken;
        if (tok.kind === 'symbol') continue;
        const s = tok.s;
        const d = tok.d;
        const lemma = lemmaOf(tok);

        markList(tables.bySurface.get(s));
        markList(tables.byDict.get(d));
        markList(tables.byLemma.get(lemma));

        if (s.length >= 2) {
          markList(tables.byPrefix2.get(s.slice(0, 2)));
          if (hasMergedSubstr2) scanSubstr2(s);
        }
        if (d !== s && d.length >= 2) {
          markList(tables.byPrefix2.get(d.slice(0, 2)));
          if (hasMergedSubstr2) scanSubstr2(d);
        }
        if (lemma !== s && lemma !== d && lemma.length >= 2) {
          markList(tables.byPrefix2.get(lemma.slice(0, 2)));
          if (hasMergedSubstr2) scanSubstr2(lemma);
        }

        if (hasSuffixIndex && s !== d && s.length > d.length && s.startsWith(d)) {
          markList(tables.bySuffix.get(s.slice(d.length)));
        }

        const labels = tok.inflection?.labels;
        if (labels) {
          for (let l = 0; l < labels.length; l++) {
            const lbl = labels[l] as string;
            if (lbl.length >= 3) markList(tables.byLabel3.get(lbl.slice(0, 3)));
          }
        }
      }

      if (candidates.length === 0) return [];
      candidates.sort((a, b) => a - b);

      const matches: GrammarMatch[] = [];
      for (let c = 0; c < candidates.length; c++) {
        matchCompiledRule(tokens, compiled[candidates[c] as number] as CompiledRule, matches);
      }
      return matches;
    },
  };
}

export function matchRule(allTokens: readonly SlimToken[], rule: GrammarRule): GrammarMatch[] {
  const tokens = ruleTokens(allTokens);
  const out: GrammarMatch[] = [];
  matchCompiledRule(tokens, compileRule(rule), out);
  return out;
}

export function matchRules(tokens: readonly SlimToken[], rules: readonly GrammarRule[]): GrammarMatch[] {
  return compileGrammarRules(rules).match(tokens);
}
