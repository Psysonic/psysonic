/**
 * Canvas renderer for one Rewind slide (1080 × 1920 PNG). Mirrors the DOM
 * slide in `RecapSlideView` + `year-recap.css`: same content from the slide
 * model, same container-unit proportions, flat Mocha surfaces.
 */

import { loadWordmark } from '@/features/album';
import { albumExportCoverRef, loadCoverBlobForExport } from '@/cover/integrations/export';
import { artistCoverRef } from '@/cover/ref';
import { coverServerScopeForServerId } from '@/cover/serverScope';
import type { RecapFact, RecapListRow, RecapSlide } from './model';
import {
  SLIDE_CALENDAR_LEVELS,
  SLIDE_COLORS as C,
  SLIDE_EXPORT_SIZE,
  SLIDE_FONT_DISPLAY,
  SLIDE_FONT_TEXT,
} from './tokens';

const W = SLIDE_EXPORT_SIZE.w;
const H = SLIDE_EXPORT_SIZE.h;
const CQW = W / 100;
const CQH = H / 100;
const PAD_X = 8 * CQW;
const PAD_TOP = 12 * CQH;
const PAD_BOTTOM = 6 * CQH;
const GAP = 3 * CQH;
const CONTENT_W = W - 2 * PAD_X;

interface Ctx {
  g: CanvasRenderingContext2D;
  y: number;
}

interface TextStyle {
  size: number;
  color?: string;
  weight?: number;
  display?: boolean;
  lineHeight?: number;
  maxLines?: number;
  maxWidth?: number;
}

function setFont(g: CanvasRenderingContext2D, s: TextStyle) {
  g.font = `${s.weight ?? 400} ${s.size}px ${s.display ? SLIDE_FONT_DISPLAY : SLIDE_FONT_TEXT}`;
}

