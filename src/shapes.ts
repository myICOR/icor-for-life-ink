/* The shape converter (Tom, 2026-11-30): a rough line, circle, ellipse, rectangle or triangle becomes a clean one when
 * the pen is held still at the end of the stroke. Recognition is plain geometry on the stroke's points: no model, no
 * network. What comes back is still a stroke (its points along the clean shape), so the file format does not change
 * and undo brings the rough stroke back. Pure. */

import type { Geom } from './geom';
import { geomPts, snapLine } from './geom';

export type ShapeKind = 'line' | 'arrow' | 'circle' | 'ellipse' | 'rectangle' | 'triangle';

/** The shape, its points along it, and since 1.6.0 its geometry, so it can be edited afterwards. */
export interface Recognised { kind: ShapeKind; pts: number[]; geom: Geom }

const made = (kind: ShapeKind, geom: Geom): Recognised => ({ kind, geom, pts: geomPts(geom) });

/** A line with a head drawn at its end in the same stroke (a V, or one barb): the long run to the tip, then short
 *  strokes that go back from it. Generous with the head's size, the most common complaint about arrows. */
function arrowOf(p: P[], diag: number): Recognised | null {
  const c = simplify(p, Math.max(3, 0.05 * diag));
  if (c.length < 3 || c.length > 5) return null;
  const start = c[0] as P, tip = c[1] as P;
  const L = dist(start, tip);
  if (L < 30) return null;
  const back = { x: (start.x - tip.x) / L, y: (start.y - tip.y) / L };
  let barbs = 0;
  for (const q of c.slice(2)) {
    const d = dist(q, tip);
    if (d < 0.08 * L) continue; // drawn back to the tip between two barbs
    if (d > 0.5 * L) return null;
    const cos = ((q.x - tip.x) * back.x + (q.y - tip.y) * back.y) / d;
    if (cos < Math.cos((75 * Math.PI) / 180)) return null; // a barb points back along the line
    barbs++;
  }
  if (!barbs) return null;
  return made('arrow', { t: 'line', p: snapLine(start.x, start.y, tip.x, tip.y), head: 'end' });
}

type P = { x: number; y: number };

const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

function points(flat: number[]): P[] {
  const out: P[] = [];
  for (let i = 0; i + 1 < flat.length; i += 3) out.push({ x: flat[i] ?? 0, y: flat[i + 1] ?? 0 });
  return out;
}

function pathLength(p: P[]): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += dist(p[i - 1] as P, p[i] as P);
  return l;
}

/** Ramer–Douglas–Peucker: the corners of a polyline, within `eps`. */
export function simplify(p: P[], eps: number): P[] {
  if (p.length < 3) return p.slice();
  const a = p[0] as P, b = p[p.length - 1] as P;
  let far = -1, at = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const q = p[i] as P;
    const len = dist(a, b);
    const d = len === 0 ? dist(q, a) : Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / len;
    if (d > far) { far = d; at = i; }
  }
  if (far <= eps) return [a, b];
  return [...simplify(p.slice(0, at + 1), eps).slice(0, -1), ...simplify(p.slice(at), eps)];
}

/** The clean shape a rough stroke stands for, or null when it is not one of them (handwriting stays handwriting). */
export function recognise(flat: number[]): Recognised | null {
  const p = points(flat);
  if (p.length < 4) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of p) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  const w = x1 - x0, h = y1 - y0, diag = Math.hypot(w, h);
  if (diag < 16) return null;
  const len = pathLength(p);
  const first = p[0] as P, last = p[p.length - 1] as P;
  const gap = dist(first, last);

  // a line: nearly as short as the way it took; levelled, upright or diagonal when nearly so (1.6.0)
  if (gap / len > 0.94) return made('line', { t: 'line', p: snapLine(first.x, first.y, last.x, last.y) });
  const arrow = arrowOf(p, diag);
  if (arrow) return arrow;

  // a closed shape: it ends near where it began
  if (gap > Math.max(0.22 * diag, 0.12 * len)) return null;
  const ring = [...p.slice(0, -1), first];
  const corners = simplify(ring, Math.max(3, 0.07 * diag));
  // simplify keeps the start twice (it is the end too); the corners are the rest
  let c = corners.slice(0, -1);
  // a start that sits in the middle of a side is not a corner
  if (c.length >= 4) {
    const a = c[c.length - 1] as P, b = c[0] as P, d = c[1] as P;
    const ang = Math.abs(Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(d.y - b.y, d.x - b.x));
    const turn = Math.min(ang, 2 * Math.PI - ang);
    if (turn < 0.35) c = c.slice(1);
  }

  if (c.length === 3) return made('triangle', { t: 'poly', p: c.flatMap((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10]) });
  if (c.length === 4) {
    // squared up when the sides run nearly along the page, else the four corners as drawn
    const edges = c.map((q, i) => { const r = c[(i + 1) % 4] as P; return Math.atan2(r.y - q.y, r.x - q.x); });
    const square = edges.every((a) => { const m = Math.abs(a) % (Math.PI / 2); return Math.min(m, Math.PI / 2 - m) < 0.26; });
    const box: P[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    return made('rectangle', { t: 'poly', p: (square ? box : c).flatMap((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10]) });
  }

  // round: every point about as far from the middle as the box says
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2, ry = h / 2;
  if (rx < 4 || ry < 4) return null;
  let err = 0;
  for (const q of p) err += Math.abs(Math.hypot((q.x - cx) / rx, (q.y - cy) / ry) - 1);
  if (err / p.length > 0.18) return null;
  if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.15) {
    const r = (rx + ry) / 2;
    return made('circle', { t: 'ellipse', c: [cx, cy], r: [r, r], a: 0 });
  }
  return made('ellipse', { t: 'ellipse', c: [cx, cy], r: [rx, ry], a: 0 });
}
