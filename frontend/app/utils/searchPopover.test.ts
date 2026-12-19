import { describe, expect, it } from 'vitest';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import {
  addSearchToken,
  buildFilterOptions,
  buildSearchTerm,
  cleanOperatorValue,
  extractOperatorTokens,
  filterGrammarCatalog,
  formatLengthValue,
  insertOperator,
  isExactWrapped,
  lengthLabel,
  operatorForName,
  parseLengthValue,
  parseOperatorName,
  parseSearchState,
  readTrailingOperator,
  searchStateToText,
  typedParts,
  searchTextToState,
  tokenAsText,
  resolveGrammarValue,
  suggestOperators,
  suggestGrammarPoints,
  tokensFromValue,
  unwrapExact,
} from './searchPopover';

const point = (slug: string, overrides: Partial<SearchableGrammarPoint> = {}): SearchableGrammarPoint => ({
  slug,
  searchSlug: slug,
  name: slug,
  pattern: slug,
  meaning: '',
  level: 'N5',
  sentences: 1,
  ...overrides,
});

const SAMPLE_POINTS: SearchableGrammarPoint[] = [
  point('te-mo-ii', { name: 'てもいい', pattern: '〜てもいい', meaning: 'may, it is fine to' }),
  point('nakereba-naranai', {
    name: 'なければならない',
    pattern: '〜なければならない・〜なくてはいけない',
    meaning: 'must, have to',
  }),
  point('kara-because', { name: 'から-理由', pattern: 'から', meaning: 'because, since' }),
  point('ba-form', { name: 'ば', pattern: '〜ば', meaning: 'if, provided that', level: 'N4' }),
  point('te-iru-progressive', { searchSlug: 'te-iru', name: 'ている①', pattern: '〜ている ①' }),
  point('te-iru-state', { searchSlug: 'te-iru', name: 'ている②', pattern: '〜ている ②' }),
];

describe('exact helpers', () => {
  it('detects straight and curly wrapped phrases', () => {
    expect(isExactWrapped('"食べる"')).toBe(true);
    expect(isExactWrapped('“食べる”')).toBe(true);
    expect(isExactWrapped('食べる')).toBe(false);
    expect(isExactWrapped('"食べる" "飲む"')).toBe(false);
    expect(unwrapExact('"食べる"')).toBe('食べる');
  });
});

describe('operator names', () => {
  it('accepts the English key and its Spanish and Japanese aliases, any case', () => {
    expect(operatorForName('exact')).toBe('exact');
    expect(operatorForName('EXACTA')).toBe('exact');
    expect(operatorForName('文法')).toBe('grammar');
    expect(operatorForName('gramática')).toBe('grammar');
    expect(operatorForName('https')).toBeNull();
  });
});

describe('readTrailingOperator', () => {
  it('reads the key:value being typed at the end of the box', () => {
    expect(readTrailingOperator('grammar:n5')).toMatchObject({
      kind: 'grammar',
      negated: false,
      value: 'n5',
      before: '',
    });
    expect(readTrailingOperator('食べる exclude:')).toMatchObject({
      kind: 'exclude',
      negated: false,
      value: '',
      before: '食べる',
    });
    expect(readTrailingOperator('exact:"食べ る')).toMatchObject({
      kind: 'exact',
      negated: false,
      value: '"食べ る',
      before: '',
    });
  });

  it('takes the full-width colon a Japanese IME types', () => {
    expect(readTrailingOperator('文法：ても')).toMatchObject({
      kind: 'grammar',
      negated: false,
      value: 'ても',
      before: '',
    });
  });

  it('ignores words that are not one of the keys, and a word key the reader has moved past', () => {
    expect(readTrailingOperator('https://example.com')).toBeNull();
    expect(readTrailingOperator('食べる')).toBeNull();
    expect(readTrailingOperator('grammar:te-iru 食べる')).toBeNull();
    expect(readTrailingOperator('grammar:te-iru ')).toBeNull();
  });

  it("reads a phrase key's value to the end of the box, spaces included", () => {
    expect(readTrailingOperator('猫 exact:食べて いる')).toMatchObject({
      kind: 'exact',
      negated: false,
      value: '食べて いる',
      before: '猫',
    });
    expect(readTrailingOperator('exclude:車 犬')?.value).toBe('車 犬');
    // Where the value starts: the bar types the value into its input and keeps the text before it as a chip.
    expect(readTrailingOperator('食べる grammar:て')?.valueStart).toBe(12);
    expect(readTrailingOperator('食べる -grammar:')?.valueStart).toBe(13);
    // A closed quote, then a space: the phrase is finished.
    expect(readTrailingOperator('exact:"食べ る" ')).toBeNull();
  });
});

