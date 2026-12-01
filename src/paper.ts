/* The paper behind the ink: blank, lines, grid or dots, every `size` page units. Given the part of the page in view, it
 * says which lines and dots to draw, so a canvas without edges costs only what is on screen. Pure; the view paints
 * the result in the theme's hairline. */
import type { Paper } from './model';

export interface Viewport { x: number; y: number; w: number; h: number }

export interface PaperMarks {
  /** horizontal lines, as page y */
  rows: number[];
  /** vertical lines, as page x */
  cols: number[];
  /** dots, as flat [x, y, …] */
  dots: number[];
  /** slanted lines, as flat segments [x0, y0, x1, y1, …] (isometric) */
  segs: number[];
  /** the paper's ruled lines of another colour, as segments: a margin, Cornell's cue column and summary line */
  accent: number[];
}

/** What a notebook page adds to the paper: its width and, with pages, a page's height. */
export interface Sheet { width: number; pageH: number | null }

/** The segments of one family of parallel lines, `d` apart, whose normal is (nx, ny), inside a box. */
function family(nx: number, ny: number, d: number, x0: number, y0: number, x1: number, y1: number, out: number[]) {
  const ps = [x0 * nx + y0 * ny, x1 * nx + y0 * ny, x0 * nx + y1 * ny, x1 * nx + y1 * ny];
  const lo = Math.min(...ps), hi = Math.max(...ps);
  const tx = -ny, ty = nx;
  for (let c = Math.ceil(lo / d) * d; c <= hi; c += d) {
    // the line n·p = c, clipped to the box: its points where it crosses the box's sides
    const hits: number[] = [];
    const add = (x: number, y: number) => { if (x >= x0 - 1e-6 && x <= x1 + 1e-6 && y >= y0 - 1e-6 && y <= y1 + 1e-6) hits.push(x, y); };
    if (Math.abs(ny) > 1e-9) { add(x0, (c - nx * x0) / ny); add(x1, (c - nx * x1) / ny); }
    if (Math.abs(nx) > 1e-9) { add((c - ny * y0) / nx, y0); add((c - ny * y1) / nx, y1); }
    if (hits.length < 4) continue;
    // the two hits farthest apart along the line
    let a = 0, b = 2, best = -Infinity;
    for (let i = 0; i < hits.length; i += 2) for (let j = i + 2; j < hits.length; j += 2) {
      const dd = Math.abs(((hits[i] ?? 0) - (hits[j] ?? 0)) * tx + ((hits[i + 1] ?? 0) - (hits[j + 1] ?? 0)) * ty);
      if (dd > best) { best = dd; a = i; b = j; }
    }
    // a line that only touches a corner has no length: nothing to draw
    if (best < 1e-6) continue;
    out.push(hits[a] ?? 0, hits[a + 1] ?? 0, hits[b] ?? 0, hits[b + 1] ?? 0);
  }
}

/** Lines and dots this far apart on screen are too dense to read; the paper thins out to every second, fourth, … */
const MIN_SCREEN_GAP = 6;

/** The first multiple of `step` at or after `from`. */
const first = (from: number, step: number) => Math.ceil(from / step) * step;

/** What to draw for this paper in this part of the page. `scale` is screen pixels per page unit. `left` and `right`
 *  clip a notebook's page (a canvas passes the viewport's own edges). */
export function paperMarks(paper: Paper, size: number, view: Viewport, scale: number, left = view.x, right = view.x + view.w, sheet: Sheet | null = null): PaperMarks {
  const out: PaperMarks = { rows: [], cols: [], dots: [], segs: [], accent: [] };
  if (paper === 'blank' || size <= 0) return out;
  let step = size;
  while (step * scale < MIN_SCREEN_GAP) step *= 2;
  const x0 = Math.max(view.x, left), x1 = Math.min(view.x + view.w, right);
  const y0 = view.y, y1 = view.y + view.h;
  if (x1 <= x0) return out;
  const ruled = paper === 'lines' || paper === 'margin' || paper === 'cornell';
  if (ruled || paper === 'grid') for (let y = first(y0, step); y <= y1; y += step) out.rows.push(y);
  if (paper === 'grid') for (let x = first(x0, step); x <= x1; x += step) out.cols.push(x);
  if (paper === 'dots') {
    for (let y = first(y0, step); y <= y1; y += step) for (let x = first(x0, step); x <= x1; x += step) out.dots.push(x, y);
  }
  // a margin down the left of a notebook page (1.10.0)
  if (paper === 'margin' && sheet) { const mx = Math.round(sheet.width * 0.12); if (mx >= x0 && mx <= x1) out.accent.push(mx, y0, mx, y1); }
  // Cornell: the cue column on the left and, with pages, the summary below the line near each page's foot
  if (paper === 'cornell' && sheet) {
    const cx = Math.round(sheet.width * 0.3);
    if (cx >= x0 && cx <= x1) out.accent.push(cx, y0, cx, y1);
    if (sheet.pageH) for (let k = Math.floor(y0 / sheet.pageH); k * sheet.pageH <= y1; k++) {
      const sy = k * sheet.pageH + Math.round(sheet.pageH * 0.8);
      if (sy >= y0 && sy <= y1) out.accent.push(x0, sy, x1, sy);
    }
  }
  // isometric: upright lines and lines at 30 degrees either way, `step` apart
  if (paper === 'isometric') {
    family(1, 0, step, x0, y0, x1, y1, out.segs);
    family(-0.5, Math.sqrt(3) / 2, step, x0, y0, x1, y1, out.segs);
    family(0.5, Math.sqrt(3) / 2, step, x0, y0, x1, y1, out.segs);
  }
  // music: staves of five lines, a quarter of the spacing apart, one staff every two and a half spacings
  if (paper === 'music') {
    const gap = size / 4, period = size * 2.5;
    for (let s = Math.floor(y0 / period) * period; s <= y1; s += period) {
      for (let k = 0; k < 5; k++) { const y = s + period * 0.35 + k * gap; if (y >= y0 && y <= y1 && (gap * scale >= 2 || k === 2)) out.rows.push(y); }
    }
  }
  return out;
}

/** In a notebook, the page stays one screen longer than the lowest ink, so there is always paper to write on. */
export function notebookHeight(inkBottom: number, viewHeight: number, size: number): number {
  return Math.max(inkBottom, 0) + Math.max(viewHeight, size * 8);
}
