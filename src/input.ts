/* What the pen, the fingers and the buttons mean, iPad first (Tom, 2026-11-30: "iPad optimized … working best with
 * apple pencil and all its features … and any device that would be capable"). Pure: the view hands in the numbers
 * a pointer event carries, so test/input.test.mjs runs it in Node.
 *
 * What Obsidian for iPad can reach, through WebKit's pointer events: the Pencil's pressure, its tilt (altitude and
 * azimuth, or tiltX/tiltY), its coalesced and predicted points, and its hover on the iPads that have it (a pen move
 * with no button down). What it cannot: the Pencil's double-tap and squeeze, which iPadOS gives native apps only. Ink
 * offers two- and three-finger taps for undo and redo, the way note apps on the iPad do, and To text where a native
 * app would put its own handwriting tools. Android tablets with a stylus and Windows pens arrive as the same pointer events;
 * their eraser end (buttons bit 32) and barrel button (bit 2) erase while held. */

export type Tool = 'pen' | 'highlighter' | 'eraser' | 'lasso' | 'hand';

const HALF_PI = Math.PI / 2;

/** The pen's angle to the screen, in radians: π/2 upright, toward 0 laid flat. From altitudeAngle when the browser
 *  gives it, else from tiltX/tiltY (degrees), else upright. */
export function altitudeOf(e: { altitudeAngle?: number; tiltX?: number; tiltY?: number }): number {
  if (typeof e.altitudeAngle === 'number' && Number.isFinite(e.altitudeAngle) && e.altitudeAngle > 0) return Math.min(HALF_PI, e.altitudeAngle);
  const tx = e.tiltX ?? 0, ty = e.tiltY ?? 0;
  if (!tx && !ty) return HALF_PI;
  const rad = (d: number) => (Math.max(-89.9, Math.min(89.9, d)) * Math.PI) / 180;
  const tanX = Math.tan(rad(tx)), tanY = Math.tan(rad(ty));
  return Math.atan(1 / Math.hypot(tanX, tanY));
}

/** The samples of one pointer move that are new (1.15.0): in time order, and only those after the last one taken. A
 *  coalesced list that repeats samples already drawn, or comes out of order, would send the line back over itself:
 *  the saw teeth and fans seen on the iPad. */
export function freshSamples<T extends { timeStamp: number }>(events: readonly T[], after: number): T[] {
  return events.filter((e) => e.timeStamp > after).sort((a, b) => a.timeStamp - b.timeStamp);
}

/** Whether a pen sample says how it is tilted (1.15.0): WebKit leaves some coalesced and predicted samples at 0. */
export function hasTilt(e: { altitudeAngle?: number; tiltX?: number; tiltY?: number }): boolean {
  if (typeof e.altitudeAngle === 'number' && Number.isFinite(e.altitudeAngle) && e.altitudeAngle > 0 && e.altitudeAngle < HALF_PI - 1e-6) return true;
  return !!(e.tiltX || e.tiltY);
}

/** The ink's weight at one point: the pen's pressure, and a broader line as the pen is laid flatter, the way a
 *  pencil shades. A pen that reports no pressure (0, which some report on the first point) counts as a light touch;
 *  a mouse or a finger has none and gets the middle. Kept in 0.05 to 1. */
export function inkPressure(pressure: number, altitude: number, pen: boolean, tilted = true): number {
  if (!pen) return 0.5;
  const p = pressure > 0 ? pressure : 0.2;
  // the pencil keeps its tilt apart (tiltOf) and its pressure pure (1.14.0)
  if (!tilted) return Math.round(Math.max(0.05, Math.min(1, p)) * 100) / 100;
  const flat = 1 - Math.max(0, Math.min(HALF_PI, altitude)) / HALF_PI;
  // upright to about 60 degrees changes nothing; flatter than that adds up to 0.4
  const shade = Math.max(0, flat - 0.33) * 0.6;
  return Math.round(Math.max(0.05, Math.min(1, p + shade)) * 100) / 100;
}

/** How flat the pen lies, for the pencil's shading (1.14.0, Tom: "pencil should get tilt recognition so shading works
 *  too"): 0 held upright down to 45 degrees, rising to 1 laid flatter than 20 degrees, to two decimals. */
export function tiltOf(altitude: number): number {
  // none above 45 degrees, where people write; full by 20, the flattest the Pencil reads well (1.15.0, after the native
  // apps: shading needs the pencil laid well over)
  const deg = (Math.max(0, Math.min(HALF_PI, altitude)) * 180) / Math.PI;
  return Math.round(Math.max(0, Math.min(1, (45 - deg) / 25)) * 100) / 100;
}

/** The tool a pen stroke uses: the eraser end (32) or the barrel button (2) erase while held, whatever is chosen. */
export function toolFor(buttons: number, chosen: Tool): Tool {
  return (buttons & 32) !== 0 || (buttons & 2) !== 0 ? 'eraser' : chosen;
}

/** Whether a pointer going down moves the page instead of writing (1.2.0, Tom: "drag panning … with space bar. and
 *  also a hand tool"): the middle mouse button always; any pointer while the hand tool is chosen or the space bar is
 *  held; but a pen's eraser end or barrel button still erases. */
export function pans(e: { pointerType: string; button: number; buttons: number }, tool: Tool, space: boolean): boolean {
  if (e.pointerType === 'mouse' && e.button === 1) return true;
  if (e.pointerType === 'pen' && toolFor(e.buttons, tool) === 'eraser') return false;
  return tool === 'hand' || space;
}

/** Whether a finger draws on this device: never once a pen has been used here (the palm rests on the glass while the
 *  Pencil writes), and otherwise as the setting says. */
export function fingerDraws(setting: boolean, penSeenHere: boolean): boolean {
  return setting && !penSeenHere;
}

/** A multi-finger tap: fingers that came down together and lifted quickly without moving. */
export interface Tap { fingers: number; ms: number; moved: number }

/** Two fingers tapped is undo, three is redo; anything that moved or lingered was a pan or a pinch. */
export function tapAction(t: Tap): 'undo' | 'redo' | null {
  if (t.ms > 300 || t.moved > 12) return null;
  if (t.fingers === 2) return 'undo';
  if (t.fingers === 3) return 'redo';
  return null;
}
