/* The ink as a PNG, for an AI to read: dark ink on white, no paper lines (they only get in the way of reading), at
 * twice the page's size so small handwriting stays sharp. Made from the same paths as the file. */
import { drawnAsLine, hexOf, paintOrder, pencilAlpha } from './model';
import type { InkDoc, Stroke } from './model';
import { centerline, drawPath } from './outline';
import { HIGHLIGHT_ALPHA, SHAPE_FILL_ALPHA, frame } from './svg';
import { unionBox } from './geometry';
import { nibPoints, thinned, traceRange, tracesNib } from './trace';

/** A stroke's shape to fill on a canvas (1.15.1): pen and pencil as a round nib along the line, the rest from its
 *  path. `last` is false while the pen is still down. */
export function inkPath(s: Stroke, last = true): Path2D {
  if (!tracesNib(s)) return new Path2D(drawPath(s, last));
  const p = new Path2D();
  const nib = nibPoints(s, last);
  // a finished stroke is thinned first: no visible change, far less to fill on every repaint
  const pts = last ? thinned(nib.pts) : nib.pts;
  if (pts.length) traceRange(p, pts, 0, pts.length / 3 - 1);
  return p;
}

/** The tallest picture made in one piece; a longer notebook is scaled down to fit it. */
const MAX_SIDE = 12000;

/** The whole note, or only `strokes` (what the lasso holds) when given. */
export async function renderPng(doc: InkDoc, strokes: Stroke[] = doc.strokes, scale = 2): Promise<ArrayBuffer> {
  // the ink and a margin, not the whole page: less empty paper for the AI to look at
  const box = unionBox(strokes);
  const f = box ? { x: Math.floor(box.x - 24), y: Math.floor(box.y - 24), w: Math.ceil(box.w + 48), h: Math.ceil(box.h + 48) } : frame(doc);
  const s = Math.min(scale, MAX_SIDE / Math.max(f.w, f.h));
  const canvas = createEl('canvas');
  canvas.width = Math.max(1, Math.round(f.w * s));
  canvas.height = Math.max(1, Math.round(f.h * s));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This device cannot draw a picture of the ink.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(s, 0, 0, s, -f.x * s, -f.y * s);
  for (const stroke of paintOrder(strokes)) {
    ctx.fillStyle = hexOf(stroke.colour);
    ctx.globalAlpha = stroke.kind === 'pencil' ? pencilAlpha(stroke) : stroke.kind === 'highlighter' ? HIGHLIGHT_ALPHA : 1;
    if (drawnAsLine(stroke)) {
      ctx.strokeStyle = hexOf(stroke.colour);
      ctx.lineWidth = stroke.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const path = new Path2D(stroke.geom ? drawPath(stroke) : centerline(stroke));
      if (stroke.fill) { const a = ctx.globalAlpha; ctx.globalAlpha = a * SHAPE_FILL_ALPHA; ctx.fill(path); ctx.globalAlpha = a; }
      ctx.stroke(path);
    } else ctx.fill(inkPath(stroke));
  }
  ctx.globalAlpha = 1;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The picture of the ink could not be made.');
  return blob.arrayBuffer();
}
