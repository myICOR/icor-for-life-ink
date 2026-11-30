/* A stroke's ink as an outline: the pen points become a filled shape whose width follows the pressure (perfect-freehand,
 * MIT, by Steve Ruiz). The same SVG path string draws the stroke in the view (as a Path2D) and in the file (as a
 * <path>), so what you see is what is saved. Pure. */
import { getStroke } from 'perfect-freehand';
import type { Stroke } from './model';

type Shape = Pick<Stroke, 'width' | 'pen' | 'pts'> & Partial<Pick<Stroke, 'kind' | 'shape'>>;

/** Each ink type's feel. A pen's pressure is real; a mouse's or finger's is simulated from its speed. A clean shape is
 *  an even line with sharp corners. */
function options(s: Shape, last: boolean) {
  const simulatePressure = !s.pen;
  if (s.shape) return { size: s.width, thinning: 0, smoothing: 0.2, streamline: 0, simulatePressure: false, last };
  if (s.kind === 'pencil') {
    // graphite: thinner, barely swells with pressure, follows the hand closely
    return { size: s.width * 0.8, thinning: 0.3, smoothing: 0.6, streamline: 0.3, simulatePressure, last };
  }
  if (s.kind === 'ink') {
    // a fountain pen: thin to thick with pressure, the start and the end taper to a point
    return { size: s.width * 1.15, thinning: 0.85, smoothing: 0.62, streamline: 0.4, simulatePressure, last,
      start: { taper: s.width * 6, cap: true }, end: { taper: s.width * 8, cap: true } };
  }
  return { size: s.width, thinning: s.pen ? 0.6 : 0.5, smoothing: 0.5, streamline: s.pen ? 0.35 : 0.5, simulatePressure, last };
}

/** The outline polygon of a stroke's points, as [x, y] pairs. `last` is false while the pen is still down. */
export function outlinePoints(s: Shape, last = true): number[][] {
  const input: number[][] = [];
  for (let i = 0; i < s.pts.length; i += 3) input.push([s.pts[i] ?? 0, s.pts[i + 1] ?? 0, s.pts[i + 2] ?? 0.5]);
  return getStroke(input, options(s, last));
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A closed SVG path through the outline, with quadratic curves between midpoints (the smooth way to draw it). */
export function pathFromOutline(points: number[][]): string {
  const n = points.length;
  if (n === 0) return '';
  if (n < 3) {
    const [x, y] = points[0] ?? [0, 0];
    return `M${r1(x ?? 0)},${r1(y ?? 0)}Z`;
  }
  const at = (i: number) => points[i % n] ?? [0, 0];
  const p0 = at(0), p1 = at(1);
  let d = `M${r1(p0[0] ?? 0)},${r1(p0[1] ?? 0)}Q${r1(p1[0] ?? 0)},${r1(p1[1] ?? 0)} ${r1(((p1[0] ?? 0) + (at(2)[0] ?? 0)) / 2)},${r1(((p1[1] ?? 0) + (at(2)[1] ?? 0)) / 2)}T`;
  for (let i = 2; i < n - 1; i++) {
    const a = at(i), b = at(i + 1);
    d += `${r1(((a[0] ?? 0) + (b[0] ?? 0)) / 2)},${r1(((a[1] ?? 0) + (b[1] ?? 0)) / 2)} `;
  }
  return d.trimEnd() + 'Z';
}

export function strokePath(s: Shape, last = true): string {
  return pathFromOutline(outlinePoints(s, last));
}

/** A clean shape's line itself (its centre), drawn as an even stroke of its width rather than as an outline, so a
 *  circle stays round and a corner stays sharp at any zoom. */
export function centerline(s: Pick<Stroke, 'pts'>): string {
  const p = s.pts;
  let d = '';
  for (let i = 0; i + 1 < p.length; i += 3) d += `${i === 0 ? 'M' : 'L'}${r1(p[i] ?? 0)},${r1(p[i + 1] ?? 0)}`;
  return d;
}

/** The path that draws a stroke: the outline of freehand ink, or the line of a clean shape. */
export function drawPath(s: Shape, last = true): string {
  return s.shape ? centerline(s) : strokePath(s, last);
}
