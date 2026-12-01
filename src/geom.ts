/* A clean shape as geometry (1.6.0): a line (with an arrowhead or not), a polygon or an ellipse. The stroke keeps its
 * points too (sampled along the shape), so a file read by an older Ink, the eraser and the lasso all work as before;
 * the geometry is what makes the shape editable: drag a corner, an end or a side and the shape changes, edges
 * straight. Pure. */

export type Geom =
  | { t: 'line'; p: number[]; head?: 'end' }
  | { t: 'poly'; p: number[] }
  | { t: 'ellipse'; c: number[]; r: number[]; a: number };

const r1 = (v: number) => Math.round(v * 10) / 10;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A shape's geometry from anything a file holds, or undefined when it is not one. */
export function normaliseGeom(raw: unknown): Geom | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const g = raw as Record<string, unknown>;
  const nums = (v: unknown): number[] | null => (Array.isArray(v) && v.every(fin) ? v : null);
  if (g.t === 'line') { const p = nums(g.p); if (p && p.length === 4) return g.head === 'end' ? { t: 'line', p, head: 'end' } : { t: 'line', p }; }
  if (g.t === 'poly') { const p = nums(g.p); if (p && p.length >= 6 && p.length % 2 === 0) return { t: 'poly', p }; }
  if (g.t === 'ellipse') { const c = nums(g.c), r = nums(g.r); if (c && r && c.length === 2 && r.length === 2 && fin(g.a)) return { t: 'ellipse', c, r, a: g.a }; }
  return undefined;
}

export const closed = (g: Geom): boolean => g.t !== 'line';

/** The points along a shape, every `step` units, as a stroke's flat [x, y, pressure, …]. */
export function geomPts(g: Geom, step = 4): number[] {
  const out: number[] = [];
  const seg = (ax: number, ay: number, bx: number, by: number, last: boolean) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 0; k < n; k++) out.push(r1(ax + ((bx - ax) * k) / n), r1(ay + ((by - ay) * k) / n), 0.5);
    if (last) out.push(r1(bx), r1(by), 0.5);
  };
  if (g.t === 'line') { seg(g.p[0] ?? 0, g.p[1] ?? 0, g.p[2] ?? 0, g.p[3] ?? 0, true); return out; }
  if (g.t === 'poly') {
    const n = g.p.length / 2;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; seg(g.p[2 * i] ?? 0, g.p[2 * i + 1] ?? 0, g.p[2 * j] ?? 0, g.p[2 * j + 1] ?? 0, i === n - 1); }
    return out;
  }
  const [cx = 0, cy = 0] = g.c, [rx = 0, ry = 0] = g.r;
  const n = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / step));
  const ca = Math.cos(g.a), sa = Math.sin(g.a);
  for (let k = 0; k <= n; k++) {
    const t = (k / n) * Math.PI * 2, x = rx * Math.cos(t), y = ry * Math.sin(t);
    out.push(r1(cx + x * ca - y * sa), r1(cy + x * sa + y * ca), 0.5);
  }
  return out;
}

/** The arrowhead's two barbs at the end of a line, sized to the line and the pen. */
export function arrowBarbs(p: number[], width: number): number[] {
  const [ax = 0, ay = 0, bx = 0, by = 0] = p;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const h = Math.min(0.35 * len, Math.max(10, width * 4.5));
  const ux = (ax - bx) / len, uy = (ay - by) / len, a = (28 * Math.PI) / 180;
  const rot = (s: number) => [bx + h * (ux * Math.cos(s * a) - uy * Math.sin(s * a)), by + h * (ux * Math.sin(s * a) + uy * Math.cos(s * a))];
  return [...rot(1), ...rot(-1)];
}

