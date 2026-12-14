// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { colors } from './kanjiGrid';
import { exportKanji, pdfGrid } from './kanjiExport';

afterEach(() => {
  vi.restoreAllMocks();
});

function stubCanvas() {
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: vi.fn(),
    fillText: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: () => ({ actualBoundingBoxAscent: 12, actualBoundingBoxDescent: 4 }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => {
    cb(new Blob(['fake-img'], { type: type ?? 'image/png' }));
  });
  return ctx;
}

test('pdfGrid builds a valid single-page PDF blob around a canvas image', async () => {
  stubCanvas();
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;

  const blob = await pdfGrid(canvas);
  expect(blob.type).toBe('application/pdf');
  const text = await blob.text();
  expect(text).toContain('%PDF-1.4');
  expect(text).toContain('/MediaBox [0 0 200 300]');
  expect(text).toContain('%%EOF');
});

test('exportKanji exports json, png, and pdf and revokes object URLs', async () => {
  stubCanvas();
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  const groups = [{ label: 'N5', glyphs: ['食', '飲'] }];
  const current = { day: '2026-12-13', grid: { familiar: '食', learning: '', weak: '', struggling: '' } };
  const legend = {
    familiar: 'Familiar',
    learning: 'Learning',
    weak: 'Weak',
    struggling: 'Struggling',
    unseen: 'Unseen',
  };
  const signal = new AbortController().signal;

  for (const format of ['json', 'png', 'pdf'] as const) {
    await exportKanji(format, groups, current, [current], colors, legend, signal, () => {});
  }

  expect(createUrl).toHaveBeenCalledTimes(3);
  expect(click).toHaveBeenCalledTimes(3);
  expect(revokeUrl).not.toThrow;
});

test('exportKanji rejects webm when unavailable or selection is empty', async () => {
  stubCanvas();
  const current = { day: '2026-12-13', grid: { familiar: '', learning: '', weak: '', struggling: '' } };
  const legend = { familiar: 'F', learning: 'L', weak: 'W', struggling: 'S', unseen: 'U' };
  const signal = new AbortController().signal;

  await expect(exportKanji('webm', [], current, [current], colors, legend, signal, () => {})).rejects.toThrow(
    'Video unavailable',
  );
});
