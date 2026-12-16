import { describe, expect, it } from 'vitest';
import {
  cleanFieldText,
  guessWordValue,
  looksLikeWord,
  lowMatchPercent,
  pickWordField,
  sampleFieldNames,
  wordFieldScore,
} from './ankiVocabField';

const PREFERRED = ['Expression', 'Word', 'Vocab', 'Front'];
const f = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value }]));

describe('looksLikeWord', () => {
  it('accepts words with furigana or HTML', () => {
    expect(looksLikeWord('食[た]べる')).toBe(true);
    expect(looksLikeWord('<b>思い出す</b>')).toBe(true);
  });

  it('rejects sentences, phrases and non-Japanese text', () => {
    expect(looksLikeWord('それが俺の夢だった。')).toBe(false);
    expect(looksLikeWord('あっ　思い出した')).toBe(false);
    expect(looksLikeWord('クラスプレートを見上げました')).toBe(false);
    expect(looksLikeWord('to eat')).toBe(false);
    expect(looksLikeWord('[sound:a.mp3]')).toBe(false);
  });

  it('cleans sound tags and ruby', () => {
    expect(cleanFieldText('<ruby>家<rt>いえ</rt></ruby>[sound:x.mp3]')).toBe('家');
  });
});

describe('pickWordField', () => {
  const mining = [
    f({ Sentence: '昨日、友達と映画を見ました。', Target: '映画', Meaning: 'movie' }),
    f({ Sentence: 'お腹が空いた。', Target: '空く', Meaning: 'to be empty' }),
  ];

  it('skips a leading sentence field for the field that holds words', () => {
    expect(pickWordField(['Sentence', 'Target', 'Meaning'], mining, PREFERRED)).toBe('Target');
  });

  it('keeps a conventional name whose values are words', () => {
    const samples = [f({ Sentence: '家に帰る。', Word: '帰る', Kanji: '帰' })];
    expect(pickWordField(['Sentence', 'Word', 'Kanji'], samples, PREFERRED)).toBe('Word');
  });

  it('leaves a conventional name that holds sentences for a better field', () => {
    const samples = [f({ Front: '彼は先生です。', Back: '先生' }), f({ Front: '雨が降る。', Back: '降る' })];
    expect(pickWordField(['Front', 'Back'], samples, PREFERRED)).toBe('Back');
  });

  it('falls back to a conventional name, then the first field', () => {
    const phrases = [f({ Sentence: '大きなお世話だ', Word: 'お前は正しい' })];
    expect(pickWordField(['Sentence', 'Word'], phrases, PREFERRED)).toBe('Word');
    expect(pickWordField(['A', 'B'], [f({ A: 'x', B: 'y' })], PREFERRED)).toBe('A');
  });

  it('collects field names across note types', () => {
    expect(sampleFieldNames([f({ Sentence: '', Word: '' }), f({ Expression: '', Word: '' })])).toEqual([
      'Sentence',
      'Word',
      'Expression',
    ]);
  });

  it('scores only filled values', () => {
    expect(wordFieldScore(['', '家', '家に帰る。'])).toBe(0.5);
    expect(wordFieldScore(['', ''])).toBe(0);
  });
});

describe('guessWordValue', () => {
  it('prefers a word-like Japanese value over a longer sentence', () => {
    expect(guessWordValue(f({ Sentence: '家に帰る。', Meaning: 'home', Vocab2: '帰る' }))).toBe('帰る');
  });

  it('falls back to the shortest Japanese value', () => {
    expect(guessWordValue(f({ A: 'それが俺の夢だった。', B: '大きなお世話だ！', C: 'dream' }))).toBe(
      '大きなお世話だ！',
    );
    expect(guessWordValue(f({ A: 'dream' }))).toBe('');
  });
});

describe('lowMatchPercent', () => {
  it('flags a large import that matched under 20%', () => {
    expect(lowMatchPercent({ matched: 27, ambiguous: 0, unmatched: 4784 })).toBe(1);
    expect(lowMatchPercent({ matched: 19, ambiguous: 0, unmatched: 130 })).toBe(13);
  });

  it('leaves small or healthy imports alone', () => {
    expect(lowMatchPercent({ matched: 2, ambiguous: 0, unmatched: 40 })).toBeNull();
    expect(lowMatchPercent({ matched: 500, ambiguous: 3, unmatched: 200 })).toBeNull();
  });
});
