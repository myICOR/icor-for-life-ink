/* Pen and pencil ink as a round nib drawn along the line (1.15.1, feedback on the iPad: "still jittering … the more I draw
 * the worse performance gets … fix it for good"). Every pair of neighbouring ink points becomes a short stretch with
 * round ends: a circle at each point, as wide as the pressure there, and the band between the two circles. One fill
 * of all of them is the stroke. A stretch depends on its own two points only, so while the pen moves nothing but the
 * last stretch can change, and ink already drawn cannot move at all; the native ink engines draw a round nib the same
 * way. The outline library is kept for the file only (outline.ts), where a smaller path matters more.
 *
 * Every circle and band is wound the same way round, so filled together (nonzero) they make one shape, with no gaps
 * where the line crosses itself. Pure: it draws into any sink with the path calls, a Path2D on screen. */
import type { Stroke } from './model';
import type { Smoothed } from './smooth';
import { smoothed } from './smooth';

export interface Sink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, from: number, to: number): void;
  closePath(): void;
}

type Source = Pick<Stroke, 'pts' | 'width' | 'pen'> & Partial<Pick<Stroke, 'kind' | 'sm' | 'ps' | 'tilt' | 'shape'>>;

/** Whether a stroke is drawn as a round nib: pen and pencil ink (not the fountain pen, a shape or a highlight). */
export function tracesNib(s: Pick<Stroke, 'kind' | 'shape' | 'geom'>): boolean {
  return !s.shape && !s.geom && (s.kind === undefined || s.kind === 'pen' || s.kind === 'pencil');
}

/** The nib's radius at a point. The pen widens with pressure as it always has (thinning from the pen card); the pencil
 *  hardly does, and broadens up to four times when laid on its side. */
export function radiusAt(s: Pick<Stroke, 'width' | 'kind' | 'ps'>, pressure: number, tilt = 0): number {
  const k = (s.ps ?? 0.5) * 2;
  if (s.kind === 'pencil') {
    if (tilt > 0.02) return Math.max(0.25, s.width * 0.35 * (1 + 3 * tilt) * (0.85 + 0.3 * pressure));
    return Math.max(0.25, s.width * 0.7 * (0.5 - 0.12 * k * (0.5 - pressure)));
  }
  const thin = Math.min(0.95, 0.6 * k);
  return Math.max(0.25, s.width * (0.5 - thin * (0.5 - pressure)));
}

/** The ink points with their radii, [x, y, r] triples, and how many of them are final. */
export function nibPoints(s: Source, last = true): { pts: number[]; fixed: number } {
  const ink: Smoothed = smoothed(s, last);
  const out: number[] = [];
  for (let i = 0; i < ink.pts.length; i += 3) out.push(ink.pts[i] ?? 0, ink.pts[i + 1] ?? 0, radiusAt(s, ink.pts[i + 2] ?? 0.5, ink.tilt?.[i / 3] ?? 0));
  return { pts: out, fixed: ink.fixed };
}

const TAU = Math.PI * 2;

/** Draws the circles of points from..to and the bands between them into the sink. Every point gets its circle: it
 *  rounds the join, and leaving it out where the line hardly turns left notches on the outside of curves. */
export function traceRange(sink: Sink, pts: number[], from: number, to: number): void {
  for (let i = from; i <= to; i++) {
    const x = pts[3 * i] ?? 0, y = pts[3 * i + 1] ?? 0, r = pts[3 * i + 2] ?? 0.5;
    sink.moveTo(x + r, y);
    sink.arc(x, y, r, 0, TAU);
    sink.closePath();
    if (i === from) continue;
    band(sink, pts[3 * i - 3] ?? 0, pts[3 * i - 2] ?? 0, pts[3 * i - 1] ?? 0.5, x, y, r);
  }
}

/** A finished stroke's nib points with those that lie within `tol` of the line between their neighbours (and on their
 *  width) left out: a long, gentle stretch needs few points (1.15.1). The ends stay. */
