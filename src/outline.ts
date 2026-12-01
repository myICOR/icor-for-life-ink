/* A stroke's ink as an outline: the pen points become a filled shape whose width follows the pressure (perfect-freehand,
 * MIT, by Steve Ruiz). The same SVG path string draws the stroke in the view (as a Path2D) and in the file (as a
 * <path>), so what you see is what is saved. Pure. */
import { getStroke } from 'perfect-freehand';
import type { Stroke } from './model';
import { drawnAsLine } from './model';
import { geomPath } from './geom';
import { simplify } from './shapes';

type Shape = Pick<Stroke, 'width' | 'pen' | 'pts'> & Partial<Pick<Stroke, 'kind' | 'shape' | 'geom' | 'ps' | 'sm' | 'nib' | 'tilt'>>;

/** Each ink type's feel. A pen's pressure is real; a mouse's or finger's is simulated from its speed. A clean shape is
 *  an even line with sharp corners. */
function options(s: Shape, last: boolean) {
  const simulatePressure = !s.pen;
  if (s.shape) return { size: s.width, thinning: 0, smoothing: 0.2, streamline: 0, simulatePressure: false, last };
  // the pen card's pressure (twice the pen's own thinning at most, none at 0) and smoothing (1.7.0)
  const k = (s.ps ?? 0.5) * 2;
  const smooth = (base: number, lo: number, hi: number) => (s.sm === undefined ? base : lo + (hi - lo) * s.sm);
  if (s.kind === 'pencil') {
    // graphite: a thin, even line that hardly swells with pressure (its look is the grain and the tone, which darkens)
    return { size: s.width * 0.7, thinning: 0.12 * k, smoothing: smooth(0.6, 0.3, 0.9), streamline: smooth(0.3, 0.1, 0.7), simulatePressure, last };
  }
  return { size: s.width, thinning: Math.min(0.95, (s.pen ? 0.6 : 0.5) * k), smoothing: smooth(0.5, 0.25, 0.85), streamline: smooth(s.pen ? 0.35 : 0.5, 0.1, 0.75), simulatePressure, last };
}

/** Ink, a fountain pen with a broad nib (1.1.1, Tom on the iPad: "always the same style"): the width follows the
 *  direction of the stroke, thick across the nib and a hairline along it, like calligraphy, and grows with pressure;
 *  the ends taper. Its own outline, because perfect-freehand's width follows pressure only. */