describe('suggestOperators', () => {
  it('lists the keys a half-typed word could become', () => {
    expect(suggestOperators('gr')).toEqual(['grammar']);
    expect(suggestOperators('ex')).toEqual(['exact', 'exclude']);
    expect(suggestOperators('食べる con')).toEqual(['contains']);
    expect(suggestOperators('exc')).toEqual(['exclude']);
    // A Spanish alias suggests the English key it stands for.
    expect(suggestOperators('gram')).toEqual(['grammar']);
    expect(suggestOperators('excl')).toEqual(['exclude']);
  });

  it('is null for Japanese, for an exclusion being typed and for words no key starts with', () => {
    expect(suggestOperators('食べる')).toBeNull();
    expect(suggestOperators('文')).toBeNull();
    expect(suggestOperators('-ex')).toBeNull();
    expect(suggestOperators('taberu')).toBeNull();
    expect(suggestOperators('')).toBeNull();
  });
});

describe('insertOperator', () => {
  it('writes the key out in an empty box', () => {
    expect(insertOperator('', 'grammar')).toBe('grammar:');
    expect(insertOperator('', 'exact')).toBe('exact:');
  });

  it('completes a half-typed key', () => {
    expect(insertOperator('gr', 'grammar')).toBe('grammar:');
    expect(insertOperator('食べる ex', 'exclude')).toBe('食べる exclude:');
  });

  it('takes everything typed as the value of exact and contains, phrase and all, unquoting it for contains', () => {
    expect(insertOperator('食べる', 'exact')).toBe('exact:食べる');
    expect(insertOperator('食べて いる', 'exact')).toBe('exact:食べて いる');
    expect(insertOperator('"糊"', 'contains')).toBe('contains:糊');
  });

  it('starts a new key for exclude and grammar, and after another key', () => {
    expect(insertOperator('走る', 'exclude')).toBe('走る exclude:');
    expect(insertOperator('食べる', 'grammar')).toBe('食べる grammar:');
    expect(insertOperator('grammar:x', 'exact')).toBe('grammar:x exact:');
  });
});

describe('cleanOperatorValue', () => {
  it('holds the value without quotes, and an exclusion without its minus', () => {
    expect(cleanOperatorValue('exact', '"食べ る"')).toBe('食べ る');
    expect(cleanOperatorValue('exclude', '--車')).toBe('車');
    expect(cleanOperatorValue('contains', ' 糊 ')).toBe('糊');
  });
});

describe('extractOperatorTokens', () => {
  it('lifts every token out of the text, wherever it sits, aliases and full-width colons included', () => {
    expect(extractOperatorTokens('grammar:te-iru 食べる 除外：車 文法:から')).toEqual({
      plain: '食べる',
      tokens: [
        { kind: 'grammar', value: 'te-iru' },
        { kind: 'exclude', value: '車' },
        { kind: 'grammar', value: 'から' },
      ],
    });
  });

  it("reads a phrase key's value up to the next key: a phrase stays one chip, each excluded word is its own", () => {
    expect(extractOperatorTokens('exact:食べて いる grammar:te-iru')).toEqual({
      plain: '',
      tokens: [
        { kind: 'exact', value: '食べて いる' },
        { kind: 'grammar', value: 'te-iru' },
      ],
    });
    expect(extractOperatorTokens('走る exclude:車 犬').tokens).toEqual([
      { kind: 'exclude', value: '車' },
      { kind: 'exclude', value: '犬' },
    ]);
    expect(extractOperatorTokens('exclude:"黒い 犬"').tokens).toEqual([{ kind: 'exclude', value: '黒い 犬' }]);
    // A word key takes one word; what follows is free text.
    expect(extractOperatorTokens('grammar:te-iru 食べる').plain).toBe('食べる');
  });

  it('makes one chip per excluded word, and none from an empty value', () => {
    expect(tokensFromValue('exclude', ' 車  犬 ')).toEqual([
      { kind: 'exclude', value: '車' },
      { kind: 'exclude', value: '犬' },
    ]);
    expect(tokensFromValue('exact', '食べて いる')).toEqual([{ kind: 'exact', value: '食べて いる' }]);
    expect(tokensFromValue('contains', '  ')).toEqual([]);
  });

  it('keeps a quoted value with spaces, drops keys with no value, and leaves unknown keys alone', () => {
    expect(extractOperatorTokens('exact:"食べ る"').tokens).toEqual([{ kind: 'exact', value: '食べ る' }]);
    expect(extractOperatorTokens('食べる exact: grammar:')).toEqual({ plain: '食べる', tokens: [] });
    expect(extractOperatorTokens('https://example.com').plain).toBe('https://example.com');
  });
});

