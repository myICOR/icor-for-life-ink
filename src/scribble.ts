/* Scribble to erase (1.4.0): scribble back and forth over ink with the pen and the ink under the scribble goes, no
 * eraser needed, the way the best handwriting apps do it. A scribble is a stroke that turns back on itself at least
 * four times along one line; only what it mostly covers is erased, so writing beside it is safe. Pure. */
import { segDist } from './geometry';
import type { Stroke } from './model';

/** The longest a scribble can be, in page units: about two words of handwriting. */
const MAX_SCRIBBLE = 240;

/** True when the stroke's points go back and forth along one axis at least four times (five passes or more). */
export function isScribble(pts: number[]): boolean {
  const n = pts.length / 3;
  if (n < 12) return false;
  let mx = 0, my = 0;
  for (let i = 0; i < pts.length; i += 3) { mx += pts[i] ?? 0; my += pts[i + 1] ?? 0; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < pts.length; i += 3) { const dx = (pts[i] ?? 0) - mx, dy = (pts[i + 1] ?? 0) - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  // the scribble's main direction
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(angle), uy = Math.sin(angle);
  const proj: number[] = [];
  let lo = Infinity, hi = -Infinity, len = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const v = (pts[i] ?? 0) * ux + (pts[i + 1] ?? 0) * uy;
    proj.push(v); lo = Math.min(lo, v); hi = Math.max(hi, v);
    if (i) len += Math.hypot((pts[i] ?? 0) - (pts[i - 3] ?? 0), (pts[i + 1] ?? 0) - (pts[i - 2] ?? 0));
  }
  const extent = hi - lo;
  if (extent < 8 || len < 3.5 * extent) return false;
  // compact, as a scribble over a word or two is (1.15.1, Tom: "if I release the pen it deletes everything"): a long
  // sketching line that loops back and forth over the page is drawing, not a scribble
  if (extent > MAX_SCRIBBLE) return false;
  let across = 0;
  for (let i = 0; i < pts.length; i += 3) across = Math.max(across, Math.abs(((pts[i] ?? 0) - mx) * -uy + ((pts[i + 1] ?? 0) - my) * ux));
  if (2 * across > 0.7 * extent) return false;
  // turns, counted only when the pen has gone back a quarter of the way, so a wobble is not a turn
  const h = 0.25 * extent;
  let dir = 0, turns = 0, top = proj[0] ?? 0, bottom = proj[0] ?? 0;
  for (const v of proj) {
    if (dir !== -1) {
      top = Math.max(top, v);
      if (top - v > h) { if (dir === 1) turns++; dir = -1; bottom = v; }
    }
    if (dir !== 1) {
      bottom = Math.min(bottom, v);
      if (v - bottom > h) { if (dir === -1) turns++; dir = 1; top = v; }
    }
  }
  return turns >= 4;
}

/** The strokes a scribble erases: those it touches and that lie mostly (60%) inside the area it covers. */
export function scribbleTargets(scribble: Stroke, strokes: Stroke[]): string[] {
  const p = scribble.pts;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) { x0 = Math.min(x0, p[i] ?? 0); x1 = Math.max(x1, p[i] ?? 0); y0 = Math.min(y0, p[i + 1] ?? 0); y1 = Math.max(y1, p[i + 1] ?? 0); }
  const pad = scribble.width + 2;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const out: string[] = [];
  for (const s of strokes) {
    if (s.id === scribble.id) continue;
    let inside = 0, touches = false;
    const n = s.pts.length / 3;
    for (let i = 0; i < s.pts.length; i += 3) {
      const x = s.pts[i] ?? 0, y = s.pts[i + 1] ?? 0;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      inside++;
      if (!touches) {
        const reach = (scribble.width + s.width) / 2 + 2;
        for (let j = 3; j < p.length; j += 3) if (segDist(x, y, p[j - 3] ?? 0, p[j - 2] ?? 0, p[j] ?? 0, p[j + 1] ?? 0) <= reach) { touches = true; break; }
      }
    }
    if (touches && inside >= 0.6 * n && covered(s, p, scribble.width) >= 0.3 * n) out.push(s.id);
  }
  return out;
}

/** How many of a stroke's points the scribble's passes come near: what it really covers, not only its outer box. */
function covered(s: Stroke, p: number[], width: number): number {
  const reach = (width + s.width) / 2 + 4;
  let n = 0;
  for (let i = 0; i < s.pts.length; i += 3) {
    const x = s.pts[i] ?? 0, y = s.pts[i + 1] ?? 0;
    for (let j = 3; j < p.length; j += 3) if (segDist(x, y, p[j - 3] ?? 0, p[j - 2] ?? 0, p[j] ?? 0, p[j + 1] ?? 0) <= reach) { n++; break; }
  }
  return n;
}

/** A highlight held still at its end: the straight line from where it began to where it ends, level when it is
 *  within 6 degrees of level. */
export function straighten(pts: number[]): number[] {
  const n = pts.length;
  if (n < 6) return pts.slice();
  const ax = pts[0] ?? 0, ay = pts[1] ?? 0;
  const bx = pts[n - 3] ?? 0;
  let by = pts[n - 2] ?? 0;
  const ang = Math.atan2(by - ay, bx - ax);
  const level = Math.abs(Math.sin(ang)) < Math.sin((6 * Math.PI) / 180);
  if (level) by = ay;
  const len = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(len / 8));
  const out: number[] = [];
  for (let k = 0; k <= steps; k++) out.push(Math.round((ax + ((bx - ax) * k) / steps) * 10) / 10, Math.round((ay + ((by - ay) * k) / steps) * 10) / 10, 0.5);
  return out;
}
