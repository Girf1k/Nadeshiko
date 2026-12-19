import type { SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Pure state and query helpers for the search bar's typed operators (`InputSegment.vue` + `SearchCommandMenu.vue`).
 *
 * Every filter is a `key:value` token the reader can type, or insert from the menu and see typed out: `exact:食べる`,
 * `contains:糊`, `exclude:車`, `grammar:te-iru`, `len:<15`. On commit (Enter, Tab or a space) a token turns into what the search
 * already understands -- quotes, `?match=contains`, `-word`, `?grammar=` -- so the URL and the backend never see the
 * typed syntax. The older spellings (`"…"`, `-word`) keep working on their own.
 */

export type SearchOperatorKind = 'exact' | 'contains' | 'exclude' | 'grammar' | 'len';

/**
 * The typed keys, in the order the menu lists them. The menu always shows the English key; the aliases are accepted
 * when typed, so a Spanish or Japanese reader's guess works too.
 */
export const SEARCH_OPERATORS: ReadonlyArray<{ kind: SearchOperatorKind; aliases: readonly string[] }> = [
  { kind: 'exact', aliases: ['exacta', 'exacto', '完全一致'] },
  { kind: 'contains', aliases: ['contiene', '含む'] },
  { kind: 'exclude', aliases: ['excluir', '除外'] },
  { kind: 'grammar', aliases: ['gramatica', 'gramática', '文法'] },
  { kind: 'len', aliases: ['length', 'largo', 'longitud', '長さ', '文字数'] },
];

/** One hue per key, shared by the menu's pill and the bar's chip so the two read as the same thing. */
export const OPERATOR_HUES: Record<SearchOperatorKind, string> = {
  exact: '#3fa673',
  contains: '#3e8bd6',
  exclude: '#e5677a',
  grammar: '#a07ae0',
  len: '#d99a2b',
};

const KIND_BY_NAME = new Map<string, SearchOperatorKind>(
  SEARCH_OPERATORS.flatMap(({ kind, aliases }) =>
    [kind, ...aliases].map((name) => [name.toLowerCase(), kind] as const),
  ),
);

/** Latin names only: a partial `文` is far more likely the start of a search than of `文法:`. */
const PARTIAL_NAMES = [...KIND_BY_NAME.entries()].filter(([name]) => /^[a-zá-ú]+$/.test(name));

export function operatorForName(name: string): SearchOperatorKind | null {
  return KIND_BY_NAME.get(name.toLowerCase()) ?? null;
}

/**
 * A typed key, with a leading `-` read as "rule this out". Only `grammar` takes it (`-grammar:から`): a phrase or a
 * word is excluded with `exclude:` already, and Contains has no opposite.
 */
export function parseOperatorName(name: string): { kind: SearchOperatorKind; negated: boolean } | null {
  if (name.startsWith('-')) {
    return operatorForName(name.slice(1)) === 'grammar' ? { kind: 'grammar', negated: true } : null;
  }
  const kind = operatorForName(name);
  return kind ? { kind, negated: false } : null;
}

/** The key as a chip or pill shows it: `-grammar` for a ruled-out point. */
export const operatorLabel = (kind: SearchOperatorKind, negated = false): string => `${negated ? '-' : ''}${kind}`;

export interface SearchFilterOption {
  kind: SearchOperatorKind;
  enabled: boolean;
  active: boolean;
}

/** Explicit boolean syntax where leading-`-` hoisting is disabled by `queryNegation.ts`. */
const BOOLEAN_SYNTAX = /[()!]|\|\||&&|(?:^|\s)(?:AND|OR|NOT)(?:\s|$)/;

/** Detect a single phrase already wrapped in straight or curly double quotes. */
export function isExactWrapped(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  const normalized = trimmed.replace(/[“”]/g, '"');
  if (!normalized.startsWith('"') || !normalized.endsWith('"')) return false;
  return !normalized.slice(1, -1).includes('"');
}

/** Strip outer quotes if wrapped as a single exact phrase. */
export function unwrapExact(raw: string): string {
  const trimmed = raw.trim();
  if (!isExactWrapped(trimmed)) return trimmed;
  return trimmed.slice(1, -1);
}

/** Where a key starts: at the start of the box or after a space, a name, then a colon (or the IME's full-width `：`). */
const KEY_START = /(^|\s)([^\s:："]+)[:：]/gu;

/**
 * Keys whose value is a phrase, which may hold spaces: everything typed after the key, up to the next key or the end
 * of the box, is the value (`exact:食べて いる`, `exclude:車 犬`). A grammar point or a length is one word.
 */
const PHRASE_KINDS: ReadonlySet<SearchOperatorKind> = new Set(['exact', 'contains', 'exclude']);

interface OperatorSegment {
  kind: SearchOperatorKind;
  negated: boolean;
  /** The value as typed, quotes included. */
  value: string;
  /** Where the key's word starts in the box, where its value starts, and where its value ends. */
  start: number;
  valueStart: number;
  end: number;
}

/**
 * The keys in a box and the value each one holds, in order. A phrase key's value runs to the next key (or a closing
 * quote, or the end); a word key's value is the word after its colon. Anything else is the box's free text.
 */
function readOperatorSegments(raw: string): OperatorSegment[] {
  const starts: Array<{ kind: SearchOperatorKind; negated: boolean; start: number; valueStart: number }> = [];
  for (const match of raw.matchAll(KEY_START)) {
    const parsed = parseOperatorName(match[2] ?? '');
    if (!parsed) continue;
    const start = (match.index ?? 0) + (match[1]?.length ?? 0);
    starts.push({ ...parsed, start, valueStart: (match.index ?? 0) + match[0].length });
  }
  return starts.map((key, i) => {
    const limit = starts[i + 1]?.start ?? raw.length;
    const rest = raw.slice(key.valueStart, limit);
    let length: number;
    if (rest.startsWith('"')) {
      const close = rest.indexOf('"', 1);
      length = close === -1 ? rest.length : close + 1;
    } else if (PHRASE_KINDS.has(key.kind)) {
      length = rest.trimEnd().length;
    } else {
      length = /^\S*/u.exec(rest)?.[0].length ?? 0;
    }
    return {
      kind: key.kind,
      negated: key.negated,
      value: rest.slice(0, length),
      start: key.start,
      valueStart: key.valueStart,
      end: key.valueStart + length,
    };
  });
}

/** A run of the box's text as the bar paints it while it is typed: free text, a key (`grammar:`) or its value. */
export interface TypedPart {
  text: string;
  kind?: SearchOperatorKind;
  negated?: boolean;
  part: 'plain' | 'key' | 'value';
}

/**
 * The box's text cut into the runs the bar colours as the reader types, so `grammar:` reads as a key the moment its
 * colon goes in. The runs join back to the text exactly: the paint sits under the real input and must line up with it.
 */
export function typedParts(raw: string): TypedPart[] {
  const parts: TypedPart[] = [];
  let at = 0;
  for (const segment of readOperatorSegments(raw)) {
    if (segment.start > at) parts.push({ text: raw.slice(at, segment.start), part: 'plain' });
    parts.push({
      text: raw.slice(segment.start, segment.valueStart),
      kind: segment.kind,
      negated: segment.negated,
      part: 'key',
    });
    if (segment.end > segment.valueStart) {
      parts.push({
        text: raw.slice(segment.valueStart, segment.end),
        kind: segment.kind,
        negated: segment.negated,
        part: 'value',
      });
    }
    at = segment.end;
  }
  if (at < raw.length) parts.push({ text: raw.slice(at), part: 'plain' });
  return parts;
}

export interface TrailingOperator {
  kind: SearchOperatorKind;
  /** `-grammar:`: the point picked is ruled out rather than required. */
  negated: boolean;
  /** What follows the colon, as typed. */
  value: string;
  /** The box's text before the key, trailing space removed. */
  before: string;
  /** Where the value starts in the box: everything from here on is what the reader is typing after the colon. */
  valueStart: number;
}

/**
 * The key whose value is being typed at the end of the box, if one of ours is: the last key, when nothing but its own
 * value follows it. A phrase key's value runs to the end, spaces included, so `exact:食べて い` is still being typed.
 */
export function readTrailingOperator(raw: string): TrailingOperator | null {
  const last = readOperatorSegments(raw).at(-1);
  if (!last || raw.slice(last.end).trim() !== '' || (!PHRASE_KINDS.has(last.kind) && /\s$/.test(raw))) return null;
  // A closed quoted value followed by a space is finished: the reader has moved on to free text.
  if (/^"[^"]*"$/.test(last.value) && /\s$/.test(raw)) return null;
  return {
    kind: last.kind,
    negated: last.negated,
    value: last.value,
    before: raw.slice(0, last.start).trimEnd(),
    valueStart: last.valueStart,
  };
}

/**
 * Operators whose key starts with the word being typed at the end of the box (`gr` → `grammar`, `ex` → `exact`,
 * `exclude`), or null when that word is not the start of a key.
 */
export function suggestOperators(raw: string): SearchOperatorKind[] | null {
  const match = /(?:^|\s)([^\s:："-]+)$/u.exec(raw);
  const partial = match?.[1]?.toLowerCase();
  if (!partial) return null;
  const kinds = new Set<SearchOperatorKind>();
  for (const [name, kind] of PARTIAL_NAMES) {
    if (name.startsWith(partial)) kinds.add(kind);
  }
  if (kinds.size === 0) return null;
  return SEARCH_OPERATORS.map((op) => op.kind).filter((kind) => kinds.has(kind));
}

const stripQuotes = (value: string): string => value.replace(/^"|"$/g, '').replaceAll('"', '');

/**
 * An applied filter, shown as a `key: value` chip in the bar. The box keeps only the free text; everything a filter
 * means lives here, and the search query is rebuilt from both (`buildSearchTerm`) when the reader searches.
 * A `grammar` value is a slug once it is a chip.
 */
export interface SearchToken {
  kind: SearchOperatorKind;
  value: string;
  /** A `-grammar:` chip: sentences with this point are left out. */
  negated?: boolean;
  /** A dictionary-form word hosting this required grammar construction. */
  word?: string;
}

const sameToken = (a: SearchToken, b: SearchToken): boolean =>
  a.kind === b.kind && a.value === b.value && Boolean(a.negated) === Boolean(b.negated);

/** A typed value as its chip holds it: no quotes, and no leading `-` on an exclusion. */
export function cleanOperatorValue(kind: SearchOperatorKind, value: string): string {
  const clean = stripQuotes(value).trim();
  if (kind === 'len') {
    const range = parseLengthValue(clean);
    return range ? formatLengthValue(range) : '';
  }
  return kind === 'exclude' ? clean.replace(/^-+/, '') : clean;
}

/** A sentence-length range in characters, as `filters.segmentLengthChars` takes it. Either end may be open. */
export interface LengthRange {
  min?: number;
  max?: number;
}

/** No sentence is this long; a bigger bound is a typo, not a filter. */
const MAX_LENGTH = 999;

/** Each way a length can be typed, and the range it means; null for one that cannot hold a sentence. */
const LENGTH_FORMS: ReadonlyArray<[RegExp, (a: number, b: number) => LengthRange | null]> = [
  [/^<=(\d+)$/, (a) => ({ max: a })],
  [/^<(\d+)$/, (a) => (a > 1 ? { max: a - 1 } : null)],
  [/^>=(\d+)$/, (a) => ({ min: a })],
  [/^>(\d+)$/, (a) => ({ min: a + 1 })],
  [/^(\d+)-(\d+)$/, (a, b) => (a <= b ? { min: a, max: b } : null)],
  [/^(\d+)-$/, (a) => ({ min: a })],
  [/^-(\d+)$/, (a) => ({ max: a })],
  [/^(\d+)$/, (a) => ({ min: a, max: a })],
];

/**
 * Read a typed length: `<15` and `<=15` (at most 14 / 15), `>5` and `>=5` (at least 6 / 5), `5-20`, `5-`, `-20`,
 * or a bare `10` (exactly ten). The full-width forms an IME types (`＜１５`, `5〜20`) read the same. Null for anything
 * else, or a range that cannot hold a sentence (`<1`, `20-5`).
 */
export function parseLengthValue(raw: string): LengthRange | null {
  const value = raw
    .trim()
    .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/＜/g, '<')
    .replace(/＞/g, '>')
    .replace(/＝/g, '=')
    .replace(/[〜～~–—－]/g, '-')
    .replace(/\s+/g, '');
  let range: LengthRange | null = null;
  for (const [pattern, read] of LENGTH_FORMS) {
    const match = pattern.exec(value);
    if (match) {
      range = read(Number(match[1]), Number(match[2]));
      break;
    }
  }
  if (!range) return null;
  if ((range.max !== undefined && (range.max < 1 || range.max > MAX_LENGTH)) || (range.min ?? 0) > MAX_LENGTH) {
    return null;
  }
  if (range.min === 0) delete range.min;
  return range.min === undefined && range.max === undefined ? null : range;
}

/**
 * The lengths a reader picks from, by name, when `len:` is chosen: nobody should need to know `<15` to ask for short
 * sentences. Character counts of Japanese lines: ten is a short exchange, forty a full sentence with a clause or two.
 */
export const LENGTH_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '-10', label: 'searchFilters.lenVeryShort' },
  { value: '-20', label: 'searchFilters.lenShort' },
  { value: '21-40', label: 'searchFilters.lenMedium' },
  { value: '41-', label: 'searchFilters.lenLong' },
];

/** The preset a stored length is, if it is one. */
export const lengthPreset = (value: string) => LENGTH_PRESETS.find((preset) => preset.value === value) ?? null;

/** ARIA option id for a length row. */
export const lengthOptionId = (value: string) => `search-len-${value}`;

/** A range as a chip and the URL hold it: `5-20`, `5-`, `-14`. */
export function formatLengthValue(range: LengthRange): string {
  return `${range.min ?? ''}-${range.max ?? ''}`;
}

/** A range as a reader reads it: `≤ 14`, `≥ 6`, `5–20`, `10`. */
export function lengthLabel(value: string): string {
  const range = parseLengthValue(value);
  if (!range) return value;
  if (range.min !== undefined && range.max !== undefined) {
    return range.min === range.max ? String(range.min) : `${range.min}–${range.max}`;
  }
  return range.max !== undefined ? `≤ ${range.max}` : `≥ ${range.min}`;
}

/**
 * The chips a key's typed value makes: none for an empty or unreadable one, one per word for `exclude:` (`車 犬` hides
 * both; a quoted `"黒い 犬"` stays one phrase), one for anything else.
 */
export function tokensFromValue(kind: SearchOperatorKind, value: string, negated = false): SearchToken[] {
  const words = kind === 'exclude' && !/^"[^"]*"$/.test(value.trim()) ? value.trim().split(/\s+/) : [value];
  return words
    .map((word) => cleanOperatorValue(kind, word))
    .filter(Boolean)
    .map((clean) => {
      const at = kind === 'grammar' && !negated ? clean.indexOf('@') : -1;
      return {
        kind,
        value: at > 0 ? clean.slice(0, at) : clean,
        ...(at > 0 ? { word: clean.slice(at + 1) } : {}),
        ...(negated ? { negated: true } : {}),
      };
    });
}

/**
 * Lift every `key:value` out of typed text, wherever it sits: what Enter does, so a pasted or fully typed
 * `食べる grammar:te-iru exclude:車` works the same as one built up from the menu. Unknown `key:` words stay in the
 * text; so does a key with no value yet, or a length that does not read as one, for the bar to offer what fits.
 */
export function extractOperatorTokens(raw: string): { plain: string; tokens: SearchToken[] } {
  const tokens: SearchToken[] = [];
  const kept: string[] = [];
  let at = 0;
  for (const segment of readOperatorSegments(raw)) {
    kept.push(raw.slice(at, segment.start));
    const made = tokensFromValue(segment.kind, segment.value, segment.negated);
    if (made.length > 0) tokens.push(...made);
    else if (segment.kind === 'len') kept.push(raw.slice(segment.start, segment.end));
    at = segment.end;
  }
  kept.push(raw.slice(at));
  return { plain: kept.join(' ').replace(/\s+/g, ' ').trim(), tokens };
}

/**
 * Read a search the URL carries back into chips: `"…"` phrases become `exact`, leading-`-` words `exclude`,
 * `?match=contains` a `contains` chip holding the words, and `?grammar=` one chip per point. A query written with
 * explicit boolean syntax stays text as it is, since its quotes and minuses mean something else there.
 */
export function parseSearchState(
  term: string,
  matchMode: 'CONTAINS' | null,
  grammar: readonly string[],
  grammarExclude: readonly string[] = [],
  length: LengthRange | null = null,
  grammarWords: Readonly<Record<string, string>> = {},
): { plain: string; tokens: SearchToken[] } {
  const tokens: SearchToken[] = [];
  let rest = term;
  if (!BOOLEAN_SYNTAX.test(term)) {
    rest = rest.replace(/(^|\s)[“"]([^"“”]+)[”"](?=\s|$)/gu, (_whole, lead: string, phrase: string) => {
      tokens.push({ kind: 'exact', value: phrase.trim() });
      return lead;
    });
    rest = rest.replace(/(^|\s)-([^\s-]\S*)/gu, (_whole, lead: string, word: string) => {
      tokens.push({ kind: 'exclude', value: word });
      return lead;
    });
  }
  rest = rest.replace(/\s+/g, ' ').trim();
  if (matchMode === 'CONTAINS') {
    tokens.unshift({ kind: 'contains', value: rest });
    rest = '';
  }
  tokens.push(
    ...grammar.map((slug) => ({
      kind: 'grammar' as const,
      value: slug,
      ...(grammarWords[slug] ? { word: grammarWords[slug] } : {}),
    })),
  );
  tokens.push(...grammarExclude.map((slug) => ({ kind: 'grammar' as const, value: slug, negated: true })));
  if (length) tokens.push({ kind: 'len', value: formatLengthValue(length) });
  return { plain: rest, tokens };
}

