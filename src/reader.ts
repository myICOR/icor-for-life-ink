/* Reading handwriting with the person's own AI key (1.3.0: "it needs to work stand alone … offer api to any
 * gemini, gpt, claude and the cheapest model would be fast and cheap"). One request per To text: the picture of the
 * ink and the instruction go to the provider the person chose, and the typed text comes back. The key stays in
 * Obsidian's keychain on the device; only its name is in the settings. Pure: the request is built and the answer read
 * here, and the plugin sends it with Obsidian's requestUrl, so test/reader.test.mjs runs it in Node. */

export type Provider = 'claude' | 'gemini' | 'openai';
export const PROVIDERS: Provider[] = ['claude', 'gemini', 'openai'];

export interface ProviderInfo {
  name: string;
  /** the provider's cheapest model that reads pictures, as of 2026-12-01; the person can name another */
  model: string;
  /** where the person makes a key */
  keyPage: string;
  /** the keychain name suggested for its key */
  secret: string;
}

export const PROVIDER: Record<Provider, ProviderInfo> = {
  claude: { name: 'Claude (Anthropic)', model: 'claude-haiku-5-5', keyPage: 'https://platform.claude.com/settings/keys', secret: 'anthropic-api-key' },
  gemini: { name: 'Gemini (Google)', model: 'gemini-2.5-flash-lite', keyPage: 'https://aistudio.google.com/apikey', secret: 'gemini-api-key' },
  openai: { name: 'GPT (OpenAI)', model: 'gpt-5-nano', keyPage: 'https://platform.openai.com/api-keys', secret: 'openai-api-key' },
};

export const isProvider = (v: unknown): v is Provider => typeof v === 'string' && (PROVIDERS as string[]).includes(v);

export interface Request { url: string; headers: Record<string, string>; body: string }

/** The one request that reads the page: the picture first, then what to do with it. */
export function readRequest(provider: Provider, model: string, key: string, pngBase64: string, prompt: string): Request {
  const json = { 'content-type': 'application/json' };
  switch (provider) {
    case 'claude':
      return {
        url: 'https://api.anthropic.com/v1/messages',
        headers: { ...json, 'x-api-key': key, 'anthropic-version': '2026-10-21' },
        body: JSON.stringify({
          model,
          max_tokens: 8000,
          // reading a page is quick work: little thinking, so it is fast and cheap
          output_config: { effort: 'low' },
          messages: [{ role: 'user', content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngBase64 } },
            { type: 'text', text: prompt },
          ] }],
        }),
      };
    case 'gemini':
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        headers: { ...json, 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/png', data: pngBase64 } }, { text: prompt }] }] }),
      };
    case 'openai':
      return {
        url: 'https://api.openai.com/v1/chat/completions',
        headers: { ...json, authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: [
            { type: 'image_url', image_url: { url: `data:image/png;base64,${pngBase64}` } },
            { type: 'text', text: prompt },
          ] }],
        }),
      };
  }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The provider's own words for what went wrong, when its answer carries them. */
function apiError(json: unknown): string | null {
  const e = obj(json).error;
  if (typeof e === 'string') return e;
  const m = obj(e).message;
  return typeof m === 'string' && m ? m : null;
}

/** The typed text from the provider's answer, or an error that says what went wrong in plain words. */
export function readAnswer(provider: Provider, status: number, json: unknown): string {
  const name = PROVIDER[provider].name;
  // Gemini answers a wrong key with 400 and says so in its message
  const badKey = status === 400 && /api key/i.test(apiError(json) ?? '');
  if (status === 401 || status === 403 || badKey) throw new Error(`${name} did not accept the key. Check it in ICOR Handwriting's settings.`);
  if (status === 404) throw new Error(`${name} does not know that model. Check the model in ICOR Handwriting's settings, or leave it empty for the default.`);
  if (status === 429) throw new Error(`${name} says too many requests, or the account has no credit left. Try again in a minute.`);
  if (status < 200 || status >= 300) throw new Error(`${name} answered ${status}${apiError(json) ? `: ${apiError(json)}` : ''}`);
  const j = obj(json);
  let text = '';
  if (provider === 'claude') {
    if (j.stop_reason === 'refusal') throw new Error(`${name} declined to read this page.`);
    text = list(j.content).map(obj).map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('');
  } else if (provider === 'gemini') {
    const c = obj(list(j.candidates)[0]);
    text = list(obj(c.content).parts).map(obj).map((p) => (typeof p.text === 'string' && p.thought !== true ? p.text : '')).join('');
    const why = typeof c.finishReason === 'string' ? c.finishReason : '';
    if (!text && why && why !== 'STOP') throw new Error(`${name} stopped without text (${why}).`);
  } else {
    const msg = obj(obj(list(j.choices)[0]).message);
    if (typeof msg.refusal === 'string' && msg.refusal) throw new Error(`${name} declined to read this page.`);
    text = typeof msg.content === 'string' ? msg.content : '';
  }
  text = text.trim();
  if (!text) throw new Error(`${name} sent back no text.`);
  return text;
}