export function thinned(pts: number[], tol = 0.1): number[] {
  const n = pts.length / 3;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = pts[3 * a] ?? 0, ay = pts[3 * a + 1] ?? 0, ar = pts[3 * a + 2] ?? 0;
    const bx = pts[3 * b] ?? 0, by = pts[3 * b + 1] ?? 0, br = pts[3 * b + 2] ?? 0;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[3 * i] ?? 0, py = pts[3 * i + 1] ?? 0, pr = pts[3 * i + 2] ?? 0;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      const off = Math.hypot(px - ax - t * dx, py - ay - t * dy) + Math.abs(pr - (ar + t * (br - ar)));
      if (off > worst) { worst = off; at = i; }
    }
    if (worst > tol && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[3 * i] ?? 0, pts[3 * i + 1] ?? 0, pts[3 * i + 2] ?? 0);
  return out;
}

/** The band between two circles: the four points where the lines touching both circles meet them, wound the same
 *  way as the circles. Nothing when one circle holds the other. */
function band(sink: Sink, ax: number, ay: number, ar: number, bx: number, by: number, br: number): void {
  const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
  if (d <= Math.abs(ar - br) + 1e-6) return;
  const t = Math.atan2(dy, dx), f = Math.acos((ar - br) / d);
  const p1x = ax + ar * Math.cos(t + f), p1y = ay + ar * Math.sin(t + f);
  const p2x = bx + br * Math.cos(t + f), p2y = by + br * Math.sin(t + f);
  const p3x = bx + br * Math.cos(t - f), p3y = by + br * Math.sin(t - f);
  const p4x = ax + ar * Math.cos(t - f), p4y = ay + ar * Math.sin(t - f);
  // the circles run with growing angles; the band must too (positive area, y pointing down)
  const area = (p1x * p2y - p2x * p1y) + (p2x * p3y - p3x * p2y) + (p3x * p4y - p4x * p3y) + (p4x * p1y - p1x * p4y);
  if (area >= 0) { sink.moveTo(p1x, p1y); sink.lineTo(p2x, p2y); sink.lineTo(p3x, p3y); sink.lineTo(p4x, p4y); }
  else { sink.moveTo(p4x, p4y); sink.lineTo(p3x, p3y); sink.lineTo(p2x, p2y); sink.lineTo(p1x, p1y); }
  sink.closePath();
}

/** How many points one kept stretch of a stroke being drawn holds. */
export const STRETCH = 48;

/** A stroke being drawn, kept in stretches: each finished stretch is a ready path that is never worked out again, and
 *  only the end, from the last finished stretch to the pen, is traced anew each frame. */
export class LiveTrace<P extends Sink> {
  private kept: P[] = [];
  constructor(private make: () => P, private add: (into: P, part: P) => void) {}

  /** The finished stretches so far. */
  get parts(): readonly P[] { return this.kept; }

  /** The finished stretches (each made once, then the same object every time) and the end still being drawn. The
   *  view paints a finished stretch once into a buffer and only the end each frame (1.15.1: refilling the whole stroke
   *  every frame grew slower the longer the stroke). */
  step(s: Source): { kept: readonly P[]; tail: P } {
    const nib = nibPoints(s, false);
    const n = nib.pts.length / 3;
    // a stretch is final when its last point is
    while ((this.kept.length + 1) * STRETCH <= nib.fixed - 1) {
      const k = this.kept.length;
      const part = this.make();
      traceRange(part, nib.pts, k * STRETCH, (k + 1) * STRETCH);
      this.kept.push(part);
    }
    const tail = this.make();
    if (n) traceRange(tail, nib.pts, this.kept.length * STRETCH, n - 1);
    return { kept: this.kept, tail };
  }

  /** The whole stroke as one path, for one fill. */
  path(s: Source): P {
    const { kept, tail } = this.step(s);
    const out = this.make();
    for (const part of kept) this.add(out, part);
    this.add(out, tail);
    return out;
  }
}

/** A sink that writes an SVG path, for tests and for checking. */
export class SvgSink implements Sink {
  d = '';
  moveTo(x: number, y: number) { this.d += `M${x.toFixed(2)},${y.toFixed(2)}`; }
  lineTo(x: number, y: number) { this.d += `L${x.toFixed(2)},${y.toFixed(2)}`; }
  arc(x: number, y: number, r: number) {
    this.d += `A${r.toFixed(2)},${r.toFixed(2)} 0 1 1 ${(x - r).toFixed(2)},${y.toFixed(2)}A${r.toFixed(2)},${r.toFixed(2)} 0 1 1 ${(x + r).toFixed(2)},${y.toFixed(2)}`;
  }
  closePath() { this.d += 'Z'; }
}