describe('parseSearchState', () => {
  it('reads phrases, exclusions, Contains and grammar out of a URL into chips', () => {
    expect(parseSearchState('食べる "て いる" -車', null, ['te-iru'])).toEqual({
      plain: '食べる',
      tokens: [
        { kind: 'exact', value: 'て いる' },
        { kind: 'exclude', value: '車' },
        { kind: 'grammar', value: 'te-iru' },
      ],
    });
    expect(parseSearchState('糊', 'CONTAINS', [])).toEqual({ plain: '', tokens: [{ kind: 'contains', value: '糊' }] });
    expect(parseSearchState('“食べる”', null, []).tokens).toEqual([{ kind: 'exact', value: '食べる' }]);
  });

  it('leaves a query with explicit boolean syntax as the text it is', () => {
    expect(parseSearchState('(食べる OR 飲む) -車', null, [])).toEqual({ plain: '(食べる OR 飲む) -車', tokens: [] });
  });

  it('does not take a minus inside a word for an exclusion', () => {
    expect(parseSearchState('A-B', null, [])).toEqual({ plain: 'A-B', tokens: [] });
  });
});

describe('buildSearchTerm', () => {
  it('writes the chips back into the query the URL carries', () => {
    expect(
      buildSearchTerm('食べる', [
        { kind: 'exact', value: 'て いる' },
        { kind: 'exclude', value: '車' },
        { kind: 'grammar', value: 'te-iru' },
      ]),
    ).toEqual({
      term: '食べる "て いる" -車',
      contains: false,
      grammar: ['te-iru'],
      grammarExclude: [],
      grammarWords: {},
      length: null,
    });
    expect(buildSearchTerm('', [{ kind: 'contains', value: '糊' }])).toEqual({
      term: '糊',
      contains: true,
      grammar: [],
      grammarExclude: [],
      grammarWords: {},
      length: null,
    });
  });

  it('round-trips through parseSearchState', () => {
    const parsed = parseSearchState('食べる "て いる" -車', null, ['te-iru']);
    expect(buildSearchTerm(parsed.plain, parsed.tokens).term).toBe('食べる "て いる" -車');
  });
});

describe('addSearchToken', () => {
  it('adds a chip once', () => {
    const once = addSearchToken('', [], { kind: 'exclude', value: '車' });
    expect(addSearchToken(once.plain, once.tokens, { kind: 'exclude', value: '車' }).tokens).toHaveLength(1);
  });

  it('keeps one Contains chip, which replaces any Exact ones', () => {
    const tokens = [
      { kind: 'exact' as const, value: '食べる' },
      { kind: 'contains' as const, value: '飲' },
    ];
    expect(addSearchToken('x', tokens, { kind: 'contains', value: '糊' })).toEqual({
      plain: 'x',
      tokens: [{ kind: 'contains', value: '糊' }],
    });
  });

  it('an Exact chip ends Contains, whose words go back to the text', () => {
    expect(addSearchToken('x', [{ kind: 'contains', value: '糊' }], { kind: 'exact', value: '食べる' })).toEqual({
      plain: '糊 x',
      tokens: [{ kind: 'exact', value: '食べる' }],
    });
  });
});