/** A chip as the text it came from (`exact:"て いる"`, `-grammar:te-iru`): what editing it puts back in the box. */
export function tokenAsText(token: SearchToken): string {
  const raw = token.kind === 'grammar' && token.word ? `${token.value}@${token.word}` : token.value;
  const value = /\s/.test(raw) ? `"${raw}"` : raw;
  return `${operatorLabel(token.kind, token.negated)}:${value}`;
}

/**
 * A whole search as the bar's typed syntax (`食べる exact:"て いる" grammar:te-iru`): how a recent search is stored, on
 * this device and in the account's history, so running it again brings its chips back. It needs no new column, and a
 * reader reading their history sees the search the way they would type it.
 */
export function searchStateToText(plain: string, tokens: readonly SearchToken[]): string {
  return [plain.trim(), ...tokens.map(tokenAsText)].filter(Boolean).join(' ');
}

/**
 * The search a stored text stands for: its `key:value` tokens as chips, and the older spellings a search recorded
 * before chips (`"…"`, `-word`) as their chips too. A grammar value there is already a slug.
 */
export function searchTextToState(text: string): { plain: string; tokens: SearchToken[] } {
  const typed = extractOperatorTokens(text);
  const spelled = parseSearchState(typed.plain, null, []);
  return { plain: spelled.plain, tokens: [...spelled.tokens, ...typed.tokens] };
}

