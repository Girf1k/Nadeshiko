import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints, loadGrammarUnits, parseGrammarPoint } from '@app/services/grammar/loadPoints';
import { type GrammarRule, compileGrammarRules, matchRule, testToken } from '@app/services/grammar/matcher';

/** Build tokens from `surface/dict/pt/kind/labels` shorthand, offsets computed in order. */
function toks(...specs: Array<[string, string?, string?, string?, string[]?, string?]>): SlimToken[] {
  let at = 0;
  return specs.map(([s, d = s, pt = 'noun', kind = 'word', labels, base]) => {
    const token: SlimToken = { s, d, r: '', b: at, e: at + s.length, p: '', pt, kind };
    if (labels) token.inflection = { labels, base: base ?? d };
    at += s.length;
    return token;
  });
}

const rule = (patterns: GrammarRule['patterns']): GrammarRule => ({ slug: 'x', patterns });

describe('testToken', () => {
  const [tabetai] = toks(['食べたい', '食べる', 'verb', 'inflected', ['desiderative (〜たい)', 'polite']]);

  it('matches labels by prefix, outermost and in sequence', () => {
    expect(testToken(tabetai, { label: 'desiderative' })).toBe(true);
    expect(testToken(tabetai, { outer: 'polite' })).toBe(false);
    expect(testToken(tabetai, { labelSeq: ['desiderative', 'polite'] })).toBe(true);
    expect(testToken(tabetai, { labelSeq: ['polite', 'desiderative'] })).toBe(false);
  });

  it('uses the inflection base as lemma', () => {
    const [koudou] = toks(['行動している', '行動', 'noun', 'inflected', ['progressive'], '行動する']);
    expect(testToken(koudou, { lemma: '行動する' })).toBe(true);
    expect(testToken(koudou, { d: '行動' })).toBe(true);
  });

  it('combines anyOf and not', () => {
    expect(testToken(tabetai, { anyOf: [{ pt: 'adj' }, { pt: 'verb' }], not: { sRe: 'ない$' } })).toBe(true);
    expect(testToken(tabetai, { not: { pt: 'verb' } })).toBe(false);
  });

  it('matches dictionary form plus a surface suffix (大切な with d=大切, never そんな or バナナ)', () => {
    const [taisetsu] = toks(['大切な', '大切', 'adj']);
    const [hen] = toks(['変な', '変', 'noun']);
    const [sonna] = toks(['そんな', 'そんな', 'adj']);
    const [banana] = toks(['バナナ', 'バナナ', 'noun']);
    expect(testToken(taisetsu, { suffix: 'な' })).toBe(true);
    expect(testToken(hen, { suffix: 'な' })).toBe(true);
    expect(testToken(sonna, { suffix: 'な' })).toBe(false);
    expect(testToken(banana, { suffix: 'な' })).toBe(false);
  });
});

describe('adjacent context pairs', () => {
  const contextual = rule([
    {
      seq: [{ s: '対象' }],
      notEarlierPair: [{ s: '夢' }, { s: 'は' }],
      notAfterPair: [{ pt: 'verb' }, { s: 'か' }],
    },
  ]);
  const compiled = compileGrammarRules([contextual]);

  it('only checks earlier adjacent tokens within the sentence, without changing offsets', () => {
    const tokens = toks(['夢'], ['は'], ['対象'], ['。', '。', '', 'symbol'], ['対象'], ['夢'], ['は']);
    const expected = [{ slug: 'x', b: 5, e: 7 }];
    expect(matchRule(tokens, contextual)).toEqual(expected);
    expect(compiled.match(tokens)).toEqual(expected);
    expect(compiled.match(toks(['夢'], ['だけ'], ['は'], ['対象']))).toHaveLength(1);
  });

  it('checks both tokens immediately following a match, without crossing a sentence boundary', () => {
    expect(compiled.match(toks(['対象'], ['行く', '行く', 'verb'], ['か']))).toEqual([]);
    expect(compiled.match(toks(['対象'], ['行く', '行く', 'verb']))).toHaveLength(1);
    expect(compiled.match(toks(['対象'], ['行く', '行く', 'verb'], ['？', '？', '', 'symbol'], ['か']))).toHaveLength(
      1,
    );
  });
});

