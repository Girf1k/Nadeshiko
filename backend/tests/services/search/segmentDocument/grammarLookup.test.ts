import { describe, expect, it } from 'vitest';
import { mergeHighlightSpans, mergeSpans, searchMatchSpans } from '@app/services/search/segmentDocument/grammarLookup';

describe('mergeSpans', () => {
  it('sorts, clamps, drops empty ranges, and merges overlapping or touching spans', () => {
    expect(
      mergeSpans(
        [
          { b: 5, e: 8 },
          { b: 2, e: 5 },
          { b: -3, e: 1 },
          { b: 7, e: 20 },
          { b: 4, e: 4 },
        ],
        10,
      ),
    ).toEqual([
      { b: 0, e: 1 },
      { b: 2, e: 10 },
    ]);
  });
});

describe('mergeHighlightSpans', () => {
  it('wraps grammar spans when no Elasticsearch highlight exists', () => {
    expect(mergeHighlightSpans('行かなければならない', null, [{ b: 2, e: 10 }])).toBe('行か<em>なければならない</em>');
  });

  it('unions multiple grammar spans with an existing query highlight', () => {
    expect(
      mergeHighlightSpans('食べてもいいから行く', '<em>食べ</em>てもいいから行く', [
        { b: 2, e: 6 },
        { b: 6, e: 8 },
      ]),
    ).toBe('<em>食べてもいいから</em>行く');
  });

  it('keeps disjoint query and grammar highlights separate and escapes HTML characters', () => {
    expect(mergeHighlightSpans('A<B>食べてもいい', 'A&lt;B&gt;<em>食べ</em>てもいい', [{ b: 7, e: 10 }])).toBe(
      'A&lt;B&gt;<em>食べ</em>て<em>もいい</em>',
    );
  });

  it('returns the existing highlight unchanged when no grammar spans are provided', () => {
    expect(mergeHighlightSpans('食べる', '<em>食べ</em>る', [])).toBe('<em>食べ</em>る');
    expect(mergeHighlightSpans('食べる', null, [])).toBeNull();
  });
});

describe('searchMatchSpans', () => {
  const match = { slug: 'te-iru', b: 2, e: 7 };
  it('keeps adjacent query and grammar ranges separate and ignores tail markup', () => {
    const text = {
      content: '猫が寝ているよ',
      highlight: '<em>猫</em><span class="highlight-tail">が</span>寝ている<em>よ</em>',
    };
    expect(searchMatchSpans(text, [{ ...match, e: 6 }])).toEqual([
      { b: 0, e: 1, kind: 'word' },
      { b: 6, e: 7, kind: 'word' },
      { b: 2, e: 6, kind: 'grammar' },
    ]);
  });
  it('uses the bound verb only when there is no separate word match', () => {
    const tokens = [
      { b: 2, e: 7, s: '食べている', d: '食べる', r: 'タベテイル', p: '動詞', parts: [{ b: 2, e: 4, s: '食べ' }] },
    ];
    const bound = { 'te-iru': '食べる' };
    const content = '今も食べている';
    expect(searchMatchSpans({ content, tokens }, [match], bound)).toEqual([
      { b: 2, e: 4, kind: 'word' },
      { b: 2, e: 7, kind: 'grammar' },
    ]);
    expect(searchMatchSpans({ content, tokens, highlight: '<em>今</em>も食べている' }, [match], bound)).toEqual([
      { b: 0, e: 1, kind: 'word' },
      { b: 2, e: 7, kind: 'grammar' },
    ]);
  });

  it('keeps a word inside a construction separate from the full grammar range', () => {
    const text = { content: '今も食べている', highlight: '今も<em>食べ</em>ている' };
    expect(searchMatchSpans(text, [match])).toEqual([
      { b: 2, e: 4, kind: 'word' },
      { b: 2, e: 7, kind: 'grammar' },
    ]);
    expect(searchMatchSpans({ ...text, highlight: null }, [match])).toEqual([{ b: 2, e: 7, kind: 'grammar' }]);
  });
});