/** The search the chips and the free text stand for, as the URL carries it. */
export function buildSearchTerm(
  plain: string,
  tokens: readonly SearchToken[],
): {
  term: string;
  contains: boolean;
  grammar: string[];
  grammarExclude: string[];
  length: LengthRange | null;
  grammarWords: Record<string, string>;
} {
  const contains = tokens.find((token) => token.kind === 'contains');
  const of = (kind: SearchOperatorKind, negated = false) =>
    tokens.filter((token) => token.kind === kind && Boolean(token.negated) === negated).map((token) => token.value);
  const term = [
    contains?.value,
    plain.trim(),
    ...of('exact').map((phrase) => `"${phrase}"`),
    ...of('exclude').map((word) => `-${word}`),
  ]
    .filter(Boolean)
    .join(' ');
  const length = tokens.find((token) => token.kind === 'len');
  return {
    term,
    contains: Boolean(contains),
    grammar: of('grammar'),
    grammarExclude: of('grammar', true),
    grammarWords: Object.fromEntries(
      tokens
        .filter((token) => token.kind === 'grammar' && !token.negated && token.word)
        .map((token) => [token.value, token.word ?? '']),
    ),
    length: length ? parseLengthValue(length.value) : null,
  };
}

/**
 * Add a chip the way the bar does: Exact and Contains are opposite match modes, so either one replaces the other
 * (Contains' words go back to the text), Contains is one chip, and the rest only add what is not there yet.
 */
