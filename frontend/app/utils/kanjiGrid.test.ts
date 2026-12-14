import { expect, test } from 'vitest';
import { decode, groupsFor, type Mode } from './kanjiGrid';
const groups = (mode: Mode) =>
  groupsFor(
    mode,
    [
      { character: '食', grade: 2, jlpt: 5, rank: 1, strokes: 9, kanken: '9級' },
      { character: '花', grade: 1, jlpt: null, rank: 2, strokes: 7, kanken: '10級' },
    ],
    ['龜'],
    '食事食',
    'Title',
    String,
    'Other',
  );
test('preserves non-JLPT vocabulary and groups each glyph once', () => {
  expect(groups('jlpt')).toEqual([
    { label: 'N5', glyphs: ['食'] },
    { label: 'Other', glyphs: ['花', '龜'] },
  ]);
  expect(groups('grade').map((g) => g.label)).toEqual(['1', '2']);
  expect(groups('frequency')[0]?.glyphs).toEqual(['食', '花']);
  expect(groups('media')[0]?.glyphs).toEqual(['食', '事']);
  expect(groups('joyo')[0]?.glyphs).toHaveLength(2136);
  expect(groups('wk')).toHaveLength(60);
  expect(groups('kanken').map((g) => g.label)).toEqual(['10級', '9級']);
  expect(groups('strokes').map((g) => g.label)).toEqual(['7', '9']);
});
test('decodes supplementary characters and treats absent characters as unseen', () => {
  const state = decode({ familiar: '食𠮷', weak: '日', learning: '', struggling: '' });
  expect(state.size).toBe(3);
  expect(state.get('𠮷')).toBe('familiar');
  expect(state.has('月')).toBe(false);
});
