/* Alignment guides (1.11.0): while a selection moves, its edges and middle snap to the edges and middles of the other
 * ink in view, and to the page's middle, when they come within a few pixels, and the line they meet on is shown, as
 * in the best handwriting apps. Pure. */
import type { Box } from './geometry';

export interface Guided { dx: number; dy: number; gx: number | null; gy: number | null }

/** The move (dx, dy) nudged so the moved box lines up with one of `others` (or the given lines `xs`, `ys`) within
 *  `reach`, and the lines it lines up on. */
export function guide(box: Box, dx: number, dy: number, others: Box[], xs: number[], ys: number[], reach: number): Guided {
  const mx = [box.x + dx, box.x + box.w / 2 + dx, box.x + box.w + dx];
  const my = [box.y + dy, box.y + box.h / 2 + dy, box.y + box.h + dy];
  const tx = [...xs], ty = [...ys];
  for (const o of others) { tx.push(o.x, o.x + o.w / 2, o.x + o.w); ty.push(o.y, o.y + o.h / 2, o.y + o.h); }
  let bx = reach, by = reach, gx: number | null = null, gy: number | null = null, cx = 0, cy = 0;
  for (const m of mx) for (const t of tx) { const d = Math.abs(t - m); if (d < bx) { bx = d; gx = t; cx = t - m; } }
  for (const m of my) for (const t of ty) { const d = Math.abs(t - m); if (d < by) { by = d; gy = t; cy = t - m; } }
  return { dx: dx + cx, dy: dy + cy, gx, gy };
}
