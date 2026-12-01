/* The handwritten note as data: what a stroke is, what a page is, and the values each one allows. Pure: no Obsidian,
 * no DOM, so test/model.test.mjs runs it in Node. The schema's `handwriting` type names the same values
 * (ink_mode, paper); this file is the plugin's copy of them, and test/schema.test.mjs keeps the two in step. */

import type { Geom } from './geom';
import { normaliseGeom } from './geom';

export const MODES = ['notebook', 'canvas'] as const;
export type Mode = (typeof MODES)[number];

/** The papers; margin, cornell, isometric and music came in 1.10.0 with the schema's `paper` options. */
export const PAPERS = ['blank', 'lines', 'grid', 'dots', 'margin', 'cornell', 'isometric', 'music'] as const;
export type Paper = (typeof PAPERS)[number];

/** The ink colours by name. The view paints each from a theme variable, the file from the hex in INK_HEX. */
export const COLOURS = ['ink', 'blue', 'red', 'green'] as const;
export type Colour = (typeof COLOURS)[number];

/** A colour picked by hand: a fixed #rrggbb that stays the same in light and dark (the four above follow the theme). */
export type Picked = `#${string}`;
export type StrokeColour = Colour | Picked;

/** The ink types (Tom, 2026-11-30): a pen (pressure and tilt), a pencil (thinner, see-through, grain; tilt shades)
 *  and ink, a fountain pen (strong pressure contrast, tapered starts and ends). The highlighter (1.4.0) is a kind of
 *  stroke too: an even, see-through line drawn under all the ink. */
export const KINDS = ['pen', 'pencil', 'ink', 'highlighter'] as const;
export type Kind = (typeof KINDS)[number];
/** The kinds the pen tool writes with; the highlighter has its own tool. */
export type PenKind = Exclude<Kind, 'highlighter'>;

/** The highlighter's widths, as its line's thickness in page units, and its colours: fixed, so a highlight looks the
 *  same in light and dark. */
export const HIGHLIGHT_WIDTHS = [10, 16, 24] as const;
export const HIGHLIGHT_COLOURS = ['#ffd84a', '#8be37a', '#7cc8ff', '#ff9ad5'] as const;

/** A stroke drawn as an even line of its width (a clean shape, a highlight) rather than as a filled outline. */
export function drawnAsLine(s: Pick<Stroke, 'shape' | 'kind'>): boolean {
  return s.shape === true || s.kind === 'highlighter';
}

/** Strokes in the order they are painted: every highlight first, under the ink, then the rest as drawn. */
export function paintOrder<T extends Pick<Stroke, 'kind'>>(strokes: Iterable<T>): T[] {
  const under: T[] = [], over: T[] = [];
  for (const s of strokes) (s.kind === 'highlighter' ? under : over).push(s);
  return under.concat(over);
}

/** Three pen widths, as the stroke's diameter in page units at full pressure. */
export const WIDTHS = [2, 3.5, 6] as const;

/** The colours a stroke has in the SVG file: the file is read without the plugin, so it carries real colours. */
export const INK_HEX: Record<Colour, string> = { ink: '#1f2328', blue: '#2f5bea', red: '#d93f3f', green: '#1e9e5a' };

/** The paper's step (line height, grid size, dot spacing) in page units: the default, and the range a note may set. */
export const PAPER_SIZE = { min: 12, max: 96, default: 32 } as const;

/** A notebook page is this wide in page units; it grows downward without end. */
export const PAGE_WIDTH = 820;

/** Page units in a millimetre: a notebook is as wide as an A4 sheet (210 mm), so spacing reads in real units (1.8.0). */
export const UNITS_PER_MM = PAGE_WIDTH / 210;

/** Pages for a notebook (1.8.0): absent is one endless page, as before; else sheets of this shape, one after another. */
export const PAGE_SIZES = ['a4', 'letter', 'a5'] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
/** A sheet's height against its width, portrait. */
export const PAGE_RATIO: Record<PageSize, number> = { a4: 297 / 210, letter: 11 / 8.5, a5: 210 / 148 };
export const isPageSize = (v: unknown): v is PageSize => typeof v === 'string' && (PAGE_SIZES as readonly string[]).includes(v);

