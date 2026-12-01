/* Geometry on strokes: bounds, the eraser's hit test, the lasso's selection, a move. Pure. */
import type { Stroke } from './model';
import { geomMoved } from './geom';

export interface Box { x: number; y: number; w: number; h: number }

/** The box around a stroke's points, grown by half its width so the ink itself is inside. */
/** How far a stroke's ink reaches from its line: half its width, and up to four times that where a pencil lies flat
 *  (1.14.0), so a broad shading is selected, erased and redrawn as far as it shows. */
export function halfWidth(s: Pick<Stroke, 'width' | 'tilt' | 'shape'>): number {
  const t = s.tilt?.length && !s.shape ? Math.max(...s.tilt) : 0;
  return (s.width / 2) * (1 + 3 * t);
}

export function strokeBox(s: Stroke): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < s.pts.length; i += 3) {
    const x = s.pts[i] ?? 0, y = s.pts[i + 1] ?? 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const r = halfWidth(s) + 1;
  return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
}

/** The box around many strokes, or null when there are none. */
export function unionBox(strokes: Stroke[]): Box | null {
  if (!strokes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const b = strokeBox(s);
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function boxesMeet(a: Box, b: Box): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function inBox(b: Box, x: number, y: number): boolean {
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

/** Distance from a point to the segment a–b. */
export function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** True when the eraser, a circle of radius r at (x, y), touches the stroke's ink. */
export function hitsStroke(s: Stroke, x: number, y: number, r: number): boolean {
  const reach = r + halfWidth(s);
  const b = strokeBox(s);
  if (!boxesMeet(b, { x: x - reach, y: y - reach, w: 2 * reach, h: 2 * reach })) return false;
  const p = s.pts;
  if (p.length === 3) return Math.hypot((p[0] ?? 0) - x, (p[1] ?? 0) - y) <= reach;
  for (let i = 3; i < p.length; i += 3) {
    if (segDist(x, y, p[i - 3] ?? 0, p[i - 2] ?? 0, p[i] ?? 0, p[i + 1] ?? 0) <= reach) return true;
  }
  return false;
}

/** Point in polygon (even-odd); the polygon is flat [x, y, x, y, …]. */
export function inPolygon(poly: number[], x: number, y: number): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i] ?? 0, yi = poly[2 * i + 1] ?? 0, xj = poly[2 * j] ?? 0, yj = poly[2 * j + 1] ?? 0;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The strokes the lasso holds: those with at least half their points inside the loop. */
export function lassoSelect(strokes: Stroke[], loop: number[]): string[] {
  if (loop.length < 6) return [];
  const out: string[] = [];
  for (const s of strokes) {
    let inside = 0;
    const n = s.pts.length / 3;
    for (let i = 0; i < s.pts.length; i += 3) if (inPolygon(loop, s.pts[i] ?? 0, s.pts[i + 1] ?? 0)) inside++;
    if (inside * 2 >= n) out.push(s.id);
  }
  return out;
}

/** A stroke moved by (dx, dy), as a new stroke. */
export function moved(s: Stroke, dx: number, dy: number): Stroke {
  const out: Stroke = { ...s, pts: s.pts.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) };
  if (s.geom) out.geom = geomMoved(s.geom, dx, dy);
  return out;
}
