import { describe, expect, test } from 'vitest';
import type { PrepWord } from './episodePrep';
import { crc32, exportFileName, wordsCsv, wordsText, yomitanFiles, zipFiles } from './episodeExport';

const word = (overrides: Partial<PrepWord>): PrepWord => ({
  id: 1,
  headword: '告白',
  reading: 'こくはく',
  furigana: null,
  gloss: 'confesión',
  frequency: 4200,
  name: false,
  kana: false,
  count: 3,
  times: [83_000],
  segments: [],
  firstEpisode: 1,
  seriesEpisodes: 6,
  ...overrides,
});

describe('wordsCsv', () => {
  test('writes a header and quotes cells that need it', () => {
    const csv = wordsCsv([
      word({}),
      word({ headword: 'ぶっちゃけ', reading: null, gloss: 'sinceramente, "francamente"', frequency: null }),
    ]);
    expect(csv.split('\r\n')).toEqual([
      'word,reading,meaning,times_in_episode,first_said,episodes_in_series,rank',
      '告白,こくはく,confesión,3,1:23,6,4200',
      'ぶっちゃけ,,"sinceramente, ""francamente""",3,1:23,6,',
      '',
    ]);
  });
});

test('wordsText lists one word per line', () => {
  expect(wordsText([word({}), word({ headword: '嫉妬' })])).toBe('告白\n嫉妬\n');
});

describe('yomitanFiles', () => {
  test('a format 3 occurrence dictionary, with the reading when the word has one', () => {
    const files = yomitanFiles(
      [word({}), word({ headword: 'ドキドキ', reading: 'ドキドキ', count: 9 })],
      'Kaguya 1',
      'rev-1',
    );
    const index = JSON.parse(files['index.json'] ?? '');
    expect(index).toMatchObject({ title: 'Kaguya 1', format: 3, revision: 'rev-1', frequencyMode: 'occurrence-based' });
    expect(JSON.parse(files['term_meta_bank_1.json'] ?? '')).toEqual([
      ['告白', 'freq', { reading: 'こくはく', frequency: { value: 3, displayValue: '×3' } }],
      ['ドキドキ', 'freq', { value: 9, displayValue: '×9' }],
    ]);
  });
});

describe('zipFiles', () => {
  test('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  test('stores each file with a local header, a central directory and an end record', () => {
    const zip = zipFiles({ 'index.json': '{}', 'term_meta_bank_1.json': '[]' });
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralAt = view.getUint32(end + 16, true);
    expect(view.getUint32(centralAt, true)).toBe(0x02014b50);
    const name = new TextDecoder().decode(zip.slice(30, 30 + view.getUint16(26, true)));
    expect(name).toBe('index.json');
  });
});

test('exportFileName keeps the title readable and drops path characters', () => {
  expect(exportFileName('Kaguya-sama: Love is War', 3, 'csv')).toBe('Kaguya-sama-Love-is-War-3.csv');
  expect(exportFileName('', 1, 'zip')).toBe('episode-1.zip');
});
