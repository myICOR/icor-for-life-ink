/* Asking the person's AI through ICOR AI Chat (1.2.2, Tom on the iPad: "To text … stuck in 'reading your handwriting…'
 * never finishing"). Two facts behind it. On a phone or tablet, and on a computer set to "My own key", AI Chat answers
 * with its own-key engine, whose messages carry no picture: it cannot look at the ink at all. And when a turn there
 * fails before it answers, nothing comes back, so whoever asked waits for ever. So Ink asks only an AI that can see
 * the picture, and never waits longer than WAIT_MS. Pure. */

/** How long To text waits for an answer before it says so. */
export const WAIT_MS = 3 * 60 * 1000;

/** Where ICOR AI Chat keeps which engine answers on this device (its `OWN_KEY_STORAGE_KEY`). */
export const CHAT_ENGINE_KEY = 'icor-for-life-chat:own-key-engine:v1';

/** Whether the AI behind ICOR AI Chat can see a picture on this device: AI Chat's own answer when it gives one, else
 *  no on a phone or tablet and no on a computer set to its own-key engine. */
export function aiSeesPictures(o: { mobile: boolean; stored: unknown; says?: boolean }): boolean {
  if (typeof o.says === 'boolean') return o.says;
  if (o.mobile) return false;
  const engine = o.stored && typeof o.stored === 'object' ? (o.stored as { engine?: unknown }).engine : undefined;
  return engine !== 'own-key';
}

/** The timers to use: Obsidian's window, or Node's in the tests. */
export type Timers = { setTimeout(fn: () => void, ms: number): number; clearTimeout(id: number): void };

/** The promise, or an error once `ms` have passed without it. */
export function within<T>(p: Promise<T>, ms: number, message: string, w: Timers): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = w.setTimeout(() => reject(new Error(message)), ms);
    p.then((v) => { w.clearTimeout(timer); resolve(v); }, (e: unknown) => { w.clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}

/** Whether ICOR AI Chat found a subscription runtime here: Claude Code or Codex, on a computer, not signed out. Its own
 *  rule (1.0.5, `effectiveEngine`): then every chat, a relayed one included, runs on that subscription and costs nothing
 *  extra, so To text reads through it before it spends anything from a key (Tom, 2026-12-01: "if a subscription is
 *  connected, it needs to be always the preferred access instead of API access whenever possible"). An AI Chat too old
 *  to say is taken as no. */
export function subscriptionFound(chat: unknown, desktop: boolean): boolean {
  if (!desktop || !chat || typeof chat !== 'object') return false;
  const c = chat as { detectedProviders?: unknown; detections?: unknown };
  if (typeof c.detectedProviders !== 'function') return false;
  let found: unknown;
  try { found = (c.detectedProviders as () => unknown).call(chat); } catch { return false; }
  if (!Array.isArray(found)) return false;
  const detections = c.detections && typeof c.detections === 'object' ? (c.detections as Record<string, { signedIn?: unknown } | undefined>) : {};
  return found.some((p) => {
    const id = p && typeof p === 'object' ? (p as { id?: unknown }).id : undefined;
    return typeof id === 'string' && detections[id]?.signedIn !== false;
  });
}
