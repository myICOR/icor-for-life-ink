/* ICOR Agents, only through its public api (1.16.2, the suite's independence audit: no private methods, none of its
 * storage keys, no reading of which plugins are on). Ink reaches `app.plugins.plugins["icor-for-life-chat"].api`,
 * feature-detects every method and hides what it cannot do without them; ICOR Agents is never needed for a handwritten
 * note to work or to stay readable. Pure apart from reaching the api. */

export interface ChatApi {
  version?: string;
  /** opens the chat with the prompt in the box and the notes attached; never sends */
  openWith?(opts: { bot?: string; prompt?: string; notes?: string[] }): Promise<boolean>;
  isReady?(): boolean;
  /** sends the prompt to a bot (the lead when left out) and resolves with its answer */
  relay?(opts: { prompt: string; notes?: string[]; bot?: string }): Promise<string>;
  /** what the AI behind it can do on this device */
  capabilities?(): { ready?: boolean; seesPictures?: boolean; engine?: string } | null | undefined;
}

export const CHAT_ID = 'icor-for-life-chat';

/** The api, when ICOR Agents is loaded and has one. */
export function chatApi(app: unknown): ChatApi | null {
  const plugins = (app as { plugins?: { plugins?: Record<string, unknown> } } | null)?.plugins?.plugins;
  const api = (plugins?.[CHAT_ID] as { api?: unknown } | undefined)?.api;
  if (!api || typeof api !== 'object') return null;
  const out: ChatApi = api;
  return out;
}

/** Read with AI can hand the note over: the api opens a chat with it. */
export function canHandOver(api: ChatApi | null): boolean {
  return typeof api?.openWith === 'function';
}

/** How To text can read through ICOR Agents: only with a relay, only when the AI can open a picture by its path, and
 *  "free" when it runs on a subscription (then it comes before a key). */
export function relayPlan(api: ChatApi | null): { canRelay: boolean; subscription: boolean } {
  if (typeof api?.relay !== 'function' || typeof api.capabilities !== 'function') return { canRelay: false, subscription: false };
  let caps: ReturnType<NonNullable<ChatApi['capabilities']>> = null;
  try { caps = api.capabilities(); } catch { caps = null; }
  const canRelay = !!caps && caps.ready !== false && caps.seesPictures === true;
  return { canRelay, subscription: canRelay && caps?.engine === 'subscription' };
}
