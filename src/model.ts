/* The handwritten note as data: what a stroke is, what a page is, and the values each one allows. Pure: no Obsidian,
 * no DOM, so test/model.test.mjs runs it in Node. The schema's `handwriting` type names the same values
 * (ink_mode, paper); this file is the plugin's copy of them, and test/schema.test.mjs keeps the two in step. */

export const MODES = ['notebook', 'canvas'] as const;
export type Mode = (typeof MODES)[number];

export const PAPERS = ['blank', 'lines', 'grid', 'dots'] as const;
export type Paper = (typeof PAPERS)[number];

/** The ink colours by name. The view paints each from a theme variable, the file from the hex in INK_HEX. */
export const COLOURS = ['ink', 'blue', 'red', 'green'] as const;
export type Colour = (typeof COLOURS)[number];

/** A colour picked by hand: a fixed #rrggbb that stays the same in light and dark (the four above follow the theme). */
export type Picked = `#${string}`;
export type StrokeColour = Colour | Picked;

/** The ink types (Tom, 2026-11-30): a pen (pressure and tilt), a pencil (thinner, see-through, grain; tilt shades)
 *  and ink, a fountain pen (strong pressure contrast, tapered starts and ends). */
export const KINDS = ['pen', 'pencil', 'ink'] as const;
export type Kind = (typeof KINDS)[number];

/** Three pen widths, as the stroke's diameter in page units at full pressure. */
export const WIDTHS = [2, 3.5, 6] as const;

/** The colours a stroke has in the SVG file: the file is read without the plugin, so it carries real colours. */
export const INK_HEX: Record<Colour, string> = { ink: '#1f2328', blue: '#2f5bea', red: '#d93f3f', green: '#1e9e5a' };

/** The paper's step (line height, grid size, dot spacing) in page units: the default, and the range a note may set. */
export const PAPER_SIZE = { min: 12, max: 96, default: 32 } as const;

/** A notebook page is this wide in page units; it grows downward without end. */
export const PAGE_WIDTH = 820;

/** One stroke: flat points [x, y, pressure, x, y, pressure, …] in page units, pressure 0 to 1. `pen` is true when a
 *  pen drew it (its pressure is real); a mouse or finger stroke has its pressure simulated from speed. */
export interface Stroke {
  id: string;
  colour: StrokeColour;
  width: number;
  pen: boolean;
  pts: number[];
  /** the ink type; absent is a pen, so files from 1.0 read unchanged */
  kind?: Kind;
  /** a clean shape the shape converter made from a rough one: drawn with an even line */
  shape?: boolean;
}

export interface InkDoc {
  version: 1;
  mode: Mode;
  paper: Paper;
  size: number;
  /** the notebook's page width; a canvas ignores it */
  width: number;
  strokes: Stroke[];
}

export function isMode(v: unknown): v is Mode { return typeof v === 'string' && (MODES as readonly string[]).includes(v); }
export function isPaper(v: unknown): v is Paper { return typeof v === 'string' && (PAPERS as readonly string[]).includes(v); }
export function isColour(v: unknown): v is Colour { return typeof v === 'string' && (COLOURS as readonly string[]).includes(v); }
export function isPicked(v: unknown): v is Picked { return typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v); }
export function isKind(v: unknown): v is Kind { return typeof v === 'string' && (KINDS as readonly string[]).includes(v); }

/** The colour a stroke has in the file and in a picture for the AI. */
export function hexOf(c: StrokeColour): string { return isPicked(c) ? c : INK_HEX[c]; }

/** A picked colour as the file stores it (#rrggbb, lower case), or null when it is not one. */
export function picked(v: unknown): Picked | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s as Picked;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` as Picked;
  return null;
}

/** A paper step from anything a property or a setting holds, kept in range; the default when it is not a number. */
export function paperSize(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return PAPER_SIZE.default;
  return Math.round(Math.min(PAPER_SIZE.max, Math.max(PAPER_SIZE.min, n)));
}

export function emptyDoc(mode: Mode = 'notebook', paper: Paper = 'lines', size: number = PAPER_SIZE.default): InkDoc {
  return { version: 1, mode, paper, size: paperSize(size), width: PAGE_WIDTH, strokes: [] };
}

/** A short id, unique within a note. */
export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** Rounds a point list to a tenth of a unit (and pressure to a hundredth), so the file stays small. */
export function roundPts(pts: number[]): number[] {
  return pts.map((v, i) => (i % 3 === 2 ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10));
}

/** Anything read back from a file, made into a valid stroke, or null when it cannot be one. */
export function normaliseStroke(raw: unknown): Stroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const pts = Array.isArray(r.pts) ? r.pts.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [];
  if (pts.length < 3 || pts.length % 3 !== 0) return null;
  const width = typeof r.width === 'number' && r.width > 0 && r.width < 100 ? r.width : WIDTHS[1];
  const out: Stroke = {
    id: typeof r.id === 'string' && r.id ? r.id : newId(),
    colour: isColour(r.colour) ? r.colour : picked(r.colour) ?? 'ink',
    width,
    pen: r.pen === true,
    pts,
  };
  if (isKind(r.kind) && r.kind !== 'pen') out.kind = r.kind;
  if (r.shape === true) out.shape = true;
  return out;
}

export function normaliseDoc(raw: unknown): InkDoc {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const strokes = Array.isArray(r.strokes) ? r.strokes.map(normaliseStroke).filter((s): s is Stroke => s !== null) : [];
  const width = typeof r.width === 'number' && r.width >= 200 && r.width <= 4000 ? r.width : PAGE_WIDTH;
  return {
    version: 1,
    mode: isMode(r.mode) ? r.mode : 'notebook',
    paper: isPaper(r.paper) ? r.paper : 'lines',
    size: paperSize(r.size),
    width,
    strokes,
  };
}
