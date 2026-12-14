import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { compileGrammarRules } from '@app/services/grammar/matcher';

const matcher = compileGrammarRules(loadGrammarPoints());

function token(s: string, pt = 'noun', d = s, ...labels: string[]): SlimToken {
  return {
    s,
    d,
    pt,
    b: 0,
    e: s.length,
    p: '',
    r: '',
    kind: labels.length ? 'inflected' : pt === 'exp' ? 'expression' : 'word',
    ...(labels.length && { inflection: { base: d, labels } }),
  };
}

const verb = (s: string, d = s, ...labels: string[]) => token(s, 'verb', d, ...labels);
const exp = (s: string) => token(s, 'exp');
const prt = (s: string) => token(s, 'prt');
const da = token('だ', 'aux');
const koto = token('こと');
const mono = token('もの');
const place = token('ところ');
const past = verb('帰った', '帰る', 'past');
const negative = verb('買えない', '買う', 'negative');
const say = verb('言って', '言う', 'te-form');
const permission = [prt('も'), token('いい', 'adj')];
const conditional = token('なら', 'aux', 'だ');

// Each row contrasts the intended construction with a similar surface from the precision audit.
const cases: [string, SlimToken[], SlimToken[]][] = [
  ['temo', [token('雨'), exp('でも')], [token('最低'), exp('でも'), token('週')]],
  ['temo', [token('一人'), exp('でも')], [token('いくら'), exp('でも')]],
  ['temo', [verb('行く'), exp('にしても')], [token('普通'), exp('にしても'), verb('かまわない', 'かまう')]],
  ['ba', [verb('あれば', 'ある', 'provisional (〜ば)')], [verb('うりゃ', 'うる', 'conditional contraction (〜ゃ)')]],
  [
    'ba',
    [verb('解明しなければ', '解明する', 'provisional (〜ば)')],
    [verb('しなきゃ', 'する', 'conditional contraction (〜ゃ)')],
  ],
  ['temo', [say, prt('も'), verb('分からない')], [say, prt('も'), exp('いいぞ')]],
  [
    'ba',
    [verb('行けば', '行く', 'provisional (〜ば)'), verb('分かる')],
    [verb('行けば', '行く', 'provisional (〜ば)'), exp('いいって')],
  ],
  ['koto-da', [token('仕事'), prt('を'), verb('探す'), koto, da], [token('仕事'), prt('は'), verb('探す'), koto, da]],
  ['koto-da', [token('勉強しとく', 'noun', '勉強する', 'suru'), koto, da], [verb('困ったら'), koto, da]],
  ['koto-da', [verb('決める'), koto, da, prt('な')], [prt('が'), verb('決める'), koto, da]],
  ['temo', [exp('いつまで経っても'), verb('来ない')], [token('教室'), exp('でも'), verb('遊ぶ')]],
  ['temo', [exp('なかった'), exp('としても')], [token('お茶'), exp('でも'), verb('飲む')]],
  ['temo', [exp('といっても'), verb('困る')], [exp('と言っても'), token('いい', 'adj')]],
  ['temo', [say, prt('もー')], [say, prt('も'), token('問題'), token('なし')]],
  ['temo', [prt('が'), token('死んでも', 'adv')], [prt('が'), token('死んでも', 'adv'), token('いい', 'adj')]],
  ['temo', [say, exp('でも')], [exp('と言っても'), token('過言')]],
  ['koto-da', [exp('とは'), negative, koto, da], [token('自由'), exp('とは'), verb('選ぶ'), koto, da]],
  ['koto-da', [prt('か'), verb('決める'), koto, da], [verb('決める'), koto, da]],
  [
    'koto-da',
    [token('甘く見ない', 'exp', '甘く見る', 'negative'), koto, da],
    [verb('いけない', '行ける', 'negative'), koto, da],
  ],
  // A definition requires a topic, not merely the presence of the noun.
  ['koto-da', [token('夢'), prt('を'), verb('持つ'), koto, da], [token('夢'), prt('は'), verb('勝つ'), koto, da]],
  [
    'koto-da',
    [exp('大事にする'), koto, da],
    [token('目的'), prt('は'), token('問題'), prt('を'), verb('解く'), koto, da],
  ],
  [
    'koto-da',
    [token('契約'), prt('は'), { ...token('。'), kind: 'symbol' }, verb('休む'), koto, da],
    [token('契約'), prt('は'), verb('送る'), koto, da],
  ],
  ['temo', [past, exp('として'), prt('も')], [token('教師'), exp('として'), prt('も')]],
  ['temo', [da, exp('としても')], [verb('行こう', '行く', 'volitional'), exp('として'), prt('も')]],
  ['temo', [exp('なくても'), verb('進む')], [exp('なくても'), token('いい', 'adj')]],
  ['temo', [verb('信じてて', '信じる'), prt('も')], [exp('とは'), say, prt('も')]],
  ['temo', [token('雨'), exp('でも'), verb('行く')], [token('飯'), exp('でも'), verb('食う'), prt('か')]],
  [
    'temo',
    [token('多くて', 'adj', '多い', 'te-form'), prt('も'), verb('困る')],
    [token('多くて', 'adj', '多い', 'te-form'), prt('も'), token('2人')],
  ],
  ['ba', [exp('とすれば')], [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)')]],
  [
    'ba',
    [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)'), verb('困る')],
    [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)'), verb('なんねー', 'なる')],
  ],
  ['ba', [prt('と'), verb('思えば', '思う', 'provisional (〜ば)')], [verb('思えば', '思う', 'provisional (〜ば)')]],
  [
    'ba',
    [token('どこ', 'pron'), prt('を'), verb('探せば', '探す', 'provisional (〜ば)'), { ...token('?'), kind: 'symbol' }],
    [verb('試せば', '試す', 'provisional (〜ば)'), { ...token('?'), kind: 'symbol' }],
  ],
  ['ba', [verb('やって行けば', 'やる')], [verb('やめてってば', 'やめる')]],
  [
    'ba',
    [prt('さえ'), verb('いなければ', 'いる', 'provisional (〜ば)')],
    [verb('行かなきゃ', '行く', 'conditional contraction (〜ゃ)'), token('だ', 'aux')],
  ],
  // Local corpus: する verbs can keep noun POS, and compounds can be single expressions.
  ['koto-kara', [token('以上'), prt('の'), koto, prt('から')], [token('彼'), prt('の'), koto, prt('から')]],
  ['koto-kara', [token('この', 'det'), koto, prt('から')], [token('小さな', 'det'), koto, prt('から')]],
  [
    'koto-kara',
    [token('投函されている', 'noun', '投函', 'progressive', 'passive'), koto, prt('から')],
    [token('相談した', 'noun', '相談', 'past'), koto, prt('から'), verb('始まる')],
  ],
  ['koto-kara', [exp('言い出した'), koto, prt('から')], [verb('知る'), koto, prt('から'), prt('か')]],
  [
    'koto-ni-naru',
    [token('手術する', 'noun', '手術', 'suru'), exp('ことになった')],
    [token('大変な', 'adj'), exp('ことになった')],
  ],
  ['koto-ni-naru', [exp('遊びに来る'), koto, prt('に'), verb('なる')], [exp('取り返しがつかない'), exp('ことになる')]],
  [
    'koto-ni-naru',
    [verb('持って', '持つ', 'te-form'), token('いいこと', 'adj'), prt('に'), verb('なった', 'なる')],
    [token('いいこと', 'adj'), prt('に'), verb('なった', 'なる')],
  ],
  [
    'koto-ni-naru',
    [verb('売って', '売る', 'te-form'), prt('も'), token('いいこと', 'adj'), prt('に'), verb('なる')],
    [token('何'), prt('も'), token('いいこと', 'adj'), prt('に'), verb('なる')],
  ],
  ['mono-mon', [negative, token('もん')], [verb('食べる'), token('もん'), prt('が')]],
  [
    'mono-mon',
    [verb('言われた', '言う', 'past', 'passive'), token('もん'), { ...token('!'), kind: 'symbol' }],
    [past, token('もん'), da],
  ],
  [
    'mono-mon',
    [token('感謝してた', 'noun', '感謝', 'past', 'progressive'), token('もん')],
    [token('大した', 'det'), token('もん'), da],
  ],
  ['mono-mon', [exp('んだ'), token('もん'), prt('よ')], [verb('慣れた', '慣れる', 'past'), token('もん'), prt('よ')]],
  ['ta-tokoro-da', [past, place], [past, place, prt('に')]],
  ['ta-tokoro-da', [past, place, prt('よ')], [past, place, prt('から')]],
  [
    'wake-da',
    [verb('違う'), token('わけ'), token('で', 'aux', 'だ')],
    [verb('いう'), token('わけ'), token('で', 'aux', 'だ')],
  ],
  ['wake-da', [exp('というわけ'), token('です', 'aux')], [exp('というわけ'), exp('ではなく')]],
  ['wake-da', [token('わけ'), da], [token('わけ'), token('で', 'aux', 'だ'), prt('は'), token('ない', 'adj')]],
  ['koto-da', [token('理解する', 'noun', '理解', 'suru'), koto, token('です', 'aux')], [verb('分かる'), koto, da]],
  ['koto-da', [verb('聞く'), koto, da], [verb('言いたい', '言う', 'desiderative'), koto, da]],
  [
    'ba',
    [token('協力する', 'noun', '協力', 'suru'), prt('と'), verb('いえば', 'いう', 'provisional (〜ば)')],
    [token('東京'), prt('と'), verb('いえば', 'いう', 'provisional (〜ば)')],
  ],
  [
    'ba',
    [verb('行けば', '行く', 'provisional (〜ば)')],
    [token('そういえば', 'adv', 'そういう', 'provisional (〜ば)')],
  ],
  [
    'ba',
    [verb('行かなければ', '行く', 'provisional (〜ば)'), verb('困る')],
    [verb('行かなければ', '行く', 'provisional (〜ば)'), verb('なりません', 'なる')],
  ],
  ['temo', [token('無事', 'adj'), exp('でも')], [token('今'), exp('でも')]],
  ['temo', [verb('稼い', '稼ぐ'), exp('でも')], [token('映画'), exp('でも'), verb('見よう', '見る', 'volitional')]],
  ['temo', [say, prt('も'), verb('届かない')], [say, prt('も'), token('ない', 'adj')]],
  [
    'temo',
    [verb('捕まり', '捕まる', 'continuative'), exp('でも'), verb('すれば', 'する', 'provisional (〜ば)')],
    [token('散歩'), exp('でも'), verb('する')],
  ],
  ['temo', [token('雨'), prt('でも')], [token('お茶'), prt('でも'), token('どう', 'adv')]],
  ['temo', [past, exp('としても')], [past, token('でも', 'conj')]],
  ['ta-koto-ga-aru', [past, exp('ことがある')], [verb('やり残した'), exp('ことがある')]],
  ['ta-koto-ga-aru', [verb('気付いた'), exp('ことがない')], [verb('気付いた'), exp('ことがある')]],
  [
    'ta-koto-ga-aru',
    [verb('思いついた'), koto, prt('が'), token('ない')],
    [verb('思いついた'), koto, prt('が'), verb('ある')],
  ],
  [
    'nu-classical',
    [verb('知ら', '知る'), token('ぬ', 'aux')],
    [verb('去り', '去る', 'continuative'), token('ぬ', 'aux')],
  ],
  ['ni-shitemo', [verb('行く'), exp('としても')], [verb('行こう', '行く', 'volitional'), exp('としても')]],
  ['ni-shitemo', [token('学生'), exp('にしても')], [token('代表'), exp('としても')]],
  ['koto-da', [verb('言わない', '言う', 'negative'), koto, da], [past, koto, da]],
  ['koto-ga-aru-sometimes', [token('時々', 'adv'), verb('話す'), exp('ことがある')], [verb('話す'), exp('ことがある')]],
  [
    'koto-ga-aru-sometimes',
    [token('たまに', 'adv'), verb('話す'), koto, prt('が'), verb('ある')],
    [verb('謝る'), koto, prt('が'), verb('ある')],
  ],
  ['te-mo-ii', [exp('言ってもいい')], [prt('と'), exp('言ってもいい')]],
  ['ta-tokoro-da', [verb('言った', '言う', 'past'), place, da], [prt('と'), verb('いった', 'いう', 'past'), place, da]],
  [
    'koto-ni-naru',
    [verb('行く'), koto, prt('に'), verb('なる')],
    [token('あんな', 'det'), koto, prt('に'), verb('なる')],
  ],
  ['soreni', [token('それ', 'pron'), prt('に'), verb('疲れた')], [token('それ', 'pron'), prt('に'), verb('関する')]],
  ['koto-da', [verb('寝る'), koto, da], [past, koto, da, prt('し')]],
  ['koto-da', [negative, koto, da], [verb('行く'), koto, da, prt('し')]],
  ['koto-da', [verb('休む'), koto, da], [verb('行く'), koto, token('なら', 'aux', 'だ')]],
  ['koto-kara', [past, koto, prt('から')], [verb('知る'), koto, prt('から'), verb('始めた', '始める')]],
  ['bakari-ni', [past, exp('ばかりに')], [token('理屈'), exp('ばかりに')]],
  ['bakari-ni', [past, prt('ばかり'), prt('に')], [token('殿下'), prt('ばかり'), prt('に')]],
  ['koto-ga-aru-sometimes', [verb('遅れる'), exp('ことがある')], [verb('謝る'), exp('ことがある')]],
  [
    'koto-ga-aru-sometimes',
    [verb('話す'), koto, prt('も'), verb('ある')],
    [verb('話す'), koto, prt('が'), verb('ある')],
  ],
  ['mono-mon', [prt('もん')], [token('こんな', 'det'), token('もん')]],
  ['tokoro-de', [exp('ところで')], [token('こんな', 'det'), exp('ところで')]],
  ['tokoro-ga', [exp('ところが')], [token('そういう', 'det'), exp('ところが')]],
  ['tokoro-ga', [place, prt('が')], [token('どんな', 'det'), place, prt('が')]],
  ['soreni', [exp('それに'), verb('疲れた')], [exp('それに'), verb('比べて', '比べる')]],
  ['te-mo-ii', [say, ...permission], [prt('と'), say, ...permission]],
  ['te-mo-ii', [exp('行ってもいい')], [exp('と言ってもいい')]],
  ['koto-ni-naru', [verb('行く'), exp('ことになった')], [token('えらい', 'adj'), exp('ことになった')]],
  ['koto-wa-nai', [verb('急ぐ'), exp('ことはない')], [negative, exp('ことはない')]],
  ['koto-wa-nai', [verb('急ぐ'), koto, prt('は'), token('ない')], [negative, koto, prt('は'), token('ない')]],
  ['ta-tokoro-da', [past, place, da], [past, place, prt('で')]],
  ['mono-nara', [verb('できる'), mono, conditional], [token('赤い', 'adj'), mono, conditional]],
  ['temo', [say, prt('も'), verb('無駄')], [say, prt('も'), token('よろしい', 'adj')]],
  ['ba', [verb('言えば', '言う', 'provisional (〜ば)')], [prt('と'), verb('言えば', '言う', 'provisional (〜ば)')]],
  ['ni-tsuite', [exp('について'), verb('話す')], [exp('について'), verb('くる')]],
  ['to-shite', [token('先生'), exp('として')], [token('ちゃん'), exp('として')]],
  ['toka', [token('魚'), prt('とか')], [token('なん'), prt('とか')]],
  ['naito', [negative, prt('と')], [negative, prt('と'), verb('見える')]],
  ['mono-da', [verb('学ぶ'), mono, da], [verb('基づく'), mono, da]],
  ['teki', [token('基本的')], [token('多目的')]],
  ['ta-bakari', [past, prt('ばかり')], [past, prt('ばかり'), prt('に')]],
  ['wake-da', [exp('というわけ'), da], [exp('というわけ'), prt('じゃ')]],
  ['ni-yotte', [prt('に'), verb('よって', 'よる')], [prt('に'), verb('よれば', 'よる')]],
  ['node', [verb('行く'), prt('ので')], [verb('行く'), prt('ので'), prt('さえ')]],
  ['ni-totte', [exp('にとって'), token('大事')], [exp('にとって'), verb('もらう')]],
  ['you-ni-naru', [verb('行く'), exp('ようになる')], [prt('の'), exp('ようになる')]],
  [
    'te-iru-tokoro-da',
    [verb('見ている', '見る', 'progressive'), place, da],
    [verb('見ている', '見る', 'progressive'), place, prt('が')],
  ],
  ['mono-no', [past, exp('ものの')], [exp('ものの'), token('ため')]],
  [
    'naide',
    [verb('行かないで', '行く', 'negative (〜ないで)')],
    [verb('行かないで', '行く', 'negative (〜ないで)'), prt('は')],
  ],
  ['sorede', [exp('それで'), verb('帰った')], [exp('それで'), verb('済む')]],
];

function matches(slug: string, tokens: SlimToken[]) {
  let offset = 0;
  return matcher
    .match(tokens.map((t) => ({ ...t, b: offset, e: (offset += t.s.length) })))
    .some((m) => m.slug === slug);
}

describe('grammar precision', () => {
  it.each(cases)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });
});
