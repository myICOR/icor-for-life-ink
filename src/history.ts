/* Undo and redo. Every change to a note's strokes is one step: strokes added, strokes removed, strokes moved. A step
 * applies to a list and returns the new list, so undo is the inverse step. Pure. */
import { moved } from './geometry';
import type { Stroke } from './model';

export type Step =
  | { kind: 'add'; strokes: Stroke[] }
  | { kind: 'remove'; strokes: Stroke[]; at: number[] }
  | { kind: 'move'; ids: string[]; dx: number; dy: number }
  /** one stroke in place of another, at the same index: the shape converter's clean shape for the rough stroke */
  | { kind: 'replace'; from: Stroke; to: Stroke }
  /** strokes taken out and others put in where the first one was: the cutting eraser's pieces for the strokes it cut */
  | { kind: 'swap'; removed: Stroke[]; at: number[]; added: Stroke[] }
  /** strokes changed in place, same ids: resized, turned, recoloured (1.5.0) */
  | { kind: 'edit'; before: Stroke[]; after: Stroke[] };

export function apply(list: Stroke[], step: Step): Stroke[] {
  switch (step.kind) {
    case 'add':
      return [...list, ...step.strokes];
    case 'remove': {
      const gone = new Set(step.strokes.map((s) => s.id));
      return list.filter((s) => !gone.has(s.id));
    }
    case 'move': {
      const ids = new Set(step.ids);
      return list.map((s) => (ids.has(s.id) ? moved(s, step.dx, step.dy) : s));
    }
    case 'replace':
      return list.map((s) => (s.id === step.from.id ? step.to : s));
    case 'edit': {
      const to = new Map(step.after.map((s) => [s.id, s]));
      return list.map((s) => to.get(s.id) ?? s);
    }
    case 'swap': {
      const gone = new Set(step.removed.map((s) => s.id));
      const out = list.filter((s) => !gone.has(s.id));
      const where = Math.min(out.length, ...(step.at.length ? step.at : [out.length]));
      out.splice(where, 0, ...step.added);
      return out;
    }
  }
}

/** The inverse of a step, applied to the list the step produced. */
export function revert(list: Stroke[], step: Step): Stroke[] {
  switch (step.kind) {
    case 'add': {
      const gone = new Set(step.strokes.map((s) => s.id));
      return list.filter((s) => !gone.has(s.id));
    }
    case 'remove': {
      // put each stroke back at the index it had, lowest first, so the drawing order is the same as before
      const out = [...list];
      const pairs = step.strokes.map((s, i) => ({ s, at: step.at[i] ?? out.length })).sort((a, b) => a.at - b.at);
      for (const { s, at } of pairs) out.splice(Math.min(at, out.length), 0, s);
      return out;
    }
    case 'move':
      return apply(list, { kind: 'move', ids: step.ids, dx: -step.dx, dy: -step.dy });
    case 'replace':
      return list.map((s) => (s.id === step.to.id ? step.from : s));
    case 'edit': {
      const to = new Map(step.before.map((s) => [s.id, s]));
      return list.map((s) => to.get(s.id) ?? s);
    }
    case 'swap': {
      const gone = new Set(step.added.map((s) => s.id));
      return revert(list.filter((s) => !gone.has(s.id)), { kind: 'remove', strokes: step.removed, at: step.at });
    }
  }
}

/** A remove step for the strokes with these ids, with the index each one had. */
export function removeStep(list: Stroke[], ids: Iterable<string>): Step | null {
  const want = new Set(ids);
  const strokes: Stroke[] = [], at: number[] = [];
  list.forEach((s, i) => { if (want.has(s.id)) { strokes.push(s); at.push(i); } });
  return strokes.length ? { kind: 'remove', strokes, at } : null;
}

export class History {
  private done: Step[] = [];
  private undone: Step[] = [];
  constructor(private limit = 500) {}

  push(step: Step): void {
    this.done.push(step);
    if (this.done.length > this.limit) this.done.shift();
    this.undone = [];
  }
  get canUndo(): boolean { return this.done.length > 0; }
  get canRedo(): boolean { return this.undone.length > 0; }

  undo(list: Stroke[]): Stroke[] {
    const step = this.done.pop();
    if (!step) return list;
    this.undone.push(step);
    return revert(list, step);
  }
  redo(list: Stroke[]): Stroke[] {
    const step = this.undone.pop();
    if (!step) return list;
    this.done.push(step);
    return apply(list, step);
  }
  clear(): void { this.done = []; this.undone = []; }
}