/** The paper's own colour (1.8.0): absent follows the theme, as before; else white, cream or dark paper. */
export const PAPER_COLOURS = ['white', 'cream', 'dark'] as const;
export type PaperColour = (typeof PAPER_COLOURS)[number];
export const isPaperColour = (v: unknown): v is PaperColour => typeof v === 'string' && (PAPER_COLOURS as readonly string[]).includes(v);
/** The paper, its lines and dots, as fixed colours. */
export const PAPER_HEX: Record<PaperColour, { page: string; line: string; dot: string }> = {
  white: { page: '#ffffff', line: 'rgba(30,35,40,0.14)', dot: 'rgba(30,35,40,0.24)' },
  cream: { page: '#f7f2e3', line: 'rgba(80,60,30,0.16)', dot: 'rgba(80,60,30,0.26)' },
  dark: { page: '#1f2023', line: 'rgba(236,233,226,0.13)', dot: 'rgba(236,233,226,0.22)' },
};
/** The named inks on dark paper: light, so they read there whatever the theme. */
export const INK_HEX_ON_DARK: Record<Colour, string> = { ink: '#ece9e2', blue: '#7fa2ff', red: '#ff7f7f', green: '#62d69c' };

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
  /** the clean shape's geometry, so it can be edited afterwards (1.6.0); its points follow it */
  geom?: Geom;
  /** a closed shape filled with a light tint of its colour (1.6.0) */
  fill?: boolean;
  /** how much the pen answers pressure, 0 (an even line) to 1; absent is the pen's own (1.7.0) */
  ps?: number;
  /** how much the line is smoothed, 0 to 1; absent is the pen's own (1.7.0) */
  sm?: number;
  /** a fountain pen's nib angle in degrees, fixed when the stroke began; absent is -45 (1.7.0) */
  nib?: number;
  /** the note this ink links to, as a link text (1.9.0): a tap on it opens that note */
  link?: string;
  /** a pencil's tilt at each point, 0 upright to 1 laid flat (1.14.0): the flatter, the broader and lighter, as
   *  shading with the side of the lead */
  tilt?: number[];
}

/** The notes a page's ink links to, each once. */
export function inkLinks(strokes: Stroke[]): string[] {
  return [...new Set(strokes.map((s) => s.link).filter((l): l is string => !!l))];
}

/** A pen's own style, as the pen card sets it: pressure and smoothing, 0 to 1, and for ink the nib angle. */
export interface PenStyle { ps: number; sm: number; nib: number }
export const DEFAULT_PEN_STYLE: PenStyle = { ps: 0.5, sm: 0.5, nib: -45 };

/** A pencil's opacity: darker the harder it was pressed (1.7.0), from its points' pressure. */
export function pencilAlpha(s: Pick<Stroke, 'pts' | 'pen' | 'ps' | 'tilt'>): number {
  if (!s.pen) return 0.62;
  // from the stroke's first samples only (1.15.0): a tone worked out from the whole stroke changed with every new
  // sample, and the whole line flickered lighter and darker while it was drawn
  const N = 24;
  let sum = 0, n = 0;
  for (let i = 2; i < s.pts.length && n < N; i += 3) { sum += s.pts[i] ?? 0.5; n++; }
  const p = n ? sum / n : 0.5;
  const k = (s.ps ?? 0.5) * 2;
  const a = Math.max(0.3, Math.min(0.92, 0.62 + (p - 0.5) * 0.7 * k));
  // shading with the side of the lead is lighter (1.14.0)
  const head = s.tilt?.slice(0, N) ?? [];
  const t = head.length ? head.reduce((x, y) => x + y, 0) / head.length : 0;
  return Math.round(Math.max(0.22, a * (1 - 0.4 * t)) * 100) / 100;
}

export interface InkDoc {
  version: 1;
  mode: Mode;
  paper: Paper;
  size: number;
  /** the notebook's page width; a canvas ignores it */
  width: number;
  /** pages for a notebook (1.8.0); absent is one endless page */
  page?: PageSize;
  /** the paper's colour (1.8.0); absent follows the theme */
  paperColour?: PaperColour;
  /** a PDF in the vault as the notebook's pages (1.13.0): its path, and each page's height in page units at the
   *  notebook's width, so the file is page-shaped even where the PDF has not arrived */
  pdf?: string;
  pdfHeights?: number[];
  strokes: Stroke[];
}

/** Where each PDF page begins, top to bottom, and where the last one ends. */
export function pdfTops(heights: number[]): { tops: number[]; end: number } {
  const tops: number[] = [];
  let y = 0;
  for (const h of heights) { tops.push(y); y += h; }
  return { tops, end: y };
}

