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
}

/** Lines and dots this far apart on screen are too dense to read; the paper thins out to every second, fourth, … */
const MIN_SCREEN_GAP = 6;

/** The first multiple of `step` at or after `from`. */
const first = (from: number, step: number) => Math.ceil(from / step) * step;

/** What to draw for this paper in this part of the page. `scale` is screen pixels per page unit. `left` and `right`
 *  clip a notebook's page (a canvas passes the viewport's own edges). */
export function paperMarks(paper: Paper, size: number, view: Viewport, scale: number, left = view.x, right = view.x + view.w): PaperMarks {
  const out: PaperMarks = { rows: [], cols: [], dots: [] };
  if (paper === 'blank' || size <= 0) return out;
  let step = size;
  while (step * scale < MIN_SCREEN_GAP) step *= 2;
  const x0 = Math.max(view.x, left), x1 = Math.min(view.x + view.w, right);
  const y0 = view.y, y1 = view.y + view.h;
  if (x1 <= x0) return out;
  if (paper === 'lines' || paper === 'grid') for (let y = first(y0, step); y <= y1; y += step) out.rows.push(y);
  if (paper === 'grid') for (let x = first(x0, step); x <= x1; x += step) out.cols.push(x);
  if (paper === 'dots') {
    for (let y = first(y0, step); y <= y1; y += step) for (let x = first(x0, step); x <= x1; x += step) out.dots.push(x, y);
  }
  return out;
}

/** In a notebook, the page stays one screen longer than the lowest ink, so there is always paper to write on. */
export function notebookHeight(inkBottom: number, viewHeight: number, size: number): number {
  return Math.max(inkBottom, 0) + Math.max(viewHeight, size * 8);
}
