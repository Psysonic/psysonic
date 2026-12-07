import { describe, expect, it } from 'vitest';
import { BAR_COUNT, FLAT_WAVE_NORM } from './waveformSeekHelpers';
import {
  FINE_HEIGHTS_LEN, FINE_INNER_SCALE,
  binsToFineHeights, fineBarCount, isFineHeights, makeFlatFineHeights, spreadWaveformRange,
} from './waveformFine';

/** A loud master: peaks between 230 and 255 almost everywhere, one quiet intro. */
function loudMaster(): number[] {
  const peak: number[] = [];
  const mean: number[] = [];
  for (let i = 0; i < 500; i++) {
    const intro = i < 40;
    peak.push(intro ? 90 : 230 + ((i * 7) % 26));
    mean.push(intro ? 40 : 170 + ((i * 11) % 60));
  }
  return [...peak, ...mean];
}

describe('spreadWaveformRange', () => {
  it('maps the loudest value to 1 and the 10th-percentile floor to 0.15', () => {
    const values = Array.from({ length: 100 }, (_, i) => 0.5 + i * 0.005);
    const out = spreadWaveformRange(values);
    expect(out[99]).toBeCloseTo(1, 5);
    expect(out[10]).toBeCloseTo(0.15, 5);
  });

  it('keeps values below the floor in 0..0.15', () => {
    const values = [0, 0.1, ...Array.from({ length: 98 }, () => 0.9), 1];
    const out = spreadWaveformRange(values);
    expect(out[0]).toBe(0);
    for (const v of out.slice(0, 2)) expect(v).toBeLessThanOrEqual(0.15);
  });

  it('spreads a narrow loud band over most of the range', () => {
    const values = Array.from({ length: 500 }, (_, i) => 0.9 + (i % 10) * 0.01);
    const out = spreadWaveformRange(values);
    expect(Math.max(...out) - Math.min(...out)).toBeGreaterThan(0.8);
  });

  it('returns zeros for silence', () => {
    expect(Array.from(spreadWaveformRange([0, 0, 0]))).toEqual([0, 0, 0]);
  });

  it('keeps the order of the input', () => {
    const values = [0.3, 0.9, 0.5, 0.95, 0.7];
    const out = spreadWaveformRange(values);
    expect(out[3]).toBeGreaterThan(out[1]);
    expect(out[1]).toBeGreaterThan(out[4]);
    expect(out[4]).toBeGreaterThan(out[2]);
  });
});

describe('binsToFineHeights', () => {
  it('splits the v4 payload into a peak layer and a mean layer', () => {
    const h = binsToFineHeights(loudMaster());
    expect(h.length).toBe(FINE_HEIGHTS_LEN);
    expect(isFineHeights(h)).toBe(true);
    // The quiet intro stays visibly lower than the rest in both layers.
    expect(h[10]).toBeLessThan(h[200] * 0.5);
    expect(h[BAR_COUNT + 10]).toBeLessThan(h[BAR_COUNT + 200] * 0.5);
  });

  it('shows more dynamics than the 70/30 mix for a loud master', () => {
    const bins = loudMaster();
    const h = binsToFineHeights(bins);
    const loudPart = Array.from(h.slice(40, BAR_COUNT));
    // Today the loud part sits between 0.69 and 0.93; spread it covers far more.
    expect(Math.max(...loudPart) - Math.min(...loudPart)).toBeGreaterThan(0.5);
  });

  it('keeps the mean layer inside the peak layer', () => {
    const h = binsToFineHeights(loudMaster());
    for (let i = 0; i < BAR_COUNT; i++) {
      expect(h[BAR_COUNT + i]).toBeLessThanOrEqual(h[i]);
      expect(h[BAR_COUNT + i]).toBeLessThanOrEqual(FINE_INNER_SCALE + 1e-6);
    }
  });

  it('uses the legacy single curve for both layers', () => {
    const bins = Array.from({ length: 500 }, (_, i) => (i * 3) % 256);
    const h = binsToFineHeights(bins);
    expect(h.length).toBe(FINE_HEIGHTS_LEN);
    for (let i = 0; i < BAR_COUNT; i++) {
      expect(h[i]).toBeGreaterThanOrEqual(0.08 - 1e-6);
      expect(h[BAR_COUNT + i]).toBeLessThanOrEqual(h[i]);
    }
  });
});

describe('fine layout helpers', () => {
  it('flat placeholder has the fine length so the first analysis morphs out of it', () => {
    const flat = makeFlatFineHeights();
    expect(flat.length).toBe(FINE_HEIGHTS_LEN);
    expect(flat.every(v => Math.abs(v - FLAT_WAVE_NORM) < 1e-6)).toBe(true);
  });

  it('classic heights are not fine heights', () => {
    expect(isFineHeights(new Float32Array(BAR_COUNT))).toBe(false);
    expect(isFineHeights(null)).toBe(false);
  });

  it('draws one bar per 3 px', () => {
    expect(fineBarCount(720)).toBe(240);
    expect(fineBarCount(1)).toBe(1);
  });
});

describe('finewave in the seekbar dispatcher', () => {
  it('draws two layers per bar for fine heights and falls back for classic heights', async () => {
    const { drawSeekbar } = await import('./waveformSeekRenderers');
    const rects: number[] = [];
    const ctx = {
      setTransform: () => {}, clearRect: () => {},
      fillRect: (_x: number, _y: number, w: number) => { rects.push(w); },
      beginPath: () => {}, arc: () => {}, fill: () => {},
      globalAlpha: 1, fillStyle: '', shadowColor: '', shadowBlur: 0,
    };
    const canvas = {
      clientWidth: 300, clientHeight: 24, width: 0, height: 0,
      getContext: () => ctx,
      getBoundingClientRect: () => ({ width: 300, height: 24 }),
    } as unknown as HTMLCanvasElement;

    drawSeekbar(canvas, 'finewave', binsToFineHeights(loudMaster()), 0.4, 0.6);
    expect(rects.length).toBe(fineBarCount(300) * 2);
    expect(rects.every(w => w <= 2)).toBe(true);

    rects.length = 0;
    drawSeekbar(canvas, 'finewave', new Float32Array(BAR_COUNT).fill(0.5), 0.4, 0.6);
    expect(rects.length).toBe(BAR_COUNT);
  });

  it('counts finewave as a bar-quantized seek style', async () => {
    const { isBarQuantizedSeekStyle } = await import('./waveformSeekHelpers');
    expect(isBarQuantizedSeekStyle('finewave')).toBe(true);
  });
});
