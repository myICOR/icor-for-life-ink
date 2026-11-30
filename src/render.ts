/* The ink as a PNG, for an AI to read: dark ink on white, no paper lines (they only get in the way of reading), at
 * twice the page's size so small handwriting stays sharp. Made from the same paths as the file. */
import { INK_HEX } from './model';
import type { InkDoc } from './model';
import { strokePath } from './outline';
import { frame } from './svg';
import { unionBox } from './geometry';

/** The tallest picture made in one piece; a longer notebook is scaled down to fit it. */
const MAX_SIDE = 12000;

export async function renderPng(doc: InkDoc, scale = 2): Promise<ArrayBuffer> {
  // the ink and a margin, not the whole page: less empty paper for the AI to look at
  const box = unionBox(doc.strokes);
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
  for (const stroke of doc.strokes) {
    ctx.fillStyle = INK_HEX[stroke.colour];
    ctx.fill(new Path2D(strokePath(stroke)));
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The picture of the ink could not be made.');
  return blob.arrayBuffer();
}
