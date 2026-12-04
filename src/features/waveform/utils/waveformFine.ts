import {
  BAR_COUNT, FLAT_WAVE_NORM, WAVE_BIN_COUNT,
  getColors, makeHeights, setupCanvas,
} from '@/features/waveform/utils/waveformSeekHelpers';

/**
 * Fine two-layer waveform for the `truewave` seekbar.
 *
 * Heights are one array of `FINE_HEIGHTS_LEN`: the first `BAR_COUNT` values are
 * the peak curve (outer, light layer), the second `BAR_COUNT` the mean curve
 * (inner, solid layer). One flat array keeps the existing morph animation
 * working unchanged: it interpolates value by value whatever the length.
 *
 * Both curves are spread between the song's quiet floor (10th percentile) and
 * its loudest bar, so loud masters that sit near full scale almost everywhere
 * still show their shape.
 */
export const FINE_HEIGHTS_LEN = BAR_COUNT * 2;
/** Raster of the drawn bars in CSS px: a 2 px bar and a 1 px gap. */
export const FINE_BAR_STEP_PX = 3;
export const FINE_BAR_WIDTH_PX = 2;
/** Inner (mean) layer height relative to its spread value, so it sits inside the peak. */
export const FINE_INNER_SCALE = 0.8;
const FINE_MIN_OUTER = 0.08;

export function isFineHeights(heights: Float32Array | null | undefined): heights is Float32Array {
  return !!heights && heights.length === FINE_HEIGHTS_LEN;
}

/**
 * Spread 0..1 values between the quiet floor (10th percentile, at most 90 % of
 * the maximum) and the maximum: values below the floor land in 0..0.15, the
 * rest on `0.15 + 0.85 * t^1.6`. Same curve as the Android TV waveform.
 */
export function spreadWaveformRange(values: ArrayLike<number>): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  let max = 0;
  for (let i = 0; i < n; i++) if (values[i] > max) max = values[i];
  if (n === 0 || max <= 0) return out;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const floor = Math.min(sorted[Math.floor(n * 0.1)], max * 0.9);
  const range = max - floor;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    const shaped = v < floor
      ? (v / Math.max(floor, 1e-6)) * 0.15
      : 0.15 + 0.85 * Math.pow(range > 0 ? (v - floor) / range : 1, 1.6);
    out[i] = Math.max(0, Math.min(1, shaped));
  }
  return out;
}

function resample(src: ArrayLike<number>, from: number, len: number): Float32Array {
  const out = new Float32Array(BAR_COUNT);
  for (let i = 0; i < BAR_COUNT; i++) {
    const idx = from + Math.min(len - 1, Math.floor((i / BAR_COUNT) * len));
    out[i] = Math.max(0, Math.min(1, Number(src[idx]) / 255));
  }
  return out;
}

/**
 * Waveform bins → fine heights. Accepts the v4 dual curve (500 peak + 500 mean
 * bytes) and the legacy single curve (used for both layers).
 */
export function binsToFineHeights(src: number[]): Float32Array {
  const n = src.length;
  let peak: Float32Array;
  let mean: Float32Array;
  if (n === WAVE_BIN_COUNT * 2) {
    peak = resample(src, 0, WAVE_BIN_COUNT);
    mean = resample(src, WAVE_BIN_COUNT, WAVE_BIN_COUNT);
  } else {
    peak = resample(src, 0, Math.max(1, n));
    mean = peak;
  }
  const outer = spreadWaveformRange(peak);
  const inner = spreadWaveformRange(mean);
  const h = new Float32Array(FINE_HEIGHTS_LEN);
  for (let i = 0; i < BAR_COUNT; i++) {
    h[i] = Math.max(FINE_MIN_OUTER, outer[i]);
    h[BAR_COUNT + i] = Math.min(h[i], inner[i] * FINE_INNER_SCALE);
  }
  return h;
}

/** Deterministic fine heights for the settings preview tile (no analysis needed). */
export function makeFineDemoHeights(seed: string): Float32Array {
  const outer = spreadWaveformRange(makeHeights(seed));
  const inner = spreadWaveformRange(makeHeights(`${seed}:mean`));
  const h = new Float32Array(FINE_HEIGHTS_LEN);
  for (let i = 0; i < BAR_COUNT; i++) {
    h[i] = Math.max(FINE_MIN_OUTER, outer[i]);
    h[BAR_COUNT + i] = Math.min(h[i], inner[i] * FINE_INNER_SCALE);
  }
  return h;
}

/** Flat placeholder in the fine layout, so the first analysis morphs out of it. */
export function makeFlatFineHeights(): Float32Array {
  const h = new Float32Array(FINE_HEIGHTS_LEN);
  h.fill(FLAT_WAVE_NORM);
  return h;
}

/** Highest value of `values[from..to)` (at least one index). */
function maxOver(values: Float32Array, offset: number, from: number, to: number): number {
  let m = 0;
  for (let j = from; j < to; j++) m = Math.max(m, values[offset + j]);
  return m;
}

/** Mean of `values[from..to)` (at least one index). */
function meanOver(values: Float32Array, offset: number, from: number, to: number): number {
  let s = 0;
  for (let j = from; j < to; j++) s += values[offset + j];
  return s / (to - from);
}

/** Number of drawn bars for a canvas width in CSS px. */
export function fineBarCount(widthPx: number): number {
  return Math.max(1, Math.floor(widthPx / FINE_BAR_STEP_PX));
}

export function drawFineWaveform(
  canvas: HTMLCanvasElement,
  heights: Float32Array,
  progress: number,
  buffered: number,
) {
  const r = setupCanvas(canvas);
  if (!r) return;
  const { ctx, w, h } = r;
  const { played, buffered: buffCol, unplayed } = getColors();
  const pNorm = Math.max(0, Math.min(1, progress));
  const bNorm = Math.max(pNorm, Math.min(1, buffered));
  const dpr = window.devicePixelRatio || 1;
  const n = fineBarCount(w);
  const step = w / n;
  const bw = Math.min(FINE_BAR_WIDTH_PX, step);
  const mid = h / 2;

  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * BAR_COUNT) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * BAR_COUNT) / n));
    const outer = Math.max(FLAT_WAVE_NORM, maxOver(heights, 0, from, to));
    const inner = meanOver(heights, BAR_COUNT, from, to);
    const frac = (i + 0.5) / n;
    let color: string;
    let alpha: number;
    if (frac < pNorm) { color = played; alpha = 1; }
    else if (frac < bNorm) { color = buffCol; alpha = 0.45; }
    else { color = unplayed; alpha = 0.28; }

    const x = Math.round((i * step + (step - bw) / 2) * dpr) / dpr;
    const ho = Math.max(2, outer * h);
    const hi = Math.min(ho, Math.max(1, inner * h));
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha * 0.45;
    ctx.fillRect(x, mid - ho / 2, bw, ho);
    ctx.globalAlpha = alpha === 1 ? 1 : Math.min(1, alpha + 0.2);
    ctx.fillRect(x, mid - hi / 2, bw, hi);
  }
  ctx.globalAlpha = 1;
}