describe('matchRule', () => {
  const temoii = rule([{ seq: [{ sRe: '[てで]$' }, { s: 'も' }, { d: ['いい', '良い'] }] }]);

  it('finds a sequence and reports its character span', () => {
    const tokens = toks(
      ['これ', 'これ', 'pron'],
      ['食べて', '食べる', 'verb', 'inflected', ['te-form']],
      ['も'],
      ['いい'],
    );
    expect(matchRule(tokens, temoii)).toEqual([{ slug: 'x', b: 2, e: 8 }]);
  });

  it('ignores symbols between tokens', () => {
    const tokens = toks(['食べて', '食べる', 'verb'], ['、', '、', '', 'symbol'], ['も'], ['いい']);
    expect(matchRule(tokens, temoii)).toHaveLength(1);
  });

  it('checks the tokens before and after', () => {
    const kara = rule([{ seq: [{ s: 'から' }], before: { pt: 'verb' }, notAfter: { s: 'こそ' } }]);
    expect(matchRule(toks(['行く', '行く', 'verb'], ['から']), kara)).toHaveLength(1);
    expect(matchRule(toks(['駅'], ['から']), kara)).toHaveLength(0);
    expect(matchRule(toks(['から']), kara)).toHaveLength(0);
    expect(matchRule(toks(['行く', '行く', 'verb'], ['から'], ['こそ']), kara)).toHaveLength(0);
  });

  it('lets a gap skip tokens but not a sentence end', () => {
    const yori = rule([{ seq: [{ s: 'より' }, { gap: 3 }, { s: 'ほう' }] }]);
    expect(matchRule(toks(['犬'], ['より'], ['猫'], ['の'], ['ほう']), yori)).toEqual([{ slug: 'x', b: 1, e: 7 }]);
    expect(matchRule(toks(['より'], ['。', '。', '', 'symbol'], ['猫'], ['ほう']), yori)).toHaveLength(0);
    expect(matchRule(toks(['より'], ['a'], ['b'], ['c'], ['d'], ['ほう']), yori)).toHaveLength(0);
  });

  it('allows optional steps', () => {
    const aru = rule([{ seq: [{ s: 'こと' }, { s: 'が', optional: true }, { d: 'ある' }] }]);
    expect(matchRule(toks(['こと'], ['が'], ['ある']), aru)).toHaveLength(1);
    expect(matchRule(toks(['こと'], ['ある']), aru)).toHaveLength(1);
  });

  it('reports every non-overlapping match', () => {
    const tai = rule([{ seq: [{ label: 'desiderative' }] }]);
    const tokens = toks(
      ['見たい', '見る', 'verb', 'inflected', ['desiderative (〜たい)']],
      ['し'],
      ['食べたい', '食べる', 'verb', 'inflected', ['desiderative (〜たい)']],
    );
    expect(matchRule(tokens, tai)).toHaveLength(2);
  });

  it('matches pt: exp against expression tokens with empty or non-exp pt', () => {
    const koto = rule([{ seq: [{ d: 'ことができる', pt: 'exp' }] }]);
    expect(matchRule(toks(['ことができる', 'ことができる', '', 'expression']), koto)).toHaveLength(1);
    expect(matchRule(toks(['ことができる', 'ことができる', 'noun', 'expression']), koto)).toHaveLength(1);
    expect(matchRule(toks(['ことができる', 'ことができる', 'verb', 'word']), koto)).toHaveLength(0);
  });

  it('matches parser-merged tokens against multi-token literal patterns', () => {
    const osore = rule([{ seq: [{ d: ['恐れ', 'おそれ'] }, { s: ['が', 'は'], pt: 'prt' }, { lemma: 'ある' }] }]);
    expect(matchRule(toks(['恐れがある', '恐れがある', '', 'expression']), osore)).toHaveLength(1);
    expect(
      matchRule(toks(['恐れがあった', '恐れがある', '', 'inflected', ['past'], '恐れがある']), osore),
    ).toHaveLength(1);

    const bakari = rule([
      { seq: [{ d: 'ばかり' }, { s: 'で', pt: 'prt' }, { s: 'は', optional: true }, { s: ['なく', 'ない'] }] },
    ]);
    expect(matchRule(toks(['ばかりでなく', 'ばかりでなく', '', 'expression']), bakari)).toHaveLength(1);
    expect(matchRule(toks(['ばかりではなく', 'ばかりではなく', '', 'expression']), bakari)).toHaveLength(1);

    // Guard: a short 2-char plain noun word must not match two merged particles.
    const kana = rule([
      {
        seq: [
          { s: 'か', pt: 'prt' },
          { s: 'な', pt: 'prt' },
        ],
      },
    ]);
    expect(matchRule(toks(['かな', 'かな', 'noun', 'word']), kana)).toHaveLength(0);
    expect(matchRule(toks(['かな', 'かな', 'prt', 'function']), kana)).toHaveLength(1);
  });

  it('respects notInClause within a clause but resets across sentence boundaries', () => {
    const singleNari = rule([{ seq: [{ s: 'なり', pt: 'prt' }], notInClause: { s: 'なり', pt: 'prt' } }]);
    expect(
      matchRule(toks(['帰る', '帰る', 'verb'], ['なり', 'なり', 'prt'], ['寝た', '寝る', 'verb']), singleNari),
    ).toHaveLength(1);
    expect(
      matchRule(
        toks(['殴る', '殴る', 'verb'], ['なり', 'なり', 'prt'], ['蹴る', '蹴る', 'verb'], ['なり', 'なり', 'prt']),
        singleNari,
      ),
    ).toHaveLength(0);
    expect(
      matchRule(
        toks(
          ['帰る', '帰る', 'verb'],
          ['なり', 'なり', 'prt'],
          ['。', '。', '', 'symbol'],
          ['見る', '見る', 'verb'],
          ['なり', 'なり', 'prt'],
        ),
        singleNari,
      ),
    ).toHaveLength(2);
  });
});

