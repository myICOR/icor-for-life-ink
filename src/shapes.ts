/* The shape converter (Tom, 2026-11-30): a rough line, circle, ellipse, rectangle or triangle becomes a clean one when
 * the pen is held still at the end of the stroke. Recognition is plain geometry on the stroke's points: no model, no
 * network. What comes back is still a stroke (its points along the clean shape), so the file format does not change
 * and undo brings the rough stroke back. Pure. */

export type ShapeKind = 'line' | 'circle' | 'ellipse' | 'rectangle' | 'triangle';

export interface Recognised { kind: ShapeKind; pts: number[] }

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

/** Points every `step` units along a polyline, as flat [x, y, pressure, …] with an even pressure. */
function sample(corners: P[], step: number, closed: boolean): number[] {
  const ring = closed ? [...corners, corners[0] as P] : corners;
  const out: number[] = [];
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1] as P, b = ring[i] as P;
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, 0.5);
  }
  const last = ring[ring.length - 1] as P;
  out.push(last.x, last.y, 0.5);
  return out.map((v, i) => (i % 3 === 2 ? v : Math.round(v * 10) / 10));
}

function ellipsePts(cx: number, cy: number, rx: number, ry: number, step: number): number[] {
  const n = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / step));
  const out: number[] = [];
  for (let k = 0; k <= n; k++) {
    const t = (k / n) * Math.PI * 2;
    out.push(Math.round((cx + rx * Math.cos(t)) * 10) / 10, Math.round((cy + ry * Math.sin(t)) * 10) / 10, 0.5);
  }
  return out;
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
  const step = 4;

  // a line: nearly as short as the way it took
  if (gap / len > 0.94) return { kind: 'line', pts: sample([first, last], step, false) };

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

  if (c.length === 3) return { kind: 'triangle', pts: sample(c, step, true) };
  if (c.length === 4) {
    // squared up when the sides run nearly along the page, else the four corners as drawn
    const edges = c.map((q, i) => { const r = c[(i + 1) % 4] as P; return Math.atan2(r.y - q.y, r.x - q.x); });
    const square = edges.every((a) => { const m = Math.abs(a) % (Math.PI / 2); return Math.min(m, Math.PI / 2 - m) < 0.26; });
    const box: P[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    return { kind: 'rectangle', pts: sample(square ? box : c, step, true) };
  }

  // round: every point about as far from the middle as the box says
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2, ry = h / 2;
  if (rx < 4 || ry < 4) return null;
  let err = 0;
  for (const q of p) err += Math.abs(Math.hypot((q.x - cx) / rx, (q.y - cy) / ry) - 1);
  if (err / p.length > 0.18) return null;
  if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.15) {
    const r = (rx + ry) / 2;
    return { kind: 'circle', pts: ellipsePts(cx, cy, r, r, step) };
  }
  return { kind: 'ellipse', pts: ellipsePts(cx, cy, rx, ry, step) };
}
