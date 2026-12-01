/* Two devices, one note (1.2.1, Tom: "it's not properly syncing … it takes forever, or never shows up at all"). When
 * the ink file changes underneath an open note (Obsidian Sync brought the other device's strokes) while this view has
 * strokes of its own not yet saved, neither side may simply win: the newer file would wipe the other device's ink.
 * Every stroke has its own id, so the two are merged against the file both started from (`base`): what the other
 * device changed is taken, and what this view added, removed or moved since is kept on top. Pure. */
import type { Stroke } from './model';

const same = (a: Stroke, b: Stroke) => a.pts.length === b.pts.length && a.pts.every((v, i) => v === b.pts[i]) && a.colour === b.colour && a.width === b.width;

export function mergeStrokes(base: Stroke[], local: Stroke[], remote: Stroke[]): Stroke[] {
  const inBase = new Map(base.map((s) => [s.id, s]));
  const inLocal = new Map(local.map((s) => [s.id, s]));
  // what this view did since the file it read: removed, changed (moved, snapped), added
  const removed = new Set(base.filter((s) => !inLocal.has(s.id)).map((s) => s.id));
  const changed = new Map(local.filter((s) => { const b = inBase.get(s.id); return b !== undefined && !same(b, s); }).map((s) => [s.id, s]));
  const out = remote.filter((s) => !removed.has(s.id)).map((s) => changed.get(s.id) ?? s);
  const have = new Set(out.map((s) => s.id));
  for (const s of local) if (!inBase.has(s.id) && !have.has(s.id)) out.push(s);
  return out;
}