/** The SVG path that draws a shape: its outline, and an arrowhead as two short lines from the tip. */
export function geomPath(g: Geom, width: number): string {
  if (g.t === 'line') {
    const [ax = 0, ay = 0, bx = 0, by = 0] = g.p;
    let d = `M${r1(ax)},${r1(ay)}L${r1(bx)},${r1(by)}`;
    if (g.head === 'end') { const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = arrowBarbs(g.p, width); d += `M${r1(x1)},${r1(y1)}L${r1(bx)},${r1(by)}L${r1(x2)},${r1(y2)}`; }
    return d;
  }
  if (g.t === 'poly') {
    let d = '';
    for (let i = 0; i < g.p.length; i += 2) d += `${i ? 'L' : 'M'}${r1(g.p[i] ?? 0)},${r1(g.p[i + 1] ?? 0)}`;
    return d + 'Z';
  }
  const [cx = 0, cy = 0] = g.c, [rx = 0, ry = 0] = g.r;
  const deg = r1((g.a * 180) / Math.PI);
  const ca = Math.cos(g.a), sa = Math.sin(g.a);
  const x0 = cx + rx * ca, y0 = cy + rx * sa, x1 = cx - rx * ca, y1 = cy - rx * sa;
  return `M${r1(x0)},${r1(y0)}A${r1(rx)},${r1(ry)} ${deg} 1 1 ${r1(x1)},${r1(y1)}A${r1(rx)},${r1(ry)} ${deg} 1 1 ${r1(x0)},${r1(y0)}Z`;
}

/** The handles of a shape: a line's two ends, a polygon's corners, an ellipse's four sides (right, bottom, left,
 *  top). Flat [x, y, …]. */
export function vertices(g: Geom): number[] {
  if (g.t !== 'ellipse') return g.p.slice();
  const [cx = 0, cy = 0] = g.c, [rx = 0, ry = 0] = g.r;
  const ca = Math.cos(g.a), sa = Math.sin(g.a);
  return [cx + rx * ca, cy + rx * sa, cx - ry * sa, cy + ry * ca, cx - rx * ca, cy - rx * sa, cx + ry * sa, cy - ry * ca];
}

/** Which handle a point is on, within r, or -1. */
export function vertexAt(g: Geom, x: number, y: number, r: number): number {
  const v = vertices(g);
  let best = -1, bd = r;
  for (let i = 0; i < v.length; i += 2) { const d = Math.hypot((v[i] ?? 0) - x, (v[i + 1] ?? 0) - y); if (d <= bd) { bd = d; best = i / 2; } }
  return best;
}

/** The shape with one handle dragged to (x, y): a corner or an end goes there; an ellipse's side sets that radius. */
export function moveVertex(g: Geom, i: number, x: number, y: number): Geom {
  if (g.t !== 'ellipse') { const p = g.p.slice(); p[2 * i] = r1(x); p[2 * i + 1] = r1(y); return { ...g, p }; }
  const [cx = 0, cy = 0] = g.c;
  const ca = Math.cos(g.a), sa = Math.sin(g.a);
  // the point in the ellipse's own frame
  const lx = (x - cx) * ca + (y - cy) * sa, ly = -(x - cx) * sa + (y - cy) * ca;
  const r = g.r.slice();
  if (i % 2 === 0) r[0] = r1(Math.max(2, Math.abs(lx))); else r[1] = r1(Math.max(2, Math.abs(ly)));
  return { ...g, r };
}

/** A shape moved, scaled about (ox, oy) by k, or turned about (cx, cy). */
export function geomMoved(g: Geom, dx: number, dy: number): Geom {
  if (g.t === 'ellipse') return { ...g, c: [r1((g.c[0] ?? 0) + dx), r1((g.c[1] ?? 0) + dy)] };
  return { ...g, p: g.p.map((v, i) => r1(v + (i % 2 ? dy : dx))) };
}
export function geomScaled(g: Geom, ox: number, oy: number, k: number): Geom {
  const f = (v: number, i: number) => r1((i % 2 ? oy : ox) + (v - (i % 2 ? oy : ox)) * k);
  if (g.t === 'ellipse') return { ...g, c: g.c.map(f), r: g.r.map((v) => r1(v * k)) };
  return { ...g, p: g.p.map(f) };
}
export function geomRotated(g: Geom, cx: number, cy: number, angle: number): Geom {
  const c = Math.cos(angle), s = Math.sin(angle);
  const turn = (pts: number[]) => { const out: number[] = []; for (let i = 0; i < pts.length; i += 2) { const x = (pts[i] ?? 0) - cx, y = (pts[i + 1] ?? 0) - cy; out.push(r1(cx + x * c - y * s), r1(cy + x * s + y * c)); } return out; };
  if (g.t === 'ellipse') return { ...g, c: turn(g.c), a: g.a + angle };
  return { ...g, p: turn(g.p) };
}