export function nibOutline(s: Pick<Stroke, 'width' | 'pen' | 'pts'> & Partial<Pick<Stroke, 'nib' | 'ps'>>, last = true): number[][] {
  // the broad nib's angle, fixed for the stroke: -45 degrees as a right hand holds a fountain pen (a stroke up and to
  // the right is a hairline, one down and to the right at its broadest); the pen card sets it (1.7.0)
  const NIB = ((s.nib ?? -45) * Math.PI) / 180;
  const press = (s.ps ?? 0.5) * 2;
  const raw: number[][] = [];
  for (let i = 0; i < s.pts.length; i += 3) raw.push([s.pts[i] ?? 0, s.pts[i + 1] ?? 0, s.pen ? s.pts[i + 2] ?? 0.5 : 0.5]);
  // follow the hand a little behind it, and drop points closer than half a unit, so the edge stays smooth
  const q: number[][] = [];
  for (const p of raw) {
    const prev = q[q.length - 1];
    if (!prev) { q.push(p.slice()); continue; }
    const x = prev[0]! + (p[0]! - prev[0]!) * 0.6, y = prev[1]! + (p[1]! - prev[1]!) * 0.6;
    if (Math.hypot(x - prev[0]!, y - prev[1]!) < 0.5) continue;
    q.push([x, y, p[2]!]);
  }
  if (last && raw.length > 1) q.push(raw[raw.length - 1]!.slice());
  const n = q.length;
  const broad = s.width * 2.2, hair = Math.max(0.6, s.width * 0.16);
  const dx = Math.cos(NIB), dy = Math.sin(NIB);
  if (n < 2) {
    const [x, y] = q[0] ?? [0, 0];
    const r = broad / 2;
    return [[x! - dx * r, y! - dy * r], [x! + dx * r, y! + dy * r], [x! + dx * r + 0.5, y! + dy * r + 0.5], [x! - dx * r + 0.5, y! - dy * r + 0.5]];
  }
  const left: number[][] = [], right: number[][] = [], widths: number[] = [], normals: number[][] = [];
  for (let i = 0; i < n; i++) {
    // the direction over a few points, so a wobble of the hand does not wobble the edge
    const a = q[Math.max(0, i - 2)]!, b = q[Math.min(n - 1, i + 2)]!;
    let tx = b[0]! - a[0]!, ty = b[1]! - a[1]!;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    // across the nib: |t × nib| is 1 when the stroke runs across the nib, 0 when along it
    const across = Math.abs(tx * dy - ty * dx);
    // as before 1.7.0 at the pen's own pressure (0.55 to 1.25); the pen card widens or narrows that range
    const pressure = 0.9 + 0.7 * ((q[i]![2] ?? 0.5) - 0.5) * press;
    const taper = Math.min(1, (i + 1) / 4, last ? (n - i) / 4 : 1);
    widths.push(Math.max(hair, (hair + (broad - hair) * across) * pressure * taper) / 2);
    normals.push([-ty, tx]);
  }
  // the width eases from point to point, as ink does, instead of jumping where the stroke turns
  for (let i = 0; i < n; i++) {
    const w = ((widths[i - 1] ?? widths[i]!) + 2 * widths[i]! + (widths[i + 1] ?? widths[i]!)) / 4;
    const [nx, ny] = normals[i]!;
    left.push([q[i]![0]! + nx! * w, q[i]![1]! + ny! * w]);
    right.push([q[i]![0]! - nx! * w, q[i]![1]! - ny! * w]);
  }
  return [...left, ...right.reverse()];
}

/** The outline polygon of a stroke's points, as [x, y] pairs. `last` is false while the pen is still down. `slim`
 *  drops the points that add nothing, for the file only (1.13.1, Tom: "while drawing the lines jitters, like if it's
 *  recalculating it's shape even if it's already drawn"): slimming looks at the whole stroke, so as it grows a slimmed
 *  outline keeps choosing other points and ink already drawn shifts. On screen the full outline never moves. */
export function outlinePoints(s: Shape, last = true, slim = false): number[][] {
  const keep = (pts: number[][]) => (slim ? lean(pts) : pts);
  if (s.kind === 'ink' && !s.shape) return keep(nibOutline(s, last));
  if (s.kind === 'pencil' && !s.shape && s.tilt?.some((t) => t > 0.02)) return keep(shadedPencil(s, last));
  const input: number[][] = [];
  for (let i = 0; i < s.pts.length; i += 3) input.push([s.pts[i] ?? 0, s.pts[i + 1] ?? 0, s.pts[i + 2] ?? 0.5]);
  return keep(getStroke(input, options(s, last)));
}

/** A pencil laid on its side (1.14.0): the line broadens with the tilt at each point, up to four times, and swells a
 *  little with pressure. perfect-freehand's width follows its pressure input exactly when thinning is 1, so each point's
 *  width goes in as that input, against the broadest point's. */