/** A notebook page's height in page units, or null for one endless page. */
export function pageHeight(doc: Pick<InkDoc, 'mode' | 'page' | 'width'>): number | null {
  return doc.mode === 'notebook' && doc.page ? Math.round(doc.width * PAGE_RATIO[doc.page]) : null;
}

/** How many pages a notebook shows: every page with ink, and one empty page after them, so there is always a fresh
 *  page to write on (1.8.0). */
export function pageCount(inkBottom: number, pageH: number): number {
  return Math.max(1, Math.floor(Math.max(0, inkBottom) / pageH) + 2);
}

/** A spacing in page units as millimetres, to the half. */
export function inMm(units: number): number {
  return Math.round((units / UNITS_PER_MM) * 2) / 2;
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

/** A stroke as plain ink: without a shape's geometry and fill (a piece the eraser left, for instance). */
export function plainInk(s: Stroke): Stroke {
  const out: Stroke = { ...s };
  delete out.geom;
  delete out.fill;
  return out;
}

/** How a note's sheet looks, everything but its ink (1.15.3): mode, paper and its size, page width, pages, paper colour
 *  and the PDF, as one comparable string. */
export function sheetKey(d: InkDoc): string {
  return JSON.stringify([d.mode, d.paper, d.size, d.width, d.page ?? null, d.paperColour ?? null, d.pdf ?? null, d.pdfHeights ?? null]);
}

/** `into` with the sheet of `from` (1.15.3, Tom: "the page background grid, lines etc is not syncing"): a change from
 *  another device brought only its strokes, and the next save here wrote this device's paper back over it. */
export function withSheet(into: InkDoc, from: InkDoc): InkDoc {
  const out: InkDoc = { ...into, mode: from.mode, paper: from.paper, size: from.size, width: from.width };
  delete out.page; delete out.paperColour; delete out.pdf; delete out.pdfHeights;
  if (from.page) out.page = from.page;
  if (from.paperColour) out.paperColour = from.paperColour;
  if (from.pdf) { out.pdf = from.pdf; out.pdfHeights = (from.pdfHeights ?? []).slice(); }
  return out;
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
  const unit = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 1 ? Math.round(v * 100) / 100 : undefined);
  const ps = unit(r.ps), sm = unit(r.sm);
  if (ps !== undefined) out.ps = ps;
  if (sm !== undefined) out.sm = sm;
  if (typeof r.nib === 'number' && r.nib >= -90 && r.nib <= 90) out.nib = Math.round(r.nib);
  if (typeof r.link === 'string' && r.link.trim() && r.link.length < 300) out.link = r.link.trim();
  if (Array.isArray(r.tilt) && r.tilt.length === pts.length / 3 && r.tilt.every((t) => typeof t === 'number' && t >= 0 && t <= 1)) out.tilt = r.tilt.map((t: number) => Math.round(t * 100) / 100);
  const geom = out.shape ? normaliseGeom(r.geom) : undefined;
  if (geom) out.geom = geom;
  if (geom && r.fill === true && geom.t !== 'line') out.fill = true;
  return out;
}

export function normaliseDoc(raw: unknown): InkDoc {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const strokes = Array.isArray(r.strokes) ? r.strokes.map(normaliseStroke).filter((s): s is Stroke => s !== null) : [];
  const width = typeof r.width === 'number' && r.width >= 200 && r.width <= 4000 ? r.width : PAGE_WIDTH;
  const out: InkDoc = {
    version: 1,
    mode: isMode(r.mode) ? r.mode : 'notebook',
    paper: isPaper(r.paper) ? r.paper : 'lines',
    size: paperSize(r.size),
    width,
    strokes,
  };
  if (isPageSize(r.page)) out.page = r.page;
  if (isPaperColour(r.paperColour)) out.paperColour = r.paperColour;
  if (typeof r.pdf === 'string' && /\.pdf$/i.test(r.pdf)) {
    out.pdf = r.pdf;
    if (Array.isArray(r.pdfHeights) && r.pdfHeights.length < 5000 && r.pdfHeights.every((h) => typeof h === 'number' && h > 10 && h < 100000)) out.pdfHeights = r.pdfHeights.map((h: number) => Math.round(h));
  }
  return out;
}