describe('buildFilterOptions', () => {
  it('always offers exclude, and disables exact while contains is applied', () => {
    const empty = buildFilterOptions({ query: '', tokens: [] });
    expect(empty.map((o) => o.kind)).toEqual(['exact', 'contains', 'exclude', 'grammar', 'len']);
    // With nothing typed it reads as "every sentence except these".
    expect(empty.find((o) => o.kind === 'exclude')?.enabled).toBe(true);
    expect(empty.find((o) => o.kind === 'exact')?.enabled).toBe(true);

    const contains = buildFilterOptions({ query: '', tokens: [{ kind: 'contains', value: '糊' }] });
    expect(contains.find((o) => o.kind === 'exact')?.enabled).toBe(false);
    expect(contains.find((o) => o.kind === 'contains')?.active).toBe(true);
  });

  it('narrows to the keys a half-typed word matches', () => {
    expect(buildFilterOptions({ query: 'ex', tokens: [] })).toEqual([
      { kind: 'exact', enabled: true, active: false },
      { kind: 'exclude', enabled: true, active: false },
    ]);
  });

  it('marks the filters that have chips', () => {
    const options = buildFilterOptions({
      query: '',
      tokens: [
        { kind: 'exact', value: '食べる' },
        { kind: 'exclude', value: '車' },
        { kind: 'grammar', value: 'a' },
      ],
    });
    expect(options.map((o) => o.active)).toEqual([true, false, true, true, false]);
    expect(options.find((o) => o.kind === 'exclude')?.enabled).toBe(true);
    const full = buildFilterOptions({
      query: '',
      tokens: ['a', 'b', 'c', 'd', 'e'].map((value) => ({ kind: 'grammar' as const, value })),
    });
    expect(full.find((o) => o.kind === 'grammar')?.enabled).toBe(true);
  });
});

describe('filterGrammarCatalog', () => {
  it('filters by JLPT level (n5/n4) so typing grammar:n5 narrows the menu cleanly', () => {
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'N4').map((p) => p.slug)).toEqual(['ba-form']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'n5')).toHaveLength(5);
    expect(filterGrammarCatalog(SAMPLE_POINTS, '')).toHaveLength(SAMPLE_POINTS.length);
  });

  it('matches Japanese pattern (ignoring 〜), romaji slug, and English meaning', () => {
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'てもいい').map((p) => p.slug)).toEqual(['te-mo-ii']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'temoii').map((p) => p.slug)).toEqual(['te-mo-ii']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'must').map((p) => p.slug)).toEqual(['nakereba-naranai']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'because').map((p) => p.slug)).toEqual(['kara-because']);
    expect(filterGrammarCatalog(SAMPLE_POINTS, 'fine').map((p) => p.slug)).toEqual(['te-mo-ii']);
  });
});

describe('resolveGrammarValue', () => {
  it('names a point by slug, the slug it searches as, name or pattern', () => {
    expect(resolveGrammarValue(SAMPLE_POINTS, 'kara-because')).toBe('kara-because');
    expect(resolveGrammarValue(SAMPLE_POINTS, 'te-iru')).toBe('te-iru');
    expect(resolveGrammarValue(SAMPLE_POINTS, 'から')).toBe('kara-because');
    expect(resolveGrammarValue(SAMPLE_POINTS, '〜てもいい')).toBe('te-mo-ii');
  });

  it('takes a value that narrows to one point, even when two lessons share it', () => {
    expect(resolveGrammarValue(SAMPLE_POINTS, 'must')).toBe('nakereba-naranai');
    expect(resolveGrammarValue(SAMPLE_POINTS, 'ている')).toBe('te-iru');
  });

  it('is null for a value naming several points or none', () => {
    expect(resolveGrammarValue(SAMPLE_POINTS, 'n5')).toBeNull();
    expect(resolveGrammarValue(SAMPLE_POINTS, 'zzz')).toBeNull();
    expect(resolveGrammarValue(SAMPLE_POINTS, '')).toBeNull();
  });
});

