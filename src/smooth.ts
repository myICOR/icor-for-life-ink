/* The pen's samples made into ink points (1.15.0, feedback on the iPad: "the jittering while drawing is still there … the
 * results look very broken"). The Apple Pencil reports 240 points a second, often less than a pixel apart. Drawn as
 * they come, the tiny wobble between such close points reads as the line turning back on itself, and the outline
 * puts a round cap at every such "corner": the fans and saw teeth. Native ink engines thin and smooth the samples
 * before they draw; Ink now does the same, here, in one pass that only ever looks back:
 *
 * - a sample closer than the spacing to the last one kept waits, its pressure and tilt pooled into the next one kept,
 *   so the points are evenly apart whatever the pen's speed or rate;
 * - the kept points are eased toward the pen (the smoothing), and pressure and tilt are eased too, so a single odd
 *   reading cannot make the width jump;
 * - the pen's own place is added at the end, so the ink reaches the tip.
 *
 * Because every point depends only on the samples before it, the points already made never change as the stroke goes
 * on: ink once drawn stays put. Pure; the same function draws a stroke while it is written and every time after. */
import type { Stroke } from './model';

type Source = Pick<Stroke, 'pts' | 'width' | 'pen'> & Partial<Pick<Stroke, 'kind' | 'sm' | 'tilt' | 'shape'>>;

export interface Smoothed {
  /** [x, y, pressure] triples, evenly spaced and eased; the last one is the pen's own place */
  pts: number[];
  /** the tilt at each of those points, when the stroke has one */
  tilt?: number[];
  /** how many of the points are final: all but the pen's own place while it is still down */
  fixed: number;
}

/** The distance between two kept points, in page units: a quarter of the line's width, never under half a unit. */
export function spacingOf(width: number): number {
  return Math.max(0.5, width * 0.25);
}

/** How far each kept point moves toward the pen: 1 follows exactly, less eases. The pen card's smoothing sets it. */
export function followOf(s: Pick<Stroke, 'kind' | 'sm'>): number {
  const base = s.kind === 'pencil' ? 0.3 : 0.35;
  const streamline = s.sm === undefined ? base : 0.1 + 0.6 * s.sm;
  return 0.15 + (1 - streamline) * 0.85;
}

/** The stroke's samples as ink points. `last` is false while the pen is down. */
export function smoothed(s: Source, last = true): Smoothed {
  const raw = s.pts;
  const n = Math.floor(raw.length / 3);
  if (n === 0) return { pts: [], fixed: 0 };
  const tiltIn = s.tilt ?? [];
  const hasTilt = tiltIn.length > 0;
  const gap = spacingOf(s.width);
  const follow = followOf(s);
  const out: number[] = [];
  const tilt: number[] = [];
  // the first sample is the first point
  let ex = raw[0] ?? 0, ey = raw[1] ?? 0;
  let ep = raw[2] ?? 0.5;
  let et = hasTilt ? tiltIn[0] ?? 0 : 0;
  let kx = ex, ky = ey; // the last sample kept, as it came
  let sumP = 0, sumT = 0, pooled = 0;
  out.push(ex, ey, round2(ep));
  if (hasTilt) tilt.push(round2(et));
  for (let i = 1; i < n; i++) {
    const x = raw[3 * i] ?? 0, y = raw[3 * i + 1] ?? 0;
    sumP += raw[3 * i + 2] ?? ep;
    if (hasTilt) sumT += tiltIn[i] ?? tiltIn[tiltIn.length - 1] ?? et;
    pooled++;
    if (Math.hypot(x - kx, y - ky) < gap) continue;
    kx = x; ky = y;
    const px = ex, py = ey;
    ex += (x - ex) * follow;
    ey += (y - ey) * follow;
    // pressure eased, and never changing faster than 0.3 per line width travelled, so the width swells and thins
    // the way a nib does instead of pinching ("bow ties")
    const room = (0.3 * Math.hypot(ex - px, ey - py)) / Math.max(0.5, s.width);
    ep += Math.max(-room, Math.min(room, (sumP / pooled - ep) * 0.4));
    if (hasTilt) et += (sumT / pooled - et) * 0.3;
    sumP = 0; sumT = 0; pooled = 0;
    out.push(ex, ey, round2(ep));
    if (hasTilt) tilt.push(round2(et));
  }
  const fixed = out.length / 3;
  // the pen's own place, so the ink reaches the tip (and the stroke ends where the pen lifted)
  const lx = raw[3 * (n - 1)] ?? 0, ly = raw[3 * (n - 1) + 1] ?? 0;
  if (n > 1 && Math.hypot(lx - ex, ly - ey) > 0.05) {
    const p = pooled ? sumP / pooled : ep;
    out.push(lx, ly, round2(ep + (p - ep) * 0.4));
    if (hasTilt) tilt.push(round2(pooled ? et + (sumT / pooled - et) * 0.3 : et));
  }
  return { pts: out, ...(hasTilt ? { tilt } : {}), fixed: last ? out.length / 3 : fixed };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** One pen sample made whole (1.15.0): a pen sample that comes without its pressure (0, which WebKit gives some
 *  coalesced and predicted samples) or without its tilt (both tilts 0) takes the last real one, so it cannot make the
 *  line thin or broad for one sample. */
export function repairSample(prev: { pressure: number; tilted: boolean; altitude: number } | null, pressure: number, altitude: number, tilted: boolean): { pressure: number; altitude: number } {
  return {
    pressure: pressure > 0 ? pressure : prev ? prev.pressure : 0,
    altitude: tilted || !prev?.tilted ? altitude : prev.altitude,
  };
}
