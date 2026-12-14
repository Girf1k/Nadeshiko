import type { Grid, KanjiIndexRow, KanjiLevel } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import { JOYO_KANJI } from '~~/shared/data/joyoKanji';
import { wanikaniLevels } from '~~/shared/data/wanikaniLevels';

export const colors: Record<KanjiLevel, string> = {
  familiar: '#10b981',
  learning: '#38a5f7',
  weak: '#eba331',
  struggling: '#f16767',
  unseen: '#92929e',
};
export const modes = [
  'jlpt',
  'joyo',
  'grade',
  'frequency',
  'wk',
  'kanken',
  'strokes',
  'rtk',
  'klc',
  'jpdb',
  'media',
] as const;
export type Mode = (typeof modes)[number];
export interface KanjiGroup {
  label: string;
  glyphs: string[];
}
export function decode(grid?: Grid) {
  const result = new Map<string, KanjiLevel>();
  if (grid)
    for (const [key, glyphs] of Object.entries(grid)) for (const glyph of glyphs) result.set(glyph, key as KanjiLevel);
  return result;
}
export function groupsFor(
  mode: Mode,
  index: KanjiIndexRow[],
  other: string[],
  media: string,
  mediaName: string,
  grade: (grade: number) => string,
  unlisted: string,
): KanjiGroup[] {
  const groups: KanjiGroup[] = [];
  const add = (label: string, glyphs: string[]) => {
    if (glyphs.length) groups.push({ label, glyphs });
  };
  const bucket = <K>(keyOf: (row: KanjiIndexRow) => K | null | undefined) => {
    const map = new Map<K, string[]>();
    for (const row of index) {
      const key = keyOf(row);
      if (key == null) continue;
      const list = map.get(key);
      if (list) list.push(row.character);
      else map.set(key, [row.character]);
    }
    return map;
  };
  if (mode === 'kanken') {
    const byKanken = bucket((row) => row.kanken);
    for (const level of ['10級', '9級', '8級', '7級', '6級', '5級', '4級', '3級', '準2級', '2級', '準1級', '1級'])
      add(level, byKanken.get(level) ?? []);
  } else if (mode === 'strokes') {
    const byStrokes = bucket((row) => (row.strokes ? row.strokes : null));
    for (const count of [...byStrokes.keys()].sort((a, b) => a - b)) add(String(count), byStrokes.get(count) ?? []);
  } else if (mode === 'wk')
    wanikaniLevels.forEach((glyphs, i) => {
      add(`WaniKani · ${i + 1}`, Array.from(glyphs));
    });
  else if (mode === 'joyo') add('Jōyō', Array.from(JOYO_KANJI));
  else if (mode === 'media') add(mediaName, Array.from(new Set(media)));
  else if (mode === 'frequency') {
    const ranked = index.filter((item) => item.rank != null).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    for (let i = 0; i < ranked.length; i += 250) {
      const batch = ranked.slice(i, i + 250);
      add(
        `#${batch[0]?.rank} – #${batch.at(-1)?.rank}`,
        batch.map((row) => row.character),
      );
    }
  } else if (mode === 'grade') {
    const byGrade = bucket((row) => row.grade);
    for (const n of [1, 2, 3, 4, 5, 6, 8]) add(grade(n), byGrade.get(n) ?? []);
  } else {
    const byJlpt = bucket((row) => row.jlpt);
    for (const n of [5, 4, 3, 2, 1]) add(`N${n}`, byJlpt.get(n) ?? []);
    add(
      unlisted,
      Array.from(
        new Set([
          ...index
            .filter((row) => row.jlpt === null && (row.rank != null || (row.grade != null && row.grade <= 8)))
            .map((row) => row.character),
          ...other,
        ]),
      ),
    );
  }
  return groups;
}

export function tilePainter(ctx: CanvasRenderingContext2D, size: number, palette: Record<KanjiLevel, string>) {
  const side = size - Math.max(2, Math.round(size * 0.1)) - 1;
  const styles = new Map(
    Object.entries(palette).map(([level, tone]) => {
      const muted = level === 'unseen';
      return [
        level,
        {
          background: `color-mix(in srgb, ${tone} ${muted ? 12 : 26}%, #252526)`,
          border: `color-mix(in srgb, ${tone} ${muted ? 20 : 45}%, #252526)`,
          ink: `color-mix(in srgb, ${tone} 35%, ${muted ? '#bdbdc5' : '#fafafa'})`,
        },
      ];
    }),
  );
  ctx.font = `500 ${Math.round(size * 0.56)}px "Yu Gothic", Meiryo, "Noto Sans CJK JP", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const metrics = ctx.measureText('国');
  const offset = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  return (glyph: string, level: KanjiLevel, x: number, y: number) => {
    const style = styles.get(level);
    if (!style) return;
    ctx.beginPath();
    ctx.roundRect(Math.floor(x - side / 2) + 0.5, Math.floor(y - side / 2) + 0.5, side, side, size * 0.15);
    ctx.fillStyle = style.background;
    ctx.fill();
    ctx.strokeStyle = style.border;
    ctx.stroke();
    ctx.fillStyle = style.ink;
    ctx.fillText(glyph, x, y + offset);
  };
}

export function renderGrid(
  groups: KanjiGroup[],
  states: Map<string, KanjiLevel>,
  date: string,
  legend: Record<KanjiLevel, string>,
  palette = colors,
) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  const columns = 36;
  const count = groups.reduce((n, group) => n + Math.ceil(group.glyphs.length / columns) + 2, 0);
  const size = Math.min(48, Math.floor(15500 / (count + 4)));
  canvas.width = columns * size + 64;
  canvas.height = (count + 4) * size;
  ctx.fillStyle = '#19191b';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fafafa';
  ctx.font = `bold ${size * 0.78}px sans-serif`;
  ctx.fillText(`Nadeshiko Studio   /   ${date}`, 32, size);
  ctx.font = `${size * 0.5}px sans-serif`;
  Object.entries(legend).forEach(([key, label], i) => {
    ctx.fillStyle = palette[key as KanjiLevel];
    ctx.fillText(label, 32 + i * size * 7, size * 2.2, size * 6.8);
  });
  let y = size * 3.5;
  const drawTile = tilePainter(ctx, size, palette);
  for (const group of groups) {
    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${size * 0.65}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(group.label, 32, y, canvas.width - 64);
    ctx.restore();
    y += size;
    group.glyphs.forEach((glyph, i) => {
      drawTile(
        glyph,
        states.get(glyph) ?? 'unseen',
        32 + ((i % columns) + 0.5) * size,
        y + Math.floor(i / columns) * size,
      );
    });
    y += (Math.ceil(group.glyphs.length / columns) + 1) * size;
  }
  return canvas;
}