function ellipsize(g: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (g.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && g.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Greedy word wrap; words wider than the line are broken by character. */
function wrapLines(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width <= maxWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    if (g.measureText(word).width <= maxWidth) {
      line = word;
      continue;
    }
    let chunk = '';
    for (const ch of Array.from(word)) {
      if (g.measureText(chunk + ch).width > maxWidth && chunk) {
        lines.push(chunk);
        chunk = ch;
      } else chunk += ch;
    }
    line = chunk;
  }
  if (line) lines.push(line);
  return lines;
}

/** Draws wrapped text at the cursor and advances it. */
function text(c: Ctx, str: string, s: TextStyle, x = PAD_X): number {
  const { g } = c;
  setFont(g, s);
  g.fillStyle = s.color ?? C.text;
  g.textBaseline = 'top';
  const maxWidth = s.maxWidth ?? CONTENT_W;
  let lines = wrapLines(g, str, maxWidth);
  if (s.maxLines && lines.length > s.maxLines) {
    lines = lines.slice(0, s.maxLines);
    lines[lines.length - 1] = ellipsize(g, `${lines[lines.length - 1]}…`, maxWidth);
  }
  const lh = s.size * (s.lineHeight ?? 1.25);
  lines.forEach((l, i) => g.fillText(l, x, c.y + i * lh + (lh - s.size) / 2));
  const h = lines.length * lh;
  c.y += h;
  return h;
}

function gap(c: Ctx, px = GAP) {
  c.y += px;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
}

const kicker = (c: Ctx, s: string) => text(c, s, { size: 3.6 * CQW, color: C.subtext });
const title = (c: Ctx, s: string, size = 8 * CQW, color: string = C.text) =>
  text(c, s, { size, color, weight: 700, display: true, lineHeight: 1.1, maxLines: 3 });
const label = (c: Ctx, s: string, size = 4.2 * CQW) => text(c, s, { size, color: C.subtext, maxLines: 3 });

function facts(c: Ctx, list: RecapFact[]) {
  if (list.length === 0) return;
  const colW = (CONTENT_W - 5 * CQW) / 2;
  for (let i = 0; i < list.length; i += 2) {
    const rowY = c.y;
    let rowH = 0;
    list.slice(i, i + 2).forEach((f, j) => {
      const x = PAD_X + j * (colW + 5 * CQW);
      const cell: Ctx = { g: c.g, y: rowY };
      text(cell, f.value, { size: 6.4 * CQW, weight: 700, display: true, lineHeight: 1.2, maxWidth: colW, maxLines: 1 }, x);
      text(cell, f.label, { size: 3.4 * CQW, color: C.subtext, maxWidth: colW, maxLines: 2 }, x);
      rowH = Math.max(rowH, cell.y - rowY);
    });
    c.y = rowY + rowH + (i + 2 < list.length ? 3 * CQH : 0);
  }
}

function list(c: Ctx, rows: RecapListRow[]) {
  const { g } = c;
  const size = 4.4 * CQW;
  rows.forEach((r, i) => {
    if (i > 0) gap(c, 2.2 * CQH);
    const rowH = r.secondary ? size * 1.25 + 3.4 * CQW * 1.25 : size * 1.25;
    const mid = c.y + rowH / 2;
    g.textBaseline = 'middle';
    setFont(g, { size });
    g.fillStyle = C.overlay;
    g.fillText(String(r.rank), PAD_X, mid);
    setFont(g, { size: 3.6 * CQW });
    g.fillStyle = C.subtext;
    const valueW = g.measureText(r.value).width;
    g.fillText(r.value, W - PAD_X - valueW, mid);
    const textX = PAD_X + 7 * CQW;
    const textW = W - PAD_X - valueW - 3 * CQW - textX;
    const row: Ctx = { g, y: c.y };
    text(row, r.name, { size, maxLines: 1, maxWidth: textW }, textX);
    if (r.secondary) text(row, r.secondary, { size: 3.4 * CQW, color: C.subtext, maxLines: 1, maxWidth: textW }, textX);
    c.y += rowH;
  });
}

function footer(g: CanvasRenderingContext2D, slide: RecapSlide) {
  const size = 2.8 * CQW;
  const y = H - PAD_BOTTOM - size;
  g.textBaseline = 'top';
  setFont(g, { size, weight: 600 });
  g.fillStyle = C.mauve;
  g.fillText(ellipsize(g, slide.footerLeft, CONTENT_W * 0.6), PAD_X, y);
  setFont(g, { size });
  g.fillStyle = C.overlay;
  const right = ellipsize(g, slide.footerRight, CONTENT_W * 0.38);
  g.fillText(right, W - PAD_X - g.measureText(right).width, y);
  return y;
}

async function loadCover(slide: RecapSlide): Promise<ImageBitmap | null> {
  let ref = null;
  if (slide.kind === 'album' && slide.cover) {
    ref = albumExportCoverRef({
      id: slide.cover.albumId,
      coverArt: slide.cover.coverArtId ?? undefined,
      serverId: slide.cover.serverId ?? undefined,
    });
  } else if (slide.kind === 'artist' && slide.image) {
    ref = artistCoverRef(slide.image.artistId, undefined, coverServerScopeForServerId(slide.image.serverId));
  }
  if (!ref) return null;
  try {
    const blob = await loadCoverBlobForExport(ref, slide.kind === 'artist' ? 480 : 900);
    return blob ? await createImageBitmap(blob) : null;
  } catch {
    return null;
  }
}

async function ensureFonts(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load(`700 100px ${SLIDE_FONT_DISPLAY}`),
      document.fonts.load(`400 40px ${SLIDE_FONT_TEXT}`),
      document.fonts.load(`600 30px ${SLIDE_FONT_TEXT}`),
    ]);
  } catch {
    // Canvas falls back to the stack's system faces.
  }
}