describe('audit precision & recall regressions', () => {
  const bySlug = new Map(loadGrammarPoints().map((p) => [p.slug, p]));
  const point = (slug: string) => {
    const p = bySlug.get(slug);
    if (!p) throw new Error(`missing grammar point ${slug}`);
    return p;
  };

  it('matches te-wa-ikenai when ては arrives as one prt token and excludes なくてはいけない', () => {
    const rule = point('te-wa-ikenai');
    expect(
      matchRule(
        toks(
          ['食べ', '食べる', 'verb'],
          ['ては', 'ては', 'prt', 'function'],
          ['いけない', 'いける', 'verb', 'inflected', ['negative']],
        ),
        rule,
      ),
    ).toHaveLength(1);
    expect(
      matchRule(
        toks(
          ['行かなくて', '行く', 'verb', 'inflected', ['te-form', 'negative']],
          ['は', 'は', 'prt'],
          ['いけない', 'いける', 'verb', 'inflected', ['negative']],
        ),
        rule,
      ),
    ).toHaveLength(0);
  });

  it('separates nari-as-soon-as from nari-or and excludes noun/verb なり', () => {
    const asSoonAs = point('nari-as-soon-as');
    const orRule = point('nari-or');

    const kaeruNari = toks(
      ['帰る', '帰る', 'verb'],
      ['なり', 'なり', 'prt', 'function'],
      ['寝た', '寝る', 'verb', 'inflected', ['past']],
    );
    expect(matchRule(kaeruNari, asSoonAs)).toHaveLength(1);
    expect(matchRule(kaeruNari, orRule)).toHaveLength(0);

    const naguruKereru = toks(
      ['殴る', '殴る', 'verb'],
      ['なり', 'なり', 'prt', 'function'],
      ['蹴る', '蹴る', 'verb'],
      ['なり', 'なり', 'prt', 'function'],
    );
    expect(matchRule(naguruKereru, asSoonAs)).toHaveLength(0);
    expect(matchRule(naguruKereru, orRule)).toHaveLength(1);

    const ayashiiNari = toks(['怪しい', '怪しい', 'adj'], ['なり', 'なり', 'noun']);
    expect(matchRule(ayashiiNari, asSoonAs)).toHaveLength(0);
    expect(matchRule(ayashiiNari, orRule)).toHaveLength(0);
  });

  it('separates sou-da-hearsay from sou-da-looks', () => {
    const hearsay = point('sou-da-hearsay');
    const looks = point('sou-da-looks');

    const futtaSouda = toks(['降った', '降る', 'verb', 'inflected', ['past']], ['そうだ', 'そうだ', '', 'expression']);
    expect(matchRule(futtaSouda, hearsay)).toHaveLength(1);
    expect(matchRule(futtaSouda, looks)).toHaveLength(0);

    const furiSouda = toks(['降り', '降る', 'verb', 'inflected', ['continuative']], ['そうだ', 'そうだ', 'aux']);
    expect(matchRule(furiSouda, looks)).toHaveLength(1);
    expect(matchRule(furiSouda, hearsay)).toHaveLength(0);

    const kawaisou = toks(['かわいそう', 'かわいそう', 'adj'], ['だ', 'だ', 'aux']);
    expect(matchRule(kawaisou, hearsay)).toHaveLength(0);
    expect(matchRule(kawaisou, looks)).toHaveLength(0);
  });

  it('separates potential from passive for ichidan potential / passive labels', () => {
    const potential = point('potential');
    const passive = point('passive');

    const miraretaByHim = toks(
      ['彼', '彼', 'noun'],
      ['に', 'に', 'prt'],
      ['見られた', '見る', 'verb', 'inflected', ['past', 'potential / passive']],
    );
    expect(matchRule(miraretaByHim, passive)).toHaveLength(1);
    expect(matchRule(miraretaByHim, potential)).toHaveLength(0);

    const taberareru = toks(
      ['これ', 'これ', 'pron'],
      ['食べられる', '食べる', 'verb', 'inflected', ['potential / passive']],
    );
    expect(matchRule(taberareru, potential)).toHaveLength(1);
    expect(matchRule(taberareru, passive)).toHaveLength(0);
  });

  it('excludes purpose ように from you-da, noun/なら from mono-da, and literal にあって from ni-atte', () => {
    const youDa = point('you-da');
    expect(matchRule(toks(['避ける', '避ける', 'verb'], ['ように', 'ように', 'aux']), youDa)).toHaveLength(0);
    expect(matchRule(toks(['夢', '夢', 'noun'], ['の', 'の', 'prt'], ['ように', 'ように', 'aux']), youDa)).toHaveLength(
      1,
    );
    expect(matchRule(toks(['雨', '雨', 'noun'], ['の', 'の', 'prt'], ['ようだ', 'ようだ', 'aux']), youDa)).toHaveLength(
      1,
    );

    const monoDa = point('mono-da');
    expect(
      matchRule(toks(['レア', 'レア', 'noun'], ['もん', 'もん', 'noun'], ['だ', 'だ', 'aux']), monoDa),
    ).toHaveLength(0);
    expect(
      matchRule(toks(['できる', 'できる', 'verb'], ['もの', 'もの', 'noun'], ['なら', 'だ', 'aux']), monoDa),
    ).toHaveLength(0);
    expect(
      matchRule(toks(['変わる', '変わる', 'verb'], ['もの', 'もの', 'noun'], ['だ', 'だ', 'aux']), monoDa),
    ).toHaveLength(1);

    const niAtte = point('ni-atte');
    expect(
      matchRule(
        toks(['頭', '頭', 'noun'], ['に', 'に', 'prt'], ['あって', 'ある', 'verb', 'inflected', ['te-form']]),
        niAtte,
      ),
    ).toHaveLength(0);
    expect(
      matchRule(
        toks(
          ['危機', '危機', 'noun'],
          ['に', 'に', 'prt'],
          ['あって', 'ある', 'verb', 'inflected', ['te-form']],
          ['も', 'も', 'prt'],
        ),
        niAtte,
      ),
    ).toHaveLength(1);
    expect(
      matchRule(
        toks(
          ['マフィア', 'マフィア', 'noun'],
          ['の', 'の', 'prt'],
          ['中', '中', 'noun'],
          ['に', 'に', 'prt'],
          ['あって', 'ある', 'verb', 'inflected', ['te-form']],
        ),
        niAtte,
      ),
    ).toHaveLength(1);
    expect(
      matchRule(toks(['近く', '近く', 'noun'], ['にあっては', 'にあっては', 'exp', 'expression']), niAtte),
    ).toHaveLength(0);
    expect(
      matchRule(toks(['空中', '空中', 'noun'], ['にあっては', 'にあっては', 'exp', 'expression']), niAtte),
    ).toHaveLength(0);
    expect(
      matchRule(
        toks(
          ['遠く', '遠く', 'noun'],
          ['に', 'に', 'prt'],
          ['あって', 'ある', 'verb', 'inflected', ['te-form']],
          ['も', 'も', 'prt'],
        ),
        niAtte,
      ),
    ).toHaveLength(0);
  });

  it('keeps ように見える and still excludes purpose ように', () => {
    const youDa = point('you-da');
    expect(
      matchRule(toks(['泣く', '泣く', 'verb'], ['ように', 'ように', 'aux'], ['見える', '見える', 'verb']), youDa),
    ).toHaveLength(1);
    expect(matchRule(toks(['ように見える', 'ように見える', 'exp', 'expression']), youDa)).toHaveLength(1);
    expect(matchRule(toks(['避ける', '避ける', 'verb'], ['ように', 'ように', 'aux']), youDa)).toHaveLength(0);
    expect(
      matchRule(toks(['合格する', '合格する', 'verb'], ['ように', 'ように', 'aux'], ['なる', 'なる', 'verb']), youDa),
    ).toHaveLength(0);
  });

  it('takes noun + として and rejects concessive としても and ぼっとして', () => {
    const toShite = point('to-shite');
    expect(matchRule(toks(['学生', '学生', 'noun'], ['として', 'として', 'exp', 'expression']), toShite)).toHaveLength(
      1,
    );
    expect(
      matchRule(toks(['進学校', '進学校', 'noun'], ['としても', 'としても', 'exp', 'expression']), toShite),
    ).toHaveLength(1);
    expect(
      matchRule(
        toks(['辿り着けた', '辿り着く', 'verb', 'inflected', ['past']], ['としても', 'としても', 'exp', 'expression']),
        toShite,
      ),
    ).toHaveLength(0);
    expect(
      matchRule(
        toks(['そう', 'そう', 'adv'], ['だ', 'だ', 'aux'], ['としても', 'としても', 'exp', 'expression']),
        toShite,
      ),
    ).toHaveLength(0);
    expect(matchRule(toks(['ぼっ', 'ぼっ', 'adv'], ['として', 'として', 'exp', 'expression']), toShite)).toHaveLength(
      0,
    );
  });

  it('rejects どうか、どうか (please) while keeping 〜かどうか', () => {
    const kaDouKa = point('ka-dou-ka');
    expect(
      matchRule(
        toks(['でたらめ', 'でたらめ', 'noun'], ['か', 'か', 'prt'], ['どう', 'どう'], ['か', 'か', 'prt']),
        kaDouKa,
      ),
    ).toHaveLength(1);
    expect(
      matchRule(
        toks(['どう', 'どう'], ['か', 'か', 'prt'], ['、', '、', '', 'symbol'], ['どう', 'どう'], ['か', 'か', 'prt']),
        kaDouKa,
      ),
    ).toHaveLength(0);
    expect(
      matchRule(toks(['どうか', 'どうか', 'adv'], ['、', '、', '', 'symbol'], ['どうか', 'どうか', 'adv']), kaDouKa),
    ).toHaveLength(0);
  });

  it('does not treat causative させて (parser lemma さする) as potential', () => {
    const potential = point('potential');
    expect(matchRule(toks(['書ける', '書く', 'verb', 'inflected', ['potential']]), potential)).toHaveLength(1);
    expect(
      matchRule(toks(['させて', 'さする', 'verb', 'word', ['te-form', 'potential'], 'さする']), potential),
    ).toHaveLength(0);
    expect(
      matchRule(toks(['させている', 'さする', 'verb', 'inflected', ['progressive', 'potential'], 'さする']), potential),
    ).toHaveLength(0);
    expect(
      matchRule(
        toks([
          'させてもらう',
          'さする',
          'verb',
          'inflected',
          ['having someone do (〜てもらう)', 'potential'],
          'さする',
        ]),
        potential,
      ),
    ).toHaveLength(0);
  });

  it('rescues merged expressions (osore-ga-aru, nari-ni, kke, wo-towazu, aimatte, dano)', () => {
    expect(matchRule(toks(['恐れがある', '恐れがある', '', 'expression']), point('osore-ga-aru'))).toHaveLength(1);
    expect(matchRule(toks(['それなりに', 'それなりに', 'adv']), point('nari-ni'))).toHaveLength(1);
    expect(matchRule(toks(['となりに', 'となりに', 'noun']), point('nari-ni'))).toHaveLength(0);
    expect(matchRule(toks(['だったっけ', 'だったっけ', 'aux']), point('kke'))).toHaveLength(1);
    expect(matchRule(toks(['を問わず', 'を問わず', '', 'expression']), point('wo-towazu'))).toHaveLength(1);
    expect(matchRule(toks(['相まって', '相まって', '', 'expression']), point('aimatte'))).toHaveLength(1);
    expect(matchRule(toks(['だの', 'だの', 'conj']), point('dano'))).toHaveLength(1);
  });

  it('compileGrammarRules matches identically to per-rule matchRule across all loaded grammar points', () => {
    const allPoints = loadGrammarPoints();
    const compiled = compileGrammarRules(allPoints);
    const samples: SlimToken[][] = [
      toks(['恐れがある', '恐れがある', '', 'expression']),
      toks(['それなりに', 'それなりに', 'adv']),
      toks(['だったっけ', 'だったっけ', 'aux']),
      toks(['を問わず', 'を問わず', '', 'expression']),
      toks(['相まって', '相まって', '', 'expression']),
      toks(['だの', 'だの', 'conj']),
      toks(['ばかりでなく', 'ばかりでなく', '', 'expression']),
      toks(['大切な', '大切', 'adj'], ['人', '人', 'noun']),
      toks(['変な', '変', 'noun'], ['クセ', 'クセ', 'noun']),
      toks(['変な', '変', 'noun'], ['の', 'の', 'prt'], ['？', '?', '', 'symbol']),
      toks(['食べて', '食べる', 'verb', 'inflected', ['te-form']], ['も', 'も', 'prt'], ['いい', 'いい', 'adj']),
      toks(['食べ過ぎた', '食べる', 'verb', 'inflected', ['past', 'excessive (〜過ぎる)']]),
      toks(['送られた', '送る', 'verb', 'inflected', ['past', 'passive']]),
      toks(
        ['彼', '彼', 'pron'],
        ['に', 'に', 'prt'],
        ['食べられた', '食べる', 'verb', 'inflected', ['past', 'potential / passive']],
      ),
      toks(['待ってくれ', '待つ', 'verb', 'inflected', ['imperative', 'done for me (〜てくれる)']]),
      toks(['行ってきます', '行く', 'verb', 'inflected', ['polite', 'progression toward (〜てくる)']]),
    ];
    for (const tokens of samples) {
      expect(compiled.match(tokens)).toEqual(allPoints.flatMap((p) => matchRule(tokens, p)));
    }
  });
});