export function addSearchToken(
  plain: string,
  tokens: readonly SearchToken[],
  token: SearchToken,
): { plain: string; tokens: SearchToken[] } {
  let nextPlain = plain;
  let next = [...tokens];
  if (token.kind === 'exact') {
    const contains = next.find((item) => item.kind === 'contains');
    if (contains) nextPlain = [contains.value, nextPlain].filter(Boolean).join(' ');
    next = next.filter((item) => item.kind !== 'contains');
  }
  if (token.kind === 'len') {
    return { plain: nextPlain, tokens: [...next.filter((item) => item.kind !== 'len'), token] };
  }
  if (token.kind === 'contains') {
    next = next.filter((item) => item.kind !== 'contains' && item.kind !== 'exact');
    return { plain: nextPlain, tokens: [token, ...next] };
  }
  if (token.kind === 'grammar') {
    // A point is either required or ruled out: the newer chip replaces its opposite (both would answer nothing).
    next = next.filter(
      (item) =>
        !(item.kind === 'grammar' && item.value === token.value && Boolean(item.negated) !== Boolean(token.negated)),
    );
  }
  if (next.some((item) => sameToken(item, token))) return { plain: nextPlain, tokens: next };
  return { plain: nextPlain, tokens: [...next, token] };
}

/**
 * What picking a key from the menu does to the box: types the key out, so the reader sees the syntax they could have
 * typed. A half-typed key (`gr`) is completed. `exact:` and `contains:` take the word just typed as their value
 * (`食べる` → `exact:食べる`); `exclude:` and `grammar:` start a new token after it.
 */