function drawBody(c: Ctx, slide: RecapSlide, footerTop: number, assets: { cover: ImageBitmap | null; wordmark: HTMLImageElement | null }) {
  const { g } = c;
  switch (slide.kind) {
    case 'intro': {
      if (assets.wordmark) {
        const w = 34 * CQW;
        const h = (w * assets.wordmark.naturalHeight) / Math.max(1, assets.wordmark.naturalWidth);
        g.drawImage(assets.wordmark, PAD_X, c.y, w, h);
      }
      // Centre the text block in the free space, like `margin: auto 0`.
      const probe: Ctx = { g: document.createElement('canvas').getContext('2d') ?? g, y: 0 };
      kicker(probe, slide.kicker);
      gap(probe, 2 * CQH);
      title(probe, slide.title, 12 * CQW);
      gap(probe, 2 * CQH);
      label(probe, slide.hint);
      c.y = PAD_TOP + (footerTop - PAD_TOP - probe.y) / 2;
      kicker(c, slide.kicker);
      gap(c, 2 * CQH);
      title(c, slide.title, 12 * CQW);
      gap(c, 2 * CQH);
      label(c, slide.hint);
      return;
    }
    case 'time': {
      kicker(c, slide.kicker);
      gap(c, 2 * CQH + GAP);
      slide.parts.forEach((p, i) => {
        if (i > 0) gap(c, 1 * CQH);
        const size = 17 * CQW;
        g.textBaseline = 'alphabetic';
        setFont(g, { size, weight: 700, display: true });
        g.fillStyle = C.mauve;
        const base = c.y + size * 0.82;
        g.fillText(p.value, PAD_X, base);
        const vw = g.measureText(p.value).width;
        setFont(g, { size: 5 * CQW });
        g.fillStyle = C.subtext;
        g.fillText(p.label, PAD_X + vw + 3 * CQW, base);
        c.y += size;
      });
      gap(c);
      facts(c, slide.facts);
      if (slide.funFact) {
        const f = slide.funFact;
        const boxPadY = 3 * CQH;
        const boxPadX = 5 * CQW;
        const inner = CONTENT_W - 2 * boxPadX;
        const lines = (s: string, size: number, weight = 400, display = false) => {
          setFont(g, { size, weight, display });
          return Math.min(3, wrapLines(g, s, inner).length);
        };
        const innerH =
          3.6 * CQW * 1.25 +
          0.8 * CQH +
          lines(f.value, 9 * CQW, 700, true) * 9 * CQW * 1.05 +
          0.8 * CQH +
          lines(f.label, 4.2 * CQW) * 4.2 * CQW * 1.25;
        const boxH = innerH + 2 * boxPadY;
        const boxY = footerTop - GAP - boxH;
        g.fillStyle = C.surface0;
        roundRect(g, PAD_X, boxY, CONTENT_W, boxH, 3 * CQW);
        const box: Ctx = { g, y: boxY + boxPadY };
        const x = PAD_X + boxPadX;
        text(box, f.kicker, { size: 3.6 * CQW, color: C.subtext, maxWidth: inner }, x);
        gap(box, 0.8 * CQH);
        text(box, f.value, { size: 9 * CQW, color: C.mauve, weight: 700, display: true, lineHeight: 1.05, maxWidth: inner, maxLines: 3 }, x);
        gap(box, 0.8 * CQH);
        text(box, f.label, { size: 4.2 * CQW, color: C.subtext, maxWidth: inner, maxLines: 3 }, x);
      }
      return;
    }
    case 'calendar': {
      kicker(c, slide.kicker);
      gap(c);
      title(c, slide.title);
      if (slide.since) {
        gap(c);
        label(c, slide.since);
      }
      gap(c, GAP + 3 * CQH);
      const gridW = CONTENT_W * Math.min(1, slide.weeks / 26);
      const cellGap = 0.35 * CQW;
      const cell = (gridW - (slide.weeks - 1) * cellGap) / slide.weeks;
      slide.cells.forEach((level, i) => {
        if (level < 0) return;
        const col = Math.floor(i / 7);
        const row = i % 7;
        g.fillStyle = SLIDE_CALENDAR_LEVELS[level];
        roundRect(g, PAD_X + col * (cell + cellGap), c.y + row * (cell + cellGap), cell, cell, 0.3 * CQW);
      });
      c.y += 7 * cell + 6 * cellGap + 1.2 * CQH;
      setFont(g, { size: 2.6 * CQW });
      g.fillStyle = C.overlay;
      g.textBaseline = 'top';
      slide.months.forEach(m => g.fillText(m.label, PAD_X + (m.column / slide.weeks) * gridW, c.y));
      c.y += 4 * CQW;
      slide.lines.forEach(l => {
        gap(c);
        text(c, l, { size: 4 * CQW, maxLines: 2 });
      });
      return;
    }
    case 'persona': {
      kicker(c, slide.kicker);
      gap(c);
      title(c, slide.title);
      gap(c);
      label(c, slide.body);
      const axisH = 2.8 * CQW * 1.25;
      const chartH = 26 * CQH;
      const chartBottom = footerTop - GAP - axisH - 1 * CQH;
      const barGap = 0.6 * CQW;
      const barW = (CONTENT_W - 23 * barGap) / 24;
      slide.hours.forEach((h, i) => {
        const bh = Math.max(0.02, h) * chartH;
        g.fillStyle = slide.highlight[i] ? C.mauve : C.surface1;
        g.beginPath();
        g.roundRect(PAD_X + i * (barW + barGap), chartBottom - bh, barW, bh, [0.6 * CQW, 0.6 * CQW, 0, 0]);
        g.fill();
      });
      setFont(g, { size: 2.8 * CQW });
      g.fillStyle = C.overlay;
      g.textBaseline = 'top';
      slide.axis.forEach((a, i) => {
        const w = g.measureText(a).width;
        const x = PAD_X + (i / (slide.axis.length - 1)) * (CONTENT_W - w);
        g.fillText(a, x, chartBottom + 1 * CQH);
      });
      return;
    }
    case 'artist': {
      kicker(c, slide.kicker);
      gap(c);
      const d = 40 * CQW;
      const grad = g.createLinearGradient(PAD_X, c.y, PAD_X + d, c.y + d);
      grad.addColorStop(0, C.mauve);
      grad.addColorStop(1, C.blue);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(PAD_X + d / 2, c.y + d / 2, d / 2, 0, Math.PI * 2);
      g.fill();
      setFont(g, { size: 20 * CQW, weight: 700, display: true });
      g.fillStyle = C.base;
      g.textBaseline = 'middle';
      g.textAlign = 'center';
      g.fillText(slide.monogram, PAD_X + d / 2, c.y + d / 2 + 1 * CQW);
      g.textAlign = 'left';
      if (assets.cover) {
        // Cover-fit the artist image into the circle; the monogram stays underneath.
        const img = assets.cover;
        const scale = Math.max(d / img.width, d / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        g.save();
        g.beginPath();
        g.arc(PAD_X + d / 2, c.y + d / 2, d / 2, 0, Math.PI * 2);
        g.clip();
        g.drawImage(img, PAD_X + (d - w) / 2, c.y + (d - h) / 2, w, h);
        g.restore();
      }
      c.y += d;
      gap(c);
      title(c, slide.title, 10 * CQW, C.mauve);
      gap(c);
      facts(c, slide.facts);
      if (slide.list.length > 0) {
        gap(c);
        list(c, slide.list);
      }
      return;
    }
    case 'album': {
      kicker(c, slide.kicker);
      gap(c);
      g.fillStyle = C.surface0;
      g.save();
      g.beginPath();
      g.roundRect(PAD_X, c.y, CONTENT_W, CONTENT_W, 2.4 * CQW);
      g.fill();
      g.clip();
      if (assets.cover) g.drawImage(assets.cover, PAD_X, c.y, CONTENT_W, CONTENT_W);
      g.restore();
      c.y += CONTENT_W;
      gap(c);
      title(c, slide.title);
      gap(c);
      label(c, slide.label);
      return;
    }
    case 'tracks': {
      kicker(c, slide.kicker);
      gap(c);
      title(c, slide.title);
      gap(c);
      label(c, slide.label);
      gap(c);
      list(c, slide.list);
      return;
    }
    case 'genres': {
      kicker(c, slide.kicker);
      gap(c);
      title(c, slide.title);
      gap(c, GAP + 2 * CQH);
      slide.bars.forEach((b, i) => {
        if (i > 0) gap(c, 2.4 * CQH);
        const size = 4.2 * CQW;
        setFont(g, { size });
        g.fillStyle = C.text;
        g.textBaseline = 'top';
        const vw = g.measureText(b.value).width;
        g.fillText(ellipsize(g, b.name, CONTENT_W - vw - 2 * CQW), PAD_X, c.y);
        g.fillText(b.value, W - PAD_X - vw, c.y);
        c.y += size * 1.25 + 1 * CQH;
        g.fillStyle = C.surface0;
        roundRect(g, PAD_X, c.y, CONTENT_W, 2 * CQH, 1 * CQH);
        g.fillStyle = C.mauve;
        roundRect(g, PAD_X, c.y, Math.max(2 * CQH, CONTENT_W * b.fraction), 2 * CQH, 1 * CQH);
        c.y += 2 * CQH;
      });
      gap(c);
      label(c, slide.caption, 3.2 * CQW);
      return;
    }
    case 'discoveries': {
      kicker(c, slide.kicker);
      if (slide.value) {
        gap(c, GAP + 4 * CQH);
        text(c, slide.value, { size: 26 * CQW, color: C.mauve, weight: 700, display: true, lineHeight: 0.95, maxLines: 1 });
        gap(c);
        if (slide.label) label(c, slide.label);
      }
      gap(c);
      facts(c, slide.facts);
      return;
    }
  }
}

export async function renderRecapSlide(slide: RecapSlide): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('canvas 2d unavailable');
  await ensureFonts();
  const [cover, wordmark] = await Promise.all([
    loadCover(slide),
    slide.kind === 'intro' ? loadWordmark(C.mauve).catch(() => null) : Promise.resolve(null),
  ]);
  g.fillStyle = C.base;
  g.fillRect(0, 0, W, H);
  const footerTop = footer(g, slide);
  drawBody({ g, y: PAD_TOP }, slide, footerTop, { cover, wordmark });
  return canvas;
}

export async function renderRecapSlideBlob(slide: RecapSlide): Promise<Blob> {
  const canvas = await renderRecapSlide(slide);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob returned null'))), 'image/png');
  });
}
