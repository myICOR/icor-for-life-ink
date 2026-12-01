/* Changing what the lasso holds (1.5.0): resize, rotate, recolour, a new width, a copy. Every change makes new stroke
 * values with the same ids, so one `edit` step in the history can put them back. Pure. */
import type { Box } from './geometry';
import { segDist } from './geometry';
import { newId, roundPts } from './model';
import { geomMoved, geomRotated, geomScaled } from './geom';
import type { Stroke, StrokeColour } from './model';

const map = (s: Stroke, f: (x: number, y: number) => [number, number]): number[] => {
  const out = s.pts.slice();
  for (let i = 0; i < out.length; i += 3) { const [x, y] = f(out[i] ?? 0, out[i + 1] ?? 0); out[i] = x; out[i + 1] = y; }
  return roundPts(out);
};

/** Strokes scaled by k about (ox, oy); the ink grows with them, so a word made bigger stays the same word. */
export function scaled(strokes: Stroke[], ox: number, oy: number, k: number): Stroke[] {
  return strokes.map((s) => ({ ...s, width: Math.round(Math.max(0.5, s.width * k) * 100) / 100, pts: map(s, (x, y) => [ox + (x - ox) * k, oy + (y - oy) * k]), ...(s.geom ? { geom: geomScaled(s.geom, ox, oy, k) } : {}) }));
}

/** Strokes turned by `angle` radians about (cx, cy). */
export function rotated(strokes: Stroke[], cx: number, cy: number, angle: number): Stroke[] {
  const c = Math.cos(angle), sn = Math.sin(angle);
  return strokes.map((s) => ({ ...s, pts: map(s, (x, y) => [cx + (x - cx) * c - (y - cy) * sn, cy + (x - cx) * sn + (y - cy) * c]), ...(s.geom ? { geom: geomRotated(s.geom, cx, cy, angle) } : {}) }));
}

/** Strokes in another colour; a highlight keeps its own colours (it is see-through, a pen colour would not suit). */
export function recoloured(strokes: Stroke[], colour: StrokeColour): Stroke[] {
  return strokes.map((s) => (s.kind === 'highlighter' ? s : { ...s, colour }));
}

/** Strokes in another width; a highlight keeps its own. */
export function rewidthed(strokes: Stroke[], width: number): Stroke[] {
  return strokes.map((s) => (s.kind === 'highlighter' ? s : { ...s, width }));
}

/** Copies of strokes moved by (dx, dy), with new ids. */
export function copies(strokes: Stroke[], dx: number, dy: number): Stroke[] {
  return strokes.map((s) => ({ ...s, id: newId(), pts: map(s, (x, y) => [x + dx, y + dy]), ...(s.geom ? { geom: geomMoved(s.geom, dx, dy) } : {}) }));
}

/** The corner of a box opposite a handle (0 top left, 1 top right, 2 bottom right, 3 bottom left). */
export function oppositeCorner(b: Box, corner: number): { x: number; y: number } {
  return [{ x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }, { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }][corner] ?? { x: b.x, y: b.y };
}

/** The scale a corner drag asks for: how far the pointer is from the opposite corner, against how far the corner was,
 *  kept between a tenth and ten times. */
export function dragScale(b: Box, corner: number, x: number, y: number): number {
  const o = oppositeCorner(b, corner);
  const was = Math.hypot(b.w, b.h) || 1;
  const now = Math.hypot(x - o.x, y - o.y);
  return Math.max(0.1, Math.min(10, now / was));
}

/** A rotation snapped to the nearest 15 degrees when it is within 4 degrees of one, so straight stays easy. */
export function snapAngle(a: number): number {
  const step = Math.PI / 12, near = (4 * Math.PI) / 180;
  const k = Math.round(a / step) * step;
  return Math.abs(a - k) < near ? k : a;
}

/** True when a stroke closes on itself, ending near where it began after going round: a loop drawn around something. */
export function isLoop(pts: number[]): boolean {
  const n = pts.length;
  if (n < 30) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
  for (let i = 0; i < n; i += 3) {
    x0 = Math.min(x0, pts[i] ?? 0); x1 = Math.max(x1, pts[i] ?? 0); y0 = Math.min(y0, pts[i + 1] ?? 0); y1 = Math.max(y1, pts[i + 1] ?? 0);
    if (i) len += Math.hypot((pts[i] ?? 0) - (pts[i - 3] ?? 0), (pts[i + 1] ?? 0) - (pts[i - 2] ?? 0));
  }
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (diag < 30) return false;
  const gap = Math.hypot((pts[0] ?? 0) - (pts[n - 3] ?? 0), (pts[1] ?? 0) - (pts[n - 2] ?? 0));
  return gap < 0.2 * diag && len > 2.2 * diag;
}

/** The loop's points as a polygon [x, y, …] for the lasso. */
export function loopOf(pts: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 3) out.push(pts[i] ?? 0, pts[i + 1] ?? 0);
  return out;
}

/** Which handle of a selection box a point is on: a corner (0 to 3), the rotate handle (4) or none (-1). `r` is the
 *  reach in page units, `lift` how far above the box the rotate handle sits. */
export function handleAt(b: Box, x: number, y: number, r: number, lift: number): number {
  const corners = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  for (let i = 0; i < 4; i++) if (Math.hypot(x - (corners[i]![0] ?? 0), y - (corners[i]![1] ?? 0)) <= r) return i;
  if (Math.hypot(x - (b.x + b.w / 2), y - (b.y - lift)) <= r) return 4;
  return -1;
}

/** True when the point is on a stroke's ink (for a tap that picks one stroke). */
export function onStroke(s: Stroke, x: number, y: number, r: number): boolean {
  const reach = r + s.width / 2;
  const p = s.pts;
  if (p.length === 3) return Math.hypot((p[0] ?? 0) - x, (p[1] ?? 0) - y) <= reach;
  for (let i = 3; i < p.length; i += 3) if (segDist(x, y, p[i - 3] ?? 0, p[i - 2] ?? 0, p[i] ?? 0, p[i + 1] ?? 0) <= reach) return true;
  return false;
}