describe('ruled-out grammar (-grammar:)', () => {
  it('reads a leading minus as ruling out, for grammar only', () => {
    expect(parseOperatorName('-grammar')).toEqual({ kind: 'grammar', negated: true });
    expect(parseOperatorName('-文法')).toEqual({ kind: 'grammar', negated: true });
    expect(parseOperatorName('-exact')).toBeNull();
    expect(parseOperatorName('grammar')).toEqual({ kind: 'grammar', negated: false });
    expect(readTrailingOperator('食べる -grammar:から')).toMatchObject({
      kind: 'grammar',
      negated: true,
      value: 'から',
      before: '食べる',
    });
  });

  it('lifts, reads back and writes out ruled-out points apart from required ones', () => {
    expect(extractOperatorTokens('-grammar:node grammar:kara').tokens).toEqual([
      { kind: 'grammar', value: 'node', negated: true },
      { kind: 'grammar', value: 'kara' },
    ]);
    const state = parseSearchState('食べる', null, ['kara'], ['node']);
    expect(state.tokens).toEqual([
      { kind: 'grammar', value: 'kara' },
      { kind: 'grammar', value: 'node', negated: true },
    ]);
    expect(buildSearchTerm(state.plain, state.tokens)).toMatchObject({ grammar: ['kara'], grammarExclude: ['node'] });
  });

  it('keeps a point required or ruled out, never both: the newer chip wins', () => {
    const required = addSearchToken('', [], { kind: 'grammar', value: 'kara' });
    expect(addSearchToken('', required.tokens, { kind: 'grammar', value: 'kara', negated: true }).tokens).toEqual([
      { kind: 'grammar', value: 'kara', negated: true },
    ]);
  });
});

describe('a search as the bar types it', () => {
  it('writes chips out as their typed syntax, quoting values with spaces', () => {
    expect(tokenAsText({ kind: 'exact', value: 'て いる' })).toBe('exact:"て いる"');
    expect(tokenAsText({ kind: 'grammar', value: 'node', negated: true })).toBe('-grammar:node');
    expect(
      searchStateToText('食べる', [
        { kind: 'exclude', value: '車' },
        { kind: 'grammar', value: 'te-iru' },
      ]),
    ).toBe('食べる exclude:車 grammar:te-iru');
    expect(searchStateToText('', [{ kind: 'grammar', value: 'te-iru' }])).toBe('grammar:te-iru');
  });

  it('reads it back into the same chips, and older searches spelled with quotes and minuses too', () => {
    const tokens = [
      { kind: 'contains' as const, value: '糊' },
      { kind: 'exact' as const, value: 'て いる' },
      { kind: 'grammar' as const, value: 'node', negated: true },
    ];
    expect(searchTextToState(searchStateToText('猫', tokens))).toEqual({ plain: '猫', tokens });
    expect(searchTextToState('食べる "飲む" -車')).toEqual({
      plain: '食べる',
      tokens: [
        { kind: 'exact', value: '飲む' },
        { kind: 'exclude', value: '車' },
      ],
    });
  });
});

describe('sentence length (len:)', () => {
  it.each([
    ['<15', { max: 14 }],
    ['<=15', { max: 15 }],
    ['>5', { min: 6 }],
    ['>=5', { min: 5 }],
    ['5-20', { min: 5, max: 20 }],
    ['5-', { min: 5 }],
    ['-20', { max: 20 }],
    ['10', { min: 10, max: 10 }],
    ['＜１５', { max: 14 }],
    ['5〜20', { min: 5, max: 20 }],
    ['0-20', { max: 20 }],
  ])('reads %s', (typed, range) => {
    expect(parseLengthValue(typed)).toEqual(range);
  });

  it.each([['20-5'], ['<1'], ['<0'], ['abc'], [''], ['5-20-30'], ['1000'], ['0']])('rejects %s', (typed) => {
    expect(parseLengthValue(typed)).toBeNull();
  });

  it('holds a range as min-max and reads it back for the chip', () => {
    expect(formatLengthValue({ min: 5, max: 20 })).toBe('5-20');
    expect(formatLengthValue({ max: 14 })).toBe('-14');
    expect(lengthLabel('5-20')).toBe('5–20');
    expect(lengthLabel('-14')).toBe('≤ 14');
    expect(lengthLabel('6-')).toBe('≥ 6');
    expect(lengthLabel('10-10')).toBe('10');
  });

  it('is a key with aliases, and an unreadable value stays text instead of vanishing', () => {
    expect(operatorForName('largo')).toBe('len');
    expect(operatorForName('長さ')).toBe('len');
    expect(extractOperatorTokens('食べる len:<15')).toEqual({
      plain: '食べる',
      tokens: [{ kind: 'len', value: '-14' }],
    });
    expect(extractOperatorTokens('食べる len:banana')).toEqual({ plain: '食べる len:banana', tokens: [] });
  });

  it('reads back from the URL, writes out for it, and keeps one length chip', () => {
    const state = parseSearchState('食べる', null, [], [], { min: 5, max: 20 });
    expect(state.tokens).toEqual([{ kind: 'len', value: '5-20' }]);
    expect(buildSearchTerm(state.plain, state.tokens)).toMatchObject({ term: '食べる', length: { min: 5, max: 20 } });
    expect(addSearchToken('', state.tokens, { kind: 'len', value: '-14' }).tokens).toEqual([
      { kind: 'len', value: '-14' },
    ]);
    expect(searchTextToState(searchStateToText('猫', [{ kind: 'len', value: '-14' }]))).toEqual({
      plain: '猫',
      tokens: [{ kind: 'len', value: '-14' }],
    });
  });
});