function shadedPencil(s: Shape, last: boolean): number[][] {
  const tilt = s.tilt ?? [];
  const n = s.pts.length / 3;
  const f: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = tilt[i] ?? tilt[tilt.length - 1] ?? 0;
    f.push((1 + 3 * t) * (0.85 + 0.3 * (s.pts[3 * i + 2] ?? 0.5)));
  }
  // against the broadest a point can be, never the broadest so far: perfect-freehand spaces its points by size x
  // smoothing, so a scale that grew while writing would redraw the line behind the tip (the 1.13.1 jitter)
  const top = 4 * 1.15;
  const input: number[][] = [];
  for (let i = 0; i < n; i++) input.push([s.pts[3 * i] ?? 0, s.pts[3 * i + 1] ?? 0, (f[i] ?? 1) / top]);
  const smooth = (base: number, lo: number, hi: number) => (s.sm === undefined ? base : lo + (hi - lo) * s.sm);
  // radius = size x input: the pencil's usual radius (0.35 of its width) times each point's broadening
  return getStroke(input, { size: s.width * 0.35 * top, thinning: 1, smoothing: smooth(0.6, 0.3, 0.9) * (0.7 / (0.35 * top)), streamline: smooth(0.3, 0.1, 0.7), simulatePressure: false, easing: (p: number) => p, last });
}

/** How far a leaner outline may stray from the full one, in page units: a fifth of a pixel at 1:1. */
const LEAN = 0.2;

/** The outline with the points that add nothing dropped (1.2.1): perfect-freehand gives about ten outline points per
 *  pen point, and a page of handwriting came to 600 KB of outline that Sync carried again after every stroke. Within
 *  LEAN of the full outline, about a third of the points. */
function lean(points: number[][]): number[][] {
  if (points.length < 8) return points;
  return simplify(points.map(([x, y]) => ({ x: x ?? 0, y: y ?? 0 })), LEAN).map((p) => [p.x, p.y]);
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A closed SVG path through the outline, with quadratic curves between midpoints (the smooth way to draw it). After
 *  the first curve, each midpoint is written relative to the one before (`t`), in exact tenths, so the numbers stay
 *  short. */
export function pathFromOutline(points: number[][]): string {
  const n = points.length;
  if (n === 0) return '';
  const tenth = (v: number | undefined) => Math.round((v ?? 0) * 10);
  const num = (t: number) => String(t / 10);
  if (n < 3) {
    const [x, y] = points[0] ?? [0, 0];
    return `M${num(tenth(x))},${num(tenth(y))}Z`;
  }
  const at = (i: number) => points[i % n] ?? [0, 0];
  const p0 = at(0), p1 = at(1), p2 = at(2);
  let px = tenth(((p1[0] ?? 0) + (p2[0] ?? 0)) / 2), py = tenth(((p1[1] ?? 0) + (p2[1] ?? 0)) / 2);
  let d = `M${num(tenth(p0[0]))},${num(tenth(p0[1]))}Q${num(tenth(p1[0]))},${num(tenth(p1[1]))} ${num(px)},${num(py)}t`;
  for (let i = 2; i < n - 1; i++) {
    const a = at(i), b = at(i + 1);
    const x = tenth(((a[0] ?? 0) + (b[0] ?? 0)) / 2), y = tenth(((a[1] ?? 0) + (b[1] ?? 0)) / 2);
    const dy = num(y - py);
    d += `${num(x - px)}${dy.startsWith('-') ? '' : ','}${dy} `;
    px = x; py = y;
  }
  return d.trimEnd() + 'Z';
}

export function strokePath(s: Shape, last = true, slim = false): string {
  return pathFromOutline(outlinePoints(s, last, slim));
}

/** A clean shape's line itself (its centre), drawn as an even stroke of its width rather than as an outline, so a
 *  circle stays round and a corner stays sharp at any zoom. */
export function centerline(s: Pick<Stroke, 'pts'>): string {
  const p = s.pts;
  let d = '';
  for (let i = 0; i + 1 < p.length; i += 3) d += `${i === 0 ? 'M' : 'L'}${r1(p[i] ?? 0)},${r1(p[i + 1] ?? 0)}`;
  return d;
}

/** The path that draws a stroke: the outline of freehand ink, or the line of a clean shape or a highlight. */
export function drawPath(s: Shape, last = true): string {
  if (s.geom) return geomPath(s.geom, s.width);
  return drawnAsLine(s) ? centerline(s) : strokePath(s, last);
}