describe('grammar points', () => {
  const head = ['slug: a', 'level: N5', 'unit: 1', 'order: 1', 'pattern: a', ''].join('\n');
  const rule = 'rule: { patterns: [{ seq: [{ s: a }] }] }\n';
  const lines = (...parts: string[]) => `${parts.join('\n')}\n`;

  it('loads every point and unit in app/services/grammar/points', () => {
    const points = loadGrammarPoints();
    expect(points.length).toBeGreaterThanOrEqual(1);
    expect(points[0]?.level).toBe('N5');
    expect(loadGrammarUnits().filter((u) => u.level === 'N5').length).toBeGreaterThanOrEqual(7);
  });

  it('reads a full lesson text', () => {
    const point = loadGrammarPoints().find((p) => p.slug === 'te-mo-ii');
    expect(point?.text?.structure.standard.length).toBeGreaterThan(0);
    expect(point?.text?.usage[0]?.examples.length).toBeGreaterThan(0);
  });

  it('accepts a search-only point without text', () => {
    expect(parseGrammarPoint(`${head}lesson: false\n${rule}`, 'a.yml')).toMatchObject({ lesson: false, text: null });
  });

  it('rejects searchAs on a point that is itself a search filter', () => {
    expect(() => parseGrammarPoint(`${head}lesson: false\nsearchAs: b\n${rule}`, 'a.yml')).toThrow(/searchAs/);
  });

  it('rejects a lesson without its text, and a bad find', () => {
    expect(() => parseGrammarPoint(`${head}${rule}`, 'a.yml')).toThrow(/meaning/);
    const text = lines(
      'meaning: m',
      'summary: s',
      'details: { category: c, attachesTo: a, register: r }',
      "structure: { standard: [{ attachesTo: x, form: [{ t: a }], find: '(' }] }",
      'usage: [{ heading: h, paragraphs: [p] }]',
    );
    expect(() => parseGrammarPoint(`${head}${text}${rule}`, 'a.yml')).toThrow(/invalid regular expression/);
  });

  it('rejects a point without patterns', () => {
    expect(() => parseGrammarPoint(`${head}lesson: false\nrule: { patterns: [] }\n`, 'a.yml')).toThrow(
      /patterns is empty/,
    );
  });
});