export function insertOperator(raw: string, kind: SearchOperatorKind, completeOperator = true): string {
  let base = raw;
  if (completeOperator && suggestOperators(raw)) base = raw.replace(/[^\s:："-]+$/u, '');
  base = base.trimEnd();

  // Exact and Contains take what is typed as their value -- the whole phrase, spaces and all -- while the box holds
  // no key yet; otherwise, like the rest, they start a new key after it.
  if ((kind === 'exact' || kind === 'contains') && base && readOperatorSegments(base).length === 0) {
    return `${kind}:${kind === 'contains' ? unwrapExact(base) : base}`;
  }
  return base ? `${base} ${kind}:` : `${kind}:`;
}

/** An explicit menu request treats the text as a query even if it resembles a partial operator. */
export function buildFilterOptions(context: {
  query: string;
  tokens: readonly SearchToken[];
  completeOperator?: boolean;
}): SearchFilterOption[] {
  const suggested = context.completeOperator === false ? null : suggestOperators(context.query);
  const base = suggested ? context.query.replace(/[^\s:："-]+$/u, '') : context.query;
  const trimmed = base.trim();
  const count = (kind: SearchOperatorKind) => context.tokens.filter((token) => token.kind === kind).length;
  const isContains = count('contains') > 0;
  const grammarCount = count('grammar');

  const options: SearchFilterOption[] = [
    // Exact and Contains are opposite match modes; Exact waits until Contains is turned off.
    { kind: 'exact', enabled: !isContains, active: count('exact') > 0 || isExactWrapped(trimmed) },
    { kind: 'contains', enabled: true, active: isContains },
    // Always offered: with no word to search, it reads as "every sentence except these".
    { kind: 'exclude', enabled: true, active: count('exclude') > 0 },
    // Always open: at the limit its list still lets the reader swap or remove a point.
    { kind: 'grammar', enabled: true, active: grammarCount > 0 },
    { kind: 'len', enabled: true, active: count('len') > 0 },
  ];
  return suggested ? options.filter((option) => suggested.includes(option.kind)) : options;
}

const stripWave = (text: string): string => text.replace(/[〜～~]/g, '');

// Ordinary typing should not surface incidental matches in lesson descriptions.
// The explicit grammar: picker below still searches meanings and whole JLPT levels.
function grammarKey(value: string): string {
  return stripWave(value.replace(/[①-⑳]/gu, '').replace(/[(（].*?[)）]/gu, ''))
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[-\s]/gu, '')
    .replace(/[ァ-ヶ]/gu, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

export function grammarSuggestionKey(text: string): string {
  if (text.length > 48 || !/^[a-zA-Z\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー〜～~\s-]+$/u.test(text))
    return '';
  const key = grammarKey(text);
  const minLength = /^[〜～~]/u.test(text) ? 1 : /^[a-z]/.test(key) ? 3 : 2;
  return key.length >= minLength ? key : '';
}

export function suggestGrammarPoints(
  points: readonly SearchableGrammarPoint[],
  text: string,
  excluded: ReadonlySet<string>,
) {
  const key = grammarSuggestionKey(text);
  if (!key) return [];
  const explicit = /^[〜～~]/u.test(text);
  const allowPrefix = explicit || key.length >= (/^[a-z]/.test(key) ? 4 : 3);
  const matches = new Map<string, { point: SearchableGrammarPoint; exact: boolean }>();
  for (const point of points) {
    if (excluded.has(point.searchSlug)) continue;
    const aliases = [point.slug, point.searchSlug, point.name, ...point.pattern.split(/[・／/]/u)].map(grammarKey);
    const exact = aliases.includes(key);
    if (!exact && !(allowPrefix && aliases.some((alias) => alias.startsWith(key)))) continue;
    const previous = matches.get(point.searchSlug);
    if (!previous || (exact && !previous.exact)) matches.set(point.searchSlug, { point, exact });
  }
  return [...matches.values()]
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.point.sentences - a.point.sentences)
    .slice(0, 3);
}

/**
 * Filter searchable grammar points by level (`n5`, `n4`, …), Japanese pattern (`てもいい`, `なければならない`),
 * lesson name, romaji slug (`te-mo-ii` or `temoii`), or English meaning (`must`, `because`).
 * Typing `n5` narrows the dropdown to N5 points without running a level-wide corpus search.
 */
export function filterGrammarCatalog(
  points: readonly SearchableGrammarPoint[],
  rawFilter: string,
): SearchableGrammarPoint[] {
  const needle = stripWave(rawFilter.trim()).toLowerCase();
  if (!needle) return [...points];
  const compactNeedle = needle.replace(/[-\s]/g, '');

  const scored: Array<{ point: SearchableGrammarPoint; rank: number }> = [];

  for (const point of points) {
    const levelLower = point.level.toLowerCase();
    const patternClean = stripWave(point.pattern).toLowerCase();
    const nameLower = point.name.toLowerCase();
    const slugLower = point.slug.toLowerCase();
    const slugCompact = slugLower.replace(/-/g, '');
    const meaningLower = point.meaning.toLowerCase();

    let rank = -1;
    if (levelLower === needle) {
      rank = 0;
    } else if (
      nameLower.startsWith(needle) ||
      patternClean.startsWith(needle) ||
      slugLower.startsWith(needle) ||
      slugCompact.startsWith(compactNeedle)
    ) {
      rank = 1;
    } else if (meaningLower.startsWith(needle)) {
      rank = 2;
    } else if (
      nameLower.includes(needle) ||
      patternClean.includes(needle) ||
      slugLower.includes(needle) ||
      slugCompact.includes(compactNeedle) ||
      meaningLower.includes(needle) ||
      levelLower.startsWith(needle)
    ) {
      rank = 3;
    }

    if (rank >= 0) scored.push({ point, rank });
  }

  return scored.sort((a, b) => a.rank - b.rank).map((entry) => entry.point);
}

/**
 * The point a typed `grammar:` value names, as the slug to filter by: one whose slug, the slug it searches as, name
 * or pattern is exactly that value, or else the only point the value narrows the catalog to. Null when it names none
 * or several (`grammar:n5`), which the menu then lists to pick from.
 */
export function resolveGrammarValue(points: readonly SearchableGrammarPoint[], rawValue: string): string | null {
  const value = stripWave(rawValue.trim()).toLowerCase();
  if (!value) return null;
  const exact = points.find(
    (point) =>
      point.slug.toLowerCase() === value ||
      point.searchSlug.toLowerCase() === value ||
      point.name.toLowerCase() === value ||
      stripWave(point.pattern).toLowerCase() === value,
  );
  if (exact) return exact.searchSlug;
  const narrowed = filterGrammarCatalog(points, value);
  const slugs = new Set(narrowed.map((point) => point.searchSlug));
  return slugs.size === 1 ? (narrowed[0]?.searchSlug ?? null) : null;
}

/** ARIA option id for filter and grammar rows so `aria-activedescendant` stays unique across sections. */
export const SEARCH_COMMAND_LISTBOX_ID = 'search-command-listbox';
export const filterOptionId = (kind: SearchOperatorKind) => `search-filter-${kind}`;
export const grammarOptionId = (slug: string) => `search-grammar-${slug}`;
