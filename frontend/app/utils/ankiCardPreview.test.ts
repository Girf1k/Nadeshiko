// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { cardDocument, prepareCard, readCardDesign, renderCardSide, renderedDesign } from './ankiCardPreview';

const template = { name: 'Reading', Front: '{{Word}}', Back: '{{FrontSide}} {{hint:Reading}}' };
const fields = new Map([
  ['Word', '猫'],
  ['Reading', 'ねこ'],
]);

test('skips incomplete templates and rejects responses with no usable model', () => {
  expect(readCardDesign(null)).toBeNull();
  expect(readCardDesign({ result: [{ Basic: template }, { css: null }] })).toBeNull();
  expect(readCardDesign({ result: [{ Bad: null, Missing: { Front: 'q' } }, { css: '' }] })).toBeNull();
  expect(readCardDesign({ result: [{ Bad: {}, Reading: template }, { css: '' }] })?.cards).toEqual([template]);
});

test('uses real ordinals for cloze siblings and for cards whose template is unavailable', () => {
  const card = { cardId: 1, ord: 2, question: 'Q', answer: 'A' };
  const pair = [card, { ...card, cardId: 2, ord: 5 }];
  expect(renderedDesign(pair, null).cards.map((c) => c.name)).toEqual(['#3', '#6']);
  expect(renderedDesign(pair, { cards: [template], css: '' }).cards.map((c) => c.name)).toEqual([
    'Reading #3',
    'Reading #6',
  ]);
  const [native] = renderedDesign([card], null).cards;
  expect(prepareCard(native!, '', fields, false).html).toBe('Q');
});

test('nested and inverted sections respect their parent and never evaluate field markup twice', () => {
  const source = '{{#Missing}}hidden{{#Word}}{{Word}}{{/Word}}{{/Missing}}{{^Missing}}{{Word}}{{/Missing}}{{Absent}}';
  expect(renderCardSide(source, fields, false)).toBe('猫');
  expect(renderCardSide('{{^Word}}hidden{{/Word}}{{hint:Missing}}', fields, true)).toBe('');
  expect(renderCardSide('{{text:Word}}', new Map([['Word', '<i>{{Reading}}</i>']]), false)).toBe('{{Reading}}');
});

test('renders the question, hint and answer for cloze samples', () => {
  const cloze = new Map([['Word', '{{c1::猫::動物}}と{{c2::犬}}と{{c1::鳥}}']]);
  expect(renderCardSide('{{cloze:Word}}', cloze, false)).toBe(
    '<span class="cloze">[動物]</span>と犬と<span class="cloze">[...]</span>',
  );
  expect(renderCardSide('{{cloze:Word}}', cloze, true)).toBe(
    '<span class="cloze">猫</span>と犬と<span class="cloze">鳥</span>',
  );
});

test('converts Anki readings without confusing kana and kanji filters', () => {
  const word = new Map([['Word', '猫[ねこ]']]);
  expect(renderCardSide('{{kanji:Word}} / {{kana:Word}} / {{furigana:Word}}', word, false)).toBe(
    '猫 / ねこ / <ruby>猫<rt>ねこ</rt></ruby>',
  );
});

test('converts ordinary hints to accessible disclosures and leaves unrelated links inert', () => {
  const { html } = prepareCard(
    { ...template, Back: template.Back + '<a class="hint" href="bad">plain</a>' },
    '',
    fields,
    true,
  );
  expect(html).toContain('<summary>Reading</summary>');
  expect(html).toContain('ねこ');
  expect(html).toContain('plain');
  expect(html).not.toContain('href');
});

test('only resolves flat media names, including encoded spaces and literal percent signs', () => {
  const Front =
    '<img src="a%20b.jpg"><img src="50%.png"><img src="..%2Fsecret.jpg"><img src="%00a.jpg">' +
    '<img src="https://example.com/private.jpg"><img src="data:image/png;base64,YQ==">';
  const css = '@font-face{src:url("book.woff2")} .card{background:url(missing.png)}';
  const face = prepareCard({ ...template, Front }, css, fields, false);
  expect(face.files).toEqual(['a b.jpg', '50%.png', 'book.woff2', 'missing.png']);
  const result = cardDocument(
    face,
    2,
    false,
    new Map([
      ['a b.jpg', 'data:image/jpeg;base64,AA=='],
      ['book.woff2', 'data:font/woff2;base64,AA=='],
    ]),
  );
  expect(result).toContain('data:font/woff2;base64,AA==');
  expect(result).toContain('data:image/jpeg;base64,AA==');
  expect(result).toContain('data:image/png;base64,YQ==');
  expect(result).not.toMatch(/private.jpg|secret.jpg|missing.png|50%.png/);
  expect(result).toContain('--canvas:#f5f5f5');
});

test('keeps embedded styling when the model lookup fails and blocks active content', () => {
  const rendered = {
    cardId: 1,
    ord: 0,
    question:
      '<style>.card{color:blue}</style><img src="https://cdn.nadeshiko.co/x.png"><iframe></iframe><div onfocus="bad()">Q</div>',
    answer: 'A',
  };
  const face = prepareCard({ ...template, rendered }, '', fields, false);
  expect(face.css).toBe('.card{color:blue}');
  expect(face.html).toBe('<div>Q</div>');
});

test('uses the selected sibling for proposed cloze cards', () => {
  const fields = new Map([['Text', '{{c1::first}} {{c2::second::hint}}']]);
  expect(renderCardSide('{{cloze:Text}}', fields, false, 2)).toBe('first <span class="cloze">[hint]</span>');
});
