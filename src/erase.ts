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

/** One stroke being cut by the eraser, kept while the eraser is down (1.15.2, feedback on the iPad: "the moment I touch a
 *  line obsidian freezes"). Its points are made dense once, and each frame only the eraser's new stretch is checked
 *  against them: before, every pen sample cut every touched stroke again against the eraser's whole path, work that
 *  grew with each sample until the iPad froze. A pencil's tilt is carried along with the points. */
export class Cut {
  private pts: number[];
  private tilt: number[] | null;
  private keep: Uint8Array;
  private reach: number;
  private done = 0;
  private box: { x0: number; y0: number; x1: number; y1: number };
  touched = false;

  constructor(private s: Stroke, r: number) {
    this.reach = r + halfWidth(s);
    const step = Math.max(0.5, Math.min(2, r / 3));
    const dense = densifyWithTilt(s.pts, s.tilt, step);
    this.pts = dense.pts;
    this.tilt = dense.tilt;
    this.keep = new Uint8Array(this.pts.length / 3).fill(1);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.pts.length; i += 3) {
      const x = this.pts[i] ?? 0, y = this.pts[i + 1] ?? 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    this.box = { x0, y0, x1, y1 };
  }

  /** Takes away what the eraser's path [x, y, …] covers from where it was last looked at. True when anything went. */
  apply(path: number[]): boolean {
    const m = path.length / 2;
    let changed = false;
    // each new stretch of the eraser's path (a lone first point is a stretch of its own)
    for (let k = Math.max(0, this.done - 1); k < m; k++) {
      const ax = path[2 * k] ?? 0, ay = path[2 * k + 1] ?? 0;
      const bx = k + 1 < m ? path[2 * k + 2] ?? 0 : ax, by = k + 1 < m ? path[2 * k + 3] ?? 0 : ay;
      const R = this.reach;
      if (Math.max(ax, bx) + R < this.box.x0 || Math.min(ax, bx) - R > this.box.x1 || Math.max(ay, by) + R < this.box.y0 || Math.min(ay, by) - R > this.box.y1) continue;
      for (let i = 0, j = 0; i < this.pts.length; i += 3, j++) {
        if (!this.keep[j]) continue;
        const x = this.pts[i] ?? 0, y = this.pts[i + 1] ?? 0;
        if (x < Math.min(ax, bx) - R || x > Math.max(ax, bx) + R || y < Math.min(ay, by) - R || y > Math.max(ay, by) + R) continue;
        if (segDist(x, y, ax, ay, bx, by) <= R) { this.keep[j] = 0; changed = true; }
      }
    }
    this.done = m;
    if (changed) this.touched = true;
    return changed;
  }

  /** What is left, as pieces: each its points and, for a pencil, its tilt. A piece shorter than the stroke is wide is a
   *  crumb, and goes too. */
  pieces(): { pts: number[]; tilt?: number[] }[] {
    const out: { pts: number[]; tilt?: number[] }[] = [];
    let run: number[] = [], tilt: number[] = [];
    const close = () => {
      if (run.length >= 6) {
        let len = 0;
        for (let i = 3; i < run.length; i += 3) len += Math.hypot((run[i] ?? 0) - (run[i - 3] ?? 0), (run[i + 1] ?? 0) - (run[i - 2] ?? 0));
        if (len >= Math.max(1, this.s.width * 0.75)) {
          if (drawnAsLine(this.s)) out.push({ pts: thinLine(run) });
          else out.push(this.tilt ? { pts: run, tilt } : { pts: run });
        }
      }
      run = []; tilt = [];
    };
    for (let j = 0; j < this.keep.length; j++) {
      if (this.keep[j]) {
        run.push(this.pts[3 * j] ?? 0, this.pts[3 * j + 1] ?? 0, this.pts[3 * j + 2] ?? 0.5);
        if (this.tilt) tilt.push(this.tilt[j] ?? 0);
      } else close();
    }
    close();
    return out;
  }
}

/** densify, with a tilt per point carried along when the stroke has one. */
function densifyWithTilt(pts: number[], tilt: number[] | undefined, step: number): { pts: number[]; tilt: number[] | null } {
  if (!tilt?.length) return { pts: densify(pts, step), tilt: null };
  if (pts.length <= 3) return { pts: pts.slice(), tilt: tilt.slice(0, 1) };
  const out: number[] = [pts[0] ?? 0, pts[1] ?? 0, pts[2] ?? 0.5];
  const tOut: number[] = [tilt[0] ?? 0];
  for (let i = 3; i < pts.length; i += 3) {
    const ax = pts[i - 3] ?? 0, ay = pts[i - 2] ?? 0, ap = pts[i - 1] ?? 0.5, at = tilt[i / 3 - 1] ?? 0;
    const bx = pts[i] ?? 0, by = pts[i + 1] ?? 0, bp = pts[i + 2] ?? 0.5, bt = tilt[i / 3] ?? at;
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
    for (let k = 1; k < n; k++) { const t = k / n; out.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t); tOut.push(Math.round((at + (bt - at) * t) * 100) / 100); }
    out.push(bx, by, bp);
    tOut.push(bt);
  }
  return { pts: out, tilt: tOut };
}

/** What is left of a stroke once an eraser of radius r has passed along `path`: the pieces' points, or null when the
 *  eraser never touched it. */
export function cutPieces(s: Stroke, path: number[], r: number): number[][] | null {
  const cut = new Cut(s, r);
  cut.apply(path);
  return cut.touched ? cut.pieces().map((p) => p.pts) : null;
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