/** An angle snapped to the nearest 45 degrees when it is within `deg` degrees of one. */
export function snap45(angle: number, deg = 5): number {
  const step = Math.PI / 4, k = Math.round(angle / step) * step;
  return Math.abs(angle - k) <= (deg * Math.PI) / 180 ? k : angle;
}

/** A line from (ax, ay) towards (bx, by) at the same length, levelled, upright or diagonal when nearly so. */
export function snapLine(ax: number, ay: number, bx: number, by: number): number[] {
  const len = Math.hypot(bx - ax, by - ay);
  const a = snap45(Math.atan2(by - ay, bx - ax));
  return [r1(ax), r1(ay), r1(ax + len * Math.cos(a)), r1(ay + len * Math.sin(a))];
}

/** The points a shape can snap to on the paper (1.15.4): a square grid (grid and dot paper), or the meeting points of
 *  isometric paper's three line families, which lie `step` apart across and step/√3 apart down, every other row
 *  shifted by half. */
export interface Lattice { iso: boolean; step: number }

export function latticeOf(paper: string, size: number): Lattice | null {
  if (paper === 'grid' || paper === 'dots') return { iso: false, step: size };
  if (paper === 'isometric') return { iso: true, step: size };
  return null;
}

/** The lattice point nearest (x, y). */
export function latticePoint(x: number, y: number, l: Lattice): [number, number] {
  const s = l.step;
  if (!l.iso) return [Math.round(x / s) * s, Math.round(y / s) * s];
  // x = i·s, y = m·s/√3, with i and m both even or both odd (where the upright line and both slants cross)
  const h = s / Math.sqrt(3);
  let best: [number, number] = [x, y], bd = Infinity;
  const i0 = Math.round(x / s);
  for (let i = i0 - 1; i <= i0 + 1; i++) {
    const m0 = Math.round((y / h - i) / 2) * 2 + i;
    for (const m of [m0 - 2, m0, m0 + 2]) {
      const px = i * s, py = m * h, d = Math.hypot(px - x, py - y);
      if (d < bd) { bd = d; best = [px, py]; }
    }
  }
  return best;
}

/** A point pulled to the nearest of `targets` [x, y, …] within `reach`, else to the paper within `gridReach` (a square
 *  grid pulls each axis to its nearest line; isometric paper pulls to its nearest meeting point), else left where it
 *  is. A bare number is a square grid of that step. */
export function snapPoint(x: number, y: number, targets: number[], reach: number, step: number | Lattice | null, gridReach: number): [number, number] {
  let best: [number, number] | null = null, bd = reach;
  for (let i = 0; i < targets.length; i += 2) { const d = Math.hypot((targets[i] ?? 0) - x, (targets[i + 1] ?? 0) - y); if (d <= bd) { bd = d; best = [targets[i] ?? 0, targets[i + 1] ?? 0]; } }
  if (best) return best;
  const l = typeof step === 'number' ? { iso: false, step } : step;
  if (l && l.step > 0) {
    const [gx, gy] = latticePoint(x, y, l);
    if (l.iso) return Math.hypot(gx - x, gy - y) <= gridReach ? [gx, gy] : [x, y];
    return [Math.abs(gx - x) <= gridReach ? gx : x, Math.abs(gy - y) <= gridReach ? gy : y];
  }
  return [x, y];
}

/** Moving shapes by (dx, dy) (1.15.4, Tom: "in isometric, rearranging shapes doesn't snap to isometric intersection
 *  points"): the move nudged so the corner that lands nearest a paper point lands on it, when within `reach`; null
 *  when none is close. `corners` are the shapes' corners [x, y, …] before the move. */
