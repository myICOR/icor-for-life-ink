/* The eraser that cuts (1.4.0): it takes away only what it touches and leaves the rest of each stroke as pieces, each
 * a stroke of its own with clean round ends, the way the best handwriting apps erase by default. Pure. */
import { halfWidth, segDist } from './geometry';
import type { Stroke } from './model';
import { drawnAsLine } from './model';

/** A stroke's points with none farther apart than `step`, the pressure in between taken from both ends. */
export function densify(pts: number[], step: number): number[] {
  if (pts.length <= 3) return pts.slice();
  const out: number[] = [pts[0] ?? 0, pts[1] ?? 0, pts[2] ?? 0.5];
  for (let i = 3; i < pts.length; i += 3) {
    const ax = pts[i - 3] ?? 0, ay = pts[i - 2] ?? 0, ap = pts[i - 1] ?? 0.5;
    const bx = pts[i] ?? 0, by = pts[i + 1] ?? 0, bp = pts[i + 2] ?? 0.5;
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
    for (let k = 1; k < n; k++) { const t = k / n; out.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t); }
    out.push(bx, by, bp);
  }
  return out;
}

/** How near the eraser's path [x, y, x, y, …] comes to a point. */
function nearest(path: number[], x: number, y: number): number {
  if (path.length < 4) return Math.hypot((path[0] ?? 0) - x, (path[1] ?? 0) - y);
  let d = Infinity;
  for (let i = 2; i < path.length; i += 2) d = Math.min(d, segDist(x, y, path[i - 2] ?? 0, path[i - 1] ?? 0, path[i] ?? 0, path[i + 1] ?? 0));
  return d;
}

/** What is left of a stroke once an eraser of radius r has passed along `path`: the pieces' points, or null when the
 *  eraser never touched it. A piece shorter than the stroke is wide is a crumb, and goes too. */
export function cutPieces(s: Stroke, path: number[], r: number): number[][] | null {
  const reach = r + halfWidth(s);
  const pts = densify(s.pts, Math.max(0.5, Math.min(2, r / 3)));
  const keep: boolean[] = [];
  let touched = false;
  for (let i = 0; i < pts.length; i += 3) {
    const gone = nearest(path, pts[i] ?? 0, pts[i + 1] ?? 0) <= reach;
    if (gone) touched = true;
    keep.push(!gone);
  }
  if (!touched) return null;
  const pieces: number[][] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length >= 6) {
      let len = 0;
      for (let i = 3; i < run.length; i += 3) len += Math.hypot((run[i] ?? 0) - (run[i - 3] ?? 0), (run[i + 1] ?? 0) - (run[i - 2] ?? 0));
      if (len >= Math.max(1, s.width * 0.75)) pieces.push(drawnAsLine(s) ? thinLine(run) : run);
    }
    run = [];
  };
  keep.forEach((k, j) => { if (k) run.push(pts[3 * j] ?? 0, pts[3 * j + 1] ?? 0, pts[3 * j + 2] ?? 0.5); else close(); });
  close();
  return pieces;
}

/** An even line's points with the ones on a straight run dropped again (its pressure does not matter). */
export function thinLine(run: number[]): number[] {
  if (run.length <= 6) return run;
  const out = [run[0] ?? 0, run[1] ?? 0, run[2] ?? 0.5];
  for (let i = 3; i < run.length - 3; i += 3) {
    const px = out[out.length - 3] ?? 0, py = out[out.length - 2] ?? 0;
    const nx = run[i + 3] ?? 0, ny = run[i + 4] ?? 0;
    if (segDist(run[i] ?? 0, run[i + 1] ?? 0, px, py, nx, ny) > 0.15) out.push(run[i] ?? 0, run[i + 1] ?? 0, run[i + 2] ?? 0.5);
  }
  out.push(run[run.length - 3] ?? 0, run[run.length - 2] ?? 0, run[run.length - 1] ?? 0.5);
  return out;
}

/** A pencil piece's tilt (1.14.0): at each of its points, the tilt of the nearest point of the stroke it was cut from,
 *  so the shading stays where it was. Undefined for a stroke without tilt. */
export function tiltAlong(s: Pick<Stroke, 'pts' | 'tilt'>, piece: number[]): number[] | undefined {
  const tilt = s.tilt;
  if (!tilt?.length) return undefined;
  const out: number[] = [];
  for (let i = 0; i < piece.length; i += 3) {
    const x = piece[i] ?? 0, y = piece[i + 1] ?? 0;
    let best = 0, d = Infinity;
    for (let j = 0; j < s.pts.length; j += 3) {
      const e = Math.hypot((s.pts[j] ?? 0) - x, (s.pts[j + 1] ?? 0) - y);
      if (e < d) { d = e; best = j / 3; }
    }
    out.push(tilt[best] ?? tilt[tilt.length - 1] ?? 0);
  }
  return out;
}
