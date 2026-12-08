/* The ink file: a real SVG. Every stroke is a filled <path> any browser, image viewer or AI can show, on a white page,
 * and the pen points themselves ride in the same file, as JSON in <metadata id="icor-ink">, so the plugin opens it
 * again exactly as it was drawn. The picture is made from the points, never the other way round; reading takes the
 * points only. Obsidian Sync carries an SVG as an image, which it syncs by default. Pure. */
import { unionBox } from './geometry';
import { INK_HEX_ON_DARK, PAPER_HEX, drawnAsLine, hexOf, isColour, normaliseDoc, pageHeight, paintOrder, pdfTops, pencilAlpha } from './model';
import type { InkDoc as Doc, StrokeColour } from './model';
import type { InkDoc, Stroke } from './model';
import { centerline, drawPath, strokePath } from './outline';

/** Space kept around the ink in the file's picture. */
const MARGIN = 24;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The picture's frame: a notebook's whole page down to its last line; a canvas's ink and a margin. */
export function frame(doc: InkDoc): { x: number; y: number; w: number; h: number } {
  const box = unionBox(doc.strokes);
  if (doc.mode === 'notebook') {
    // on a PDF, all its pages (1.13.0); with pages, whole pages, so the picture prints as sheets (1.8.0)
    if (doc.pdf && doc.pdfHeights?.length) return { x: 0, y: 0, w: doc.width, h: Math.max(pdfTops(doc.pdfHeights).end, box ? Math.ceil(box.y + box.h + MARGIN) : 0) };
    const ph = pageHeight(doc);
    if (ph) return { x: 0, y: 0, w: doc.width, h: ph * Math.max(1, Math.ceil((box ? box.y + box.h : 1) / ph)) };
    const h = Math.max(box ? box.y + box.h + MARGIN : 0, doc.size * 8);
    return { x: 0, y: 0, w: doc.width, h: Math.ceil(h) };
  }
  if (!box) return { x: 0, y: 0, w: doc.width, h: doc.size * 8 };
  return { x: Math.floor(box.x - MARGIN), y: Math.floor(box.y - MARGIN), w: Math.ceil(box.w + 2 * MARGIN), h: Math.ceil(box.h + 2 * MARGIN) };
}

/** How see-through a pencil stroke is, in the view, the file and a picture for the AI. */
export const PENCIL_ALPHA = 0.62;

/** How see-through a highlight is; where two overlap the colour deepens a little, as a marker's does. */
export const HIGHLIGHT_ALPHA = 0.38;

/** How strong a closed shape's fill is: a tint of its outline's colour. */
export const SHAPE_FILL_ALPHA = 0.16;

/** The pencil's grain: fine noise that takes bits out of the stroke, like graphite on paper. */
const GRAIN = '  <defs><filter id="icor-ink-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="1" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3 1.9" result="g"/><feComposite in="SourceGraphic" in2="g" operator="in"/></filter></defs>';

/** A stroke's colour in the file: on dark paper the named inks are light, as they show in Ink (1.8.0). */
function fileHex(c: StrokeColour, doc: Pick<Doc, 'paperColour'>): string {
  return doc.paperColour === 'dark' && isColour(c) ? INK_HEX_ON_DARK[c] : hexOf(c);
}

export function toSvg(doc: InkDoc): string {
  const f = frame(doc);
  const hex = (c: StrokeColour) => fileHex(c, doc);
  const data = { version: doc.version, mode: doc.mode, paper: doc.paper, size: doc.size, width: doc.width, ...(doc.page ? { page: doc.page } : {}), ...(doc.paperColour ? { paperColour: doc.paperColour } : {}), ...(doc.pdf ? { pdf: doc.pdf, pdfHeights: doc.pdfHeights ?? [] } : {}), strokes: doc.strokes };
  // highlights first, so in any viewer they lie under the ink as they do in Ink
  const paths = paintOrder(doc.strokes).map((s) => {
    const kind = s.kind ?? 'pen';
    // a pencil is see-through graphite with grain, drawn by the file itself, so any viewer shows it as a pencil
    const look = kind === 'pencil' ? ` fill-opacity="${pencilAlpha(s)}" filter="url(#icor-ink-grain)"` : kind === 'highlighter' ? ` stroke-opacity="${HIGHLIGHT_ALPHA}"` : '';
    // a filled shape: a light tint of its colour inside (1.6.0)
    const fill = s.fill ? `fill="${hex(s.colour)}" fill-opacity="${SHAPE_FILL_ALPHA}"` : 'fill="none"';
    if (drawnAsLine(s)) return `  <path data-id="${escape(s.id)}" data-kind="${kind}"${s.shape ? ' data-shape="1"' : ''} ${fill} stroke="${hex(s.colour)}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"${look} d="${s.geom ? drawPath(s) : centerline(s)}"/>`;
    return `  <path data-id="${escape(s.id)}" data-kind="${kind}" fill="${hex(s.colour)}"${look} d="${fileOutline(s)}"/>`;
  }).join('\n');
  const grain = doc.strokes.some((s) => s.kind === 'pencil') ? GRAIN : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f.x} ${f.y} ${f.w} ${f.h}" width="${f.w}" height="${f.h}">`,
    '  <!-- A handwritten note from ICOR Handwriting. The pen points are in <metadata>; the paths are drawn from them. -->',
    `  <metadata id="icor-ink">${escape(JSON.stringify(data))}</metadata>`,
    grain,
    `  <rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="${doc.paperColour ? PAPER_HEX[doc.paperColour].page : '#ffffff'}"/>`,
    paths,
    '</svg>',
    '',
  ].filter((l) => l !== '').join('\n') + '\n';
}

/** Each stroke's outline for the file, worked out once (1.15.1): a save after every stroke used to outline the whole
 *  page again, slower with every stroke. A stroke changed in place (its points, width or style) is outlined anew. */
const outlined = new WeakMap<Stroke, { key: string; d: string }>();
function fileOutline(s: Stroke): string {
  const key = `${s.pts.length}|${s.pts[0] ?? 0}|${s.pts[s.pts.length - 2] ?? 0}|${s.width}|${s.kind ?? ''}|${s.ps ?? ''}|${s.sm ?? ''}|${s.nib ?? ''}|${s.tilt?.length ?? 0}`;
  const have = outlined.get(s);
  if (have && have.key === key) return have.d;
  const d = strokePath(s, true, true);
  outlined.set(s, { key, d });
  return d;
}

/** The note's strokes from an ink file, or null when the file is not one (no ICOR Ink metadata in it). */
export function fromSvg(text: string): InkDoc | null {
  const m = /<metadata\s+id="icor-ink"\s*>([\s\S]*?)<\/metadata>/.exec(text);
  if (!m) return null;
  try {
    return normaliseDoc(JSON.parse(unescape(m[1] ?? '')));
  } catch {
    return null;
  }
}