export function snapMove(corners: number[], dx: number, dy: number, l: Lattice, reach: number): [number, number] | null {
  let best: [number, number] | null = null, bd = reach;
  for (let i = 0; i < corners.length; i += 2) {
    const x = (corners[i] ?? 0) + dx, y = (corners[i + 1] ?? 0) + dy;
    const [gx, gy] = latticePoint(x, y, l);
    const d = Math.hypot(gx - x, gy - y);
    if (d <= bd) { bd = d; best = [dx + gx - x, dy + gy - y]; }
  }
  return best;
}

/** A shape with every corner and end snapped (ellipses snap their centre), for a freshly drawn shape. */
export function snapGeom(g: Geom, targets: number[], reach: number, step: number | Lattice | null, gridReach: number): Geom {
  if (g.t === 'ellipse') { const [x, y] = snapPoint(g.c[0] ?? 0, g.c[1] ?? 0, [], 0, step, gridReach); return { ...g, c: [x, y] }; }
  const p: number[] = [];
  for (let i = 0; i < g.p.length; i += 2) p.push(...snapPoint(g.p[i] ?? 0, g.p[i + 1] ?? 0, targets, reach, step, gridReach));
  return { ...g, p };
}

/** True when (x, y) is inside a closed shape (for a tap on a filled shape). */
export function insideGeom(g: Geom, x: number, y: number): boolean {
  if (g.t === 'line') return false;
  if (g.t === 'ellipse') {
    const [cx = 0, cy = 0] = g.c, [rx = 1, ry = 1] = g.r;
    const ca = Math.cos(g.a), sa = Math.sin(g.a);
    const lx = (x - cx) * ca + (y - cy) * sa, ly = -(x - cx) * sa + (y - cy) * ca;
    return (lx / rx) ** 2 + (ly / ry) ** 2 <= 1;
  }
  let inside = false;
  const n = g.p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = g.p[2 * i] ?? 0, yi = g.p[2 * i + 1] ?? 0, xj = g.p[2 * j] ?? 0, yj = g.p[2 * j + 1] ?? 0;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The middle of a shape: a polygon's corners averaged, an ellipse's centre, a line's start (its fixed end). */
export function centreOf(g: Geom): [number, number] {
  if (g.t === 'ellipse') return [g.c[0] ?? 0, g.c[1] ?? 0];
  if (g.t === 'line') return [g.p[0] ?? 0, g.p[1] ?? 0];
  let x = 0, y = 0;
  const n = g.p.length / 2;
  for (let i = 0; i < g.p.length; i += 2) { x += g.p[i] ?? 0; y += g.p[i + 1] ?? 0; }
  return [x / n, y / n];
}

/** A just-snapped shape adjusted while the pen still holds (1.11.0): a line's end follows the pen (levelled when
 *  nearly level, upright or diagonal); any other shape grows or shrinks and turns about its middle, as far as the pen
 *  has moved from where the shape snapped, in 15-degree steps when close to one. */
export function adjustHeld(base: Geom, anchor: [number, number], at: [number, number]): Geom {
  if (base.t === 'line') {
    const [ax = 0, ay = 0] = base.p;
    return { ...base, p: snapLine(ax, ay, at[0], at[1]) };
  }
  const [cx, cy] = centreOf(base);
  const d0 = Math.hypot(anchor[0] - cx, anchor[1] - cy);
  if (d0 < 4) return base;
  const k = Math.max(0.2, Math.min(5, Math.hypot(at[0] - cx, at[1] - cy) / d0));
  let a = Math.atan2(at[1] - cy, at[0] - cx) - Math.atan2(anchor[1] - cy, anchor[0] - cx);
  a = Math.atan2(Math.sin(a), Math.cos(a));
  const step = Math.PI / 12, near = (4 * Math.PI) / 180, snapped = Math.round(a / step) * step;
  if (Math.abs(a - snapped) < near) a = snapped;
  return geomRotated(geomScaled(base, cx, cy, k), cx, cy, a);
}
