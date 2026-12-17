import type { PrepWord } from '~/utils/episodePrep';
import { formatClock } from '~/utils/episodePrep';

// Exports from an episode's prep panel (task 72), built in the browser: CSV and plain text of the chosen words, and a
// Yomitan frequency dictionary of the whole episode (how often each word is said in it).

const CSV_COLUMNS = ['word', 'reading', 'meaning', 'times_in_episode', 'first_said', 'episodes_in_series', 'rank'];

function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function wordsCsv(words: readonly PrepWord[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const word of words) {
    lines.push(
      [
        word.headword,
        word.reading,
        word.gloss,
        word.count,
        formatClock(word.times[0] ?? 0),
        word.seriesEpisodes,
        word.frequency,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function wordsText(words: readonly PrepWord[]): string {
  return `${words.map((word) => word.headword).join('\n')}\n`;
}

/** A Yomitan (format 3) frequency dictionary: each word with how many times the episode says it. */
export function yomitanFiles(words: readonly PrepWord[], title: string, revision: string): Record<string, string> {
  const index = {
    title,
    format: 3,
    revision,
    sequenced: false,
    author: 'Nadeshiko',
    url: 'https://nadeshiko.co',
    description: `${title}: times each word is said.`,
    frequencyMode: 'occurrence-based',
  };
  const meta = words.map((word) => {
    const frequency = { value: word.count, displayValue: `×${word.count}` };
    return word.reading && word.reading !== word.headword
      ? [word.headword, 'freq', { reading: word.reading, frequency }]
      : [word.headword, 'freq', frequency];
  });
  return { 'index.json': JSON.stringify(index), 'term_meta_bank_1.json': JSON.stringify(meta) };
}

// ── A minimal zip (stored, no compression): enough for a few small JSON files ─────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function zipFiles(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);

    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true); // UTF-8 names
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, nameBytes.length, true);
    local.push(new Uint8Array(header.buffer), nameBytes, data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);

    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  const count = Object.keys(files).length;
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const parts = [...local, ...central, new Uint8Array(end.buffer)];
  const out: Uint8Array<ArrayBuffer> = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A file name from a title and episode: letters, digits and dashes. */
export function exportFileName(title: string, episode: number, extension: string): string {
  const base = title
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|]+/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return `${base || 'episode'}-${episode}.${extension}`;
}

export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
