/* Asking the person's AI through ICOR Agents (1.2.2, feedback on the iPad: "To text … stuck in 'reading your handwriting…'
 * never finishing"). Two facts behind it. On a phone or tablet, and on a computer set to "My own key", ICOR Agents answers
 * with its own-key engine, whose messages carry no picture: it cannot look at the ink at all. And when a turn there
 * fails before it answers, nothing comes back, so whoever asked waits for ever. So Ink asks only an AI that can see
 * the picture, and never waits longer than WAIT_MS. Pure. */

/** How long To text waits for an answer before it says so. */
export const WAIT_MS = 3 * 60 * 1000;

/** The timers to use: Obsidian's window, or Node's in the tests. */
export type Timers = { setTimeout(fn: () => void, ms: number): number; clearTimeout(id: number): void };

/** The promise, or an error once `ms` have passed without it. */
export function within<T>(p: Promise<T>, ms: number, message: string, w: Timers): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = w.setTimeout(() => reject(new Error(message)), ms);
    p.then((v) => { w.clearTimeout(timer); resolve(v); }, (e: unknown) => { w.clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}
