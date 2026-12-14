import type { GridDay, KanjiLevel } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import { decode, renderGrid, tilePainter, type KanjiGroup } from './kanjiGrid';
type Palette = Record<KanjiLevel, string>;
export type Format = 'png' | 'pdf' | 'json' | 'webm';
function image(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Export failed'))), type, 0.96),
  );
}
// A single tall PDF page preserves all the group headings and CJK glyphs without needing a user-installed PDF font.
export async function pdfGrid(canvas: HTMLCanvasElement) {
  const jpg = await image(canvas, 'image/jpeg');
  const width = canvas.width / 2,
    height = canvas.height / 2;
  const stream = `q ${width} 0 0 ${height} 0 0 cm /Grid Do Q\n`;
  const parts: BlobPart[] = ['%PDF-1.4\n'];
  const offsets: number[] = [];
  function object(...data: BlobPart[]) {
    offsets.push(new Blob(parts).size);
    parts.push(`${offsets.length} 0 obj\n`, ...data, '\nendobj\n');
  }
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  object(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Grid 4 0 R >> >> /Contents 5 0 R >>`,
  );
  object(
    `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.size} >>\nstream\n`,
    jpg,
    '\nendstream',
  );
  object(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  const start = new Blob(parts).size;
  parts.push(
    'xref\n0 6\n0000000000 65535 f \n',
    ...offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`,
  );
  return new Blob(parts, { type: 'application/pdf' });
}
async function video(
  groups: KanjiGroup[],
  days: GridDay[],
  palette: Palette,
  signal: AbortSignal,
  onFrame: (percent: number) => void,
) {
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  if (!ctx || days.length < 2 || !MediaRecorder.isTypeSupported('video/webm')) throw new Error('Video unavailable');
  const glyphs = [...new Set(groups.flatMap((g) => g.glyphs))];
  if (!glyphs.length) throw new Error('Empty selection');
  const size = Math.floor(Math.sqrt((1370 * 900) / glyphs.length));
  const columns = Math.max(1, Math.floor(1370 / size));
  const cell = Math.min(74, size, Math.floor(900 / Math.ceil(glyphs.length / columns)));
  const drawTile = tilePainter(ctx, cell, palette);
  const stream = canvas.captureStream(15);
  const parts: Blob[] = [];
  try {
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 5500000 });
    recorder.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    const done = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    const frames = Math.min(days.length, 180);
    recorder.start();
    try {
      for (let i = 0; i < frames; i++) {
        signal.throwIfAborted();
        const frame = days[Math.round((i * (days.length - 1)) / (frames - 1))];
        if (!frame) continue;
        const states = decode(frame.grid);
        ctx.save();
        ctx.fillStyle = '#19191b';
        ctx.fillRect(0, 0, 1440, 1080);
        ctx.fillStyle = '#fafafa';
        ctx.font = 'bold 38px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Nadeshiko Studio', 36, 66);
        ctx.textAlign = 'right';
        ctx.fillText(frame.day, 1404, 66);
        ctx.restore();
        glyphs.forEach((glyph, j) => {
          drawTile(
            glyph,
            states.get(glyph) ?? 'unseen',
            720 + ((j % columns) - (Math.min(columns, glyphs.length) - 1) / 2) * cell,
            130 + (Math.floor(j / columns) + 0.5) * cell,
          );
        });
        onFrame(Math.round(((i + 1) / frames) * 100));
        await new Promise((resolve) =>
          setTimeout(resolve, i === frames - 1 ? 800 : Math.max(105, Math.min(850, 8000 / frames))),
        );
      }
    } finally {
      if (recorder.state !== 'inactive') recorder.stop();
      await done;
    }
    if (!parts.length) throw new Error('Empty video');
    return new Blob(parts, { type: 'video/webm' });
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}
export async function exportKanji(
  format: Format,
  groups: KanjiGroup[],
  current: GridDay,
  days: GridDay[],
  palette: Palette,
  legend: Palette,
  signal: AbortSignal,
  onFrame: (p: number) => void,
) {
  const states = decode(current.grid);
  let file: Blob;
  if (format === 'webm') file = await video(groups, days, palette, signal, onFrame);
  else if (format === 'json')
    file = new Blob(
      [
        JSON.stringify(
          {
            day: current.day,
            reconstructed: !!current.reconstructed,
            groups: groups.map((g) => ({
              label: g.label,
              characters: g.glyphs.map((glyph) => ({ glyph, level: states.get(glyph) ?? 'unseen' })),
            })),
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
  else {
    const canvas = renderGrid(groups, states, current.day, legend, palette);
    file = format === 'pdf' ? await pdfGrid(canvas) : await image(canvas, 'image/png');
  }
  signal.throwIfAborted();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = `nadeshiko-kanji-${current.day}.${format}`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