it('restores an optional grammar word from URLs and search history without making it a free-text query', () => {
  const state = parseSearchState('猫', null, ['nagara'], [], null, { nagara: '食べる' });
  expect(buildSearchTerm(state.plain, state.tokens)).toMatchObject({ term: '猫', grammarWords: { nagara: '食べる' } });
  expect(searchTextToState(searchStateToText(state.plain, state.tokens))).toEqual(state);
});

describe('typedParts', () => {
  it('cuts the box into free text, keys and values that join back to it exactly', () => {
    const raw = '食べる grammar:te-iru exact:食べて いる';
    const parts = typedParts(raw);
    expect(parts.map((part) => part.text).join('')).toBe(raw);
    expect(parts.map((part) => [part.part, part.kind ?? null, part.text])).toEqual([
      ['plain', null, '食べる '],
      ['key', 'grammar', 'grammar:'],
      ['value', 'grammar', 'te-iru'],
      ['plain', null, ' '],
      ['key', 'exact', 'exact:'],
      ['value', 'exact', '食べて いる'],
    ]);
  });

  it('a key with no value yet, a ruled-out key and an unknown word', () => {
    expect(typedParts('-grammar:')).toEqual([{ text: '-grammar:', kind: 'grammar', negated: true, part: 'key' }]);
    expect(typedParts('foo:bar')).toEqual([{ text: 'foo:bar', part: 'plain' }]);
  });
});

describe('grammar suggestions while typing plain text', () => {
  const points = [
    point('nagara', { pattern: '〜ながら', meaning: 'while doing' }),
    point('nakereba-naranai', { pattern: '〜なければならない・〜なくてはいけない' }),
    point('te-iru-progressive', { searchSlug: 'te-iru', pattern: '〜ている ①' }),
    point('te-iru-state', { searchSlug: 'te-iru', pattern: '〜ている ②' }),
  ];
  const find = (text: string) => suggestGrammarPoints(points, text, new Set()).map((row) => row.point.searchSlug);

  it.each(['ながら', 'ナガラ', '〜ながら', 'nagara', 'NAGARA'])('matches %s', (text) => {
    expect(find(text)).toEqual(['nagara']);
  });

  it.each(['nakereba', 'なくてはいけない', 'なければならない'])('recognizes %s', (text) => {
    expect(find(text)).toEqual(['nakereba-naranai']);
  });

  it.each(['ている', '〜ている', 'teiru', 'te iru'])('merges lessons sharing a search filter for %s', (text) => {
    expect(find(text)).toEqual(['te-iru']);
  });

  it.each(['な', 'na', 'while', '食べる', 'Bocchi', '映画を見ながら'])('ignores incidental matches for %s', (text) => {
    expect(find(text)).toEqual([]);
  });

  it('puts exact matches first, excludes applied patterns and caps the list at three', () => {
    const catalog = ['nagara-a', 'nagara-b', 'nagara-c', 'nagara-d', 'nagara'].map((slug) => point(slug));
    const rows = suggestGrammarPoints(catalog, 'nagara', new Set(['nagara-a']));
    expect(rows.map((item) => item.point.slug)).toEqual(['nagara', 'nagara-b', 'nagara-c']);
  });
});
