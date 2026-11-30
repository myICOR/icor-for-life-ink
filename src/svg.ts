/* The ink file: a real SVG. Every stroke is a filled <path> any browser, image viewer or AI can show, on a white page,
 * and the pen points themselves ride in the same file, as JSON in <metadata id="icor-ink">, so the plugin opens it
 * again exactly as it was drawn. The picture is made from the points, never the other way round; reading takes the
 * points only. Obsidian Sync carries an SVG as an image, which it syncs by default. Pure. */
import { unionBox } from './geometry';
import { INK_HEX, normaliseDoc } from './model';
import type { InkDoc } from './model';
import { strokePath } from './outline';

/** Space kept around the ink in the file's picture. */
const MARGIN = 24;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The picture's frame: a notebook's whole page down to its last line; a canvas's ink and a margin. */
export function frame(doc: InkDoc): { x: number; y: number; w: number; h: number } {
  const box = unionBox(doc.strokes);
  if (doc.mode === 'notebook') {
    const h = Math.max(box ? box.y + box.h + MARGIN : 0, doc.size * 8);
    return { x: 0, y: 0, w: doc.width, h: Math.ceil(h) };
  }
  if (!box) return { x: 0, y: 0, w: doc.width, h: doc.size * 8 };
  return { x: Math.floor(box.x - MARGIN), y: Math.floor(box.y - MARGIN), w: Math.ceil(box.w + 2 * MARGIN), h: Math.ceil(box.h + 2 * MARGIN) };
}

export function toSvg(doc: InkDoc): string {
  const f = frame(doc);
  const data = { version: doc.version, mode: doc.mode, paper: doc.paper, size: doc.size, width: doc.width, strokes: doc.strokes };
  const paths = doc.strokes.map((s) => `  <path data-id="${escape(s.id)}" fill="${INK_HEX[s.colour]}" d="${strokePath(s)}"/>`).join('\n');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f.x} ${f.y} ${f.w} ${f.h}" width="${f.w}" height="${f.h}">`,
    '  <!-- A handwritten note from ICOR Ink. The pen points are in <metadata>; the paths are drawn from them. -->',
    `  <metadata id="icor-ink">${escape(JSON.stringify(data))}</metadata>`,
    `  <rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="#ffffff"/>`,
    paths,
    '</svg>',
    '',
  ].filter((l) => l !== '').join('\n') + '\n';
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
