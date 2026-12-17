import { expect, test } from 'vitest';
import { contentChecks, createAudit, hasMediaFile, type Check, type HealthNote } from './cardHealth';

const profile = {
  id: '1',
  model: 'Lapis',
  name: 'A',
  key: 'Word',
  serverAddress: '',
  fields: [
    { key: 'Word', value: '{word}' },
    { key: 'Reading', value: '{word-reading}' },
    { key: 'Audio', value: '{word-audio}' },
    { key: 'Clip', value: '{sentence-audio}' },
    { key: 'Picture', value: '{image}' },
    { key: 'Example', value: '{sentence-jp}' },
  ],
};
function note(noteId: number, overrides: Record<string, string> = {}): HealthNote {
  const data = {
    Word: '鼓動',
    Reading: 'こどう',
    Audio: '[sound:word.mp3]',
    Clip: '<audio src="clip.mp3"></audio>',
    Picture: '<img src="photo%201.jpg">',
    Example: '心臓の鼓動が聞こえる。',
    ...overrides,
  };
  return {
    noteId,
    modelName: 'Lapis',
    fields: Object.fromEntries(Object.entries(data).map(([k, value]) => [k, { value }])),
  };
}
const all = new Set<Check>(['word', ...contentChecks]);

test('distinguishes empty fields from local references and ignores remote images', () => {
  const audit = createAudit(profile, all, new Set(['clip.mp3', 'photo 1.jpg']));
  audit.inspect(note(1));
  audit.inspect(note(2, { Audio: '<br>', Clip: '[sound: ]', Picture: '<img src="">', Example: '&nbsp;<br>' }));
  audit.inspect(note(3, { Audio: '', Picture: '<img src="https://example.org/1.jpg">', Example: '鼓動[こどう]。' }));
  const { report } = audit.finish();
  expect(report.missing).toEqual([{ id: 1, detail: 'word.mp3', field: 'Audio', word: '鼓動' }]);
  expect(report.sentenceAudio.map((i) => i.id)).toEqual([2]);
  expect(report.wordAudio.map((i) => i.id)).toEqual([2, 3]);
  expect(report.image.map((i) => i.id)).toEqual([2]);
  expect(report.sentence.map((i) => i.id)).toEqual([2, 3]);
  expect(report.word).toEqual([]);
});

test('only checks mapped fields, scopes duplicates by model and reading, and does not infer missing files', () => {
  const audit = createAudit({ ...profile, fields: profile.fields.filter((f) => f.key !== 'Picture') }, all, null);
  audit.inspect(note(1, { Picture: '' }));
  audit.inspect(note(2));
  audit.inspect(note(3, { Reading: 'べつ' }));
  audit.inspect({ ...note(4), modelName: 'Other' });
  const { report } = audit.finish();
  expect(report.missing).toEqual([]);
  expect(report.image).toEqual([]);
  expect(report.duplicates.map((i) => i.id)).toEqual([1, 2]);
});

test('difficulty is optional and only counts sentences containing the target', () => {
  const local = createAudit(profile, new Set(['sentence']), null);
  local.inspect(note(1));
  expect(local.examples).toEqual([]);
  const audit = createAudit(profile, all, null);
  for (const id of [1, 2, 3, 4]) audit.inspect(note(id));
  audit.assess(audit.examples[0]!, { present: true, unknown: ['心臓'] });
  audit.assess(audit.examples[1]!, { present: true, unknown: ['心臓', '聞こえる'] });
  audit.assess(audit.examples[2]!, { present: false, unknown: ['心臓', '聞こえる'] });
  audit.assess(audit.examples[3]!, null);
  const { report, skipped } = audit.finish();
  expect(report.difficult.map((i) => i.id)).toEqual([2]);
  expect(report.offTarget.map((i) => i.id)).toEqual([3]);
  expect(skipped).toBe(1);
});

test('uses the Anki key and ignores optional fields outside the profile', () => {
  const audit = createAudit(profile, all, new Set(['clip.mp3', 'photo 1.jpg', 'word.mp3']));
  audit.inspect(note(7, { Word: '<br>', Extra: '[sound:not-in-profile.mp3]' }));
  const { report } = audit.finish();
  expect(report.word).toEqual([{ id: 7, word: '', detail: 'Word', field: 'Word' }]);
  expect(report.missing).toEqual([]);
});

test('finds media Anki lists in lower case, as on Windows and macOS disks', () => {
  expect(hasMediaFile(new Set(['qx_qo95yl4_o.webp']), 'qX_qo95yL4_O.webp')).toBe(true);
  expect(hasMediaFile(new Set(['other.webp']), 'qX_qo95yL4_O.webp')).toBe(false);
});
