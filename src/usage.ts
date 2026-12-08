/* What To text costs with your own key, and the limits Ink keeps on it (1.3.1). 2026-12-01: "whenever we add API
 * tokens for AI access, we need an easy to access usage information, and token costs indicator + usage limits that are
 * independent of what is set on the provider's monthly limits, so we ensure the user won't spend too much."
 *
 * Every own-key reading records one row in usage.jsonl in Ink's plugin folder: the day, the AI, the model, the tokens
 * the provider reported, and the dollars they cost from the price table below. A daily and a monthly limit in dollars,
 * per device, are checked before each reading. A model the table does not price is refused while a limit is on: a
 * limit that cannot count is no limit. Modelled on ICOR Agents 1.0.5 (its usage/limits.ts and engine/cost.ts). Pure,
 * so test/usage.test.mjs runs it in Node. */

import type { Provider } from './reader';

/* ============================================================================================================
 * THE PRICE TABLE. USD per million tokens, standard paid tier, read from each vendor's own pricing page on
 * 2026-12-01; update it with releases, and never from a third-party tracker:
 *   Claude  https://platform.claude.com/docs/en/about-claude/pricing
 *   Gemini  https://ai.google.dev/gemini-api/docs/pricing (now aistudio.google.com/docs/pricing)
 *   GPT     https://developers.openai.com/api/docs/pricing
 * A picture is billed as input tokens by all three, and the answer reports how many, so the cost is counted from what
 * the provider says it used, never estimated. A model with no row costs `null`, never a guess.
 * ============================================================================================================ */

export interface Price {
  /** USD per million input tokens (text and pictures) */
  input: number;
  /** USD per million output tokens, thinking included */
  output: number;
  /** USD per million cached input tokens */
  cacheRead: number;
}

export interface PriceRow extends Price {
  /** the model id; a dated snapshot of it (`claude-haiku-4-5-20251001`, `gpt-4o-2024-08-06`) or `-latest` matches too */
  model: string;
  /** a prompt over this many input tokens pays `long` instead; `long: null` means that tier is not priced here */
  longAbove?: number;
  long?: Price | null;
  /** a price the vendor has already announced: from this day (YYYY-MM-DD) on, these */
  from?: { day: string; price: Price };
}

const p = (input: number, output: number, cacheRead: number): Price => ({ input, output, cacheRead });

export const PRICES: Record<Provider, readonly PriceRow[]> = {
  claude: [
    // Haiku 5.5 is priced by prompt length: over 100,000 tokens, all of the request pays the higher prices
    { model: 'claude-haiku-5-5', ...p(0.1, 0.5, 0.01), longAbove: 100_000, long: p(0.5, 2.5, 0.05) },
    { model: 'claude-sonnet-5-5', ...p(2, 10, 0.1) },
    { model: 'claude-opus-5-5', ...p(4, 20, 0.2) },
    { model: 'claude-haiku-4-5', ...p(1, 5, 0.1) },
    // the rows ICOR Agents 1.0.5 read from the same page today, for a person who names one of them
    { model: 'claude-sonnet-5', ...p(2, 10, 0.2) },
    { model: 'claude-opus-5', ...p(5, 25, 0.5) },
    { model: 'claude-fable-5-2', ...p(8, 40, 0.2) },
    { model: 'claude-sonnet-4-5', ...p(3, 15, 0.3) },
    { model: 'claude-opus-4-5', ...p(5, 25, 0.5) },
  ],
  gemini: [
    { model: 'gemini-2.5-flash-lite', ...p(0.1, 0.4, 0.01) },
    // deprecated: since 2026-12-01 Google routes it to 3.5 Flash-Lite and bills it at that model's prices
    { model: 'gemini-2.5-flash', ...p(0.3, 2.5, 0.03) },
    { model: 'gemini-3.5-flash-lite', ...p(0.3, 2.5, 0.03) },
    { model: 'gemini-3.1-flash-lite', ...p(0.25, 1.5, 0.025) },
    { model: 'gemini-3-flash-preview', ...p(0.5, 3, 0.05) },
    { model: 'gemini-3.6-flash', ...p(0.75, 3.75, 0.075), from: { day: '2027-01-01', price: p(1.5, 7.5, 0.15) } },
    { model: 'gemini-3.8-flash', ...p(0.75, 3.75, 0.075), from: { day: '2027-01-01', price: p(1.5, 7.5, 0.15) } },
    // deprecated: since 2026-12-01 routed to 3.8 Flash and billed at its prices
    { model: 'gemini-2.5-pro', ...p(0.75, 3.75, 0.075), from: { day: '2027-01-01', price: p(1.5, 7.5, 0.15) } },
    // its page gives the price for prompts up to 200,000 tokens only
    { model: 'gemini-3.1-pro-preview', ...p(2, 12, 0.2), longAbove: 200_000, long: null },
    { model: 'gemini-4-hydrogen', ...p(1.5, 7.5, 0.075) },
    { model: 'gemini-4-neon', ...p(3, 15, 0.15) },
    { model: 'gemini-4-argon', ...p(4, 20, 0.2) },
    { model: 'gemini-4-carbon', ...p(4, 20, 0.2) },
  ],
  openai: [
    { model: 'gpt-5-nano', ...p(0.05, 0.4, 0.005) },
    { model: 'gpt-5-mini', ...p(0.25, 2, 0.025) },
    { model: 'gpt-5', ...p(1.25, 10, 0.125) },
    { model: 'gpt-5.1', ...p(1.25, 10, 0.125) },
    { model: 'gpt-5.2', ...p(1.75, 14, 0.175) },
    { model: 'gpt-5.4-nano', ...p(0.2, 1.25, 0.02) },
    { model: 'gpt-5.4-mini', ...p(0.75, 4.5, 0.075) },
    { model: 'gpt-5.4', ...p(2.5, 15, 0.25), longAbove: 272_000, long: p(5, 22.5, 0.5) },
    { model: 'gpt-5.5', ...p(5, 30, 0.5), longAbove: 272_000, long: p(10, 45, 1) },
    { model: 'gpt-5.6-luna', ...p(0.2, 1.2, 0.02), longAbove: 272_000, long: p(0.4, 1.8, 0.04) },
    { model: 'gpt-5.6-terra', ...p(2, 12, 0.2), longAbove: 272_000, long: p(4, 18, 0.4) },
    { model: 'gpt-5.6-sol', ...p(5, 30, 0.5), longAbove: 272_000, long: p(10, 45, 1) },
    { model: 'gpt-4.1-mini', ...p(0.4, 1.6, 0.1) },
    { model: 'gpt-4.1', ...p(2, 8, 0.5) },
    { model: 'gpt-4o-mini', ...p(0.15, 0.6, 0.075) },
    { model: 'gpt-4o', ...p(2.5, 10, 1.25) },
  ],
};

/** The row for a model: its own id, or a dated snapshot of it. Not a looser prefix: `gpt-5.3` is not `gpt-5`, and a
 *  wrong price in a limit is worse than none. */
export function priceRow(provider: Provider, model: string): PriceRow | null {
  const m = model.trim().toLowerCase().replace(/^models\//, '');
  for (const row of PRICES[provider]) {
    if (m === row.model) return row;
    if (m.startsWith(`${row.model}-`) && /^(\d[\d-]*|latest)$/.test(m.slice(row.model.length + 1))) return row;
  }
  return null;
}

export const isPriced = (provider: Provider, model: string): boolean => priceRow(provider, model) !== null;

/** The tokens one reading used, as the provider reported them. `input` is the uncached part. */
export interface Tokens { input: number; output: number; cacheRead: number }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** The tokens in a provider's answer, or null when it reported none. */
export function tokensOf(provider: Provider, json: unknown): Tokens | null {
  const j = obj(json);
  let t: Tokens;
  if (provider === 'claude') {
    const u = obj(j.usage);
    // cache writes are billed as input here: Ink never asks for caching, so there are none
    t = { input: n(u.input_tokens) + n(u.cache_creation_input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens) };
  } else if (provider === 'gemini') {
    const u = obj(j.usageMetadata);
    const cached = n(u.cachedContentTokenCount);
    t = { input: Math.max(0, n(u.promptTokenCount) - cached), output: n(u.candidatesTokenCount) + n(u.thoughtsTokenCount), cacheRead: cached };
  } else {
    const u = obj(j.usage);
    const cached = n(obj(u.prompt_tokens_details).cached_tokens);
    t = { input: Math.max(0, n(u.prompt_tokens) - cached), output: n(u.completion_tokens), cacheRead: cached };
  }
  return t.input + t.output + t.cacheRead > 0 ? t : null;
}

/** USD for one reading, or null when the model (or its tier for this prompt length) is not priced. */
export function costOf(provider: Provider, model: string, t: Tokens, day: string): number | null {
  const row = priceRow(provider, model);
  if (!row) return null;
  let price: Price | null = row.from && day >= row.from.day ? row.from.price : row;
  if (row.longAbove !== undefined && t.input + t.cacheRead > row.longAbove) price = row.long ?? null;
  if (!price) return null;
  return (t.input * price.input + t.output * price.output + t.cacheRead * price.cacheRead) / 1_000_000;
}

/* ------------------------------------------------------------------------------------------- the usage log */

export interface UsageRow {
  /** when the reading ended (ms) */
  at: number;
  /** YYYY-MM-DD, local */
  day: string;
  provider: Provider;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  /** dollars from the price table; null when the model is not priced */
  cost: number | null;
}

const two = (v: number): string => String(v).padStart(2, '0');
export const dayOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

export function usageRow(provider: Provider, model: string, t: Tokens, at: number): UsageRow {
  const day = dayOf(at);
  return { at, day, provider, model, input: t.input, output: t.output, cacheRead: t.cacheRead, cost: costOf(provider, model, t, day) };
}

const PROVIDER_IDS: readonly string[] = ['claude', 'gemini', 'openai'];

/** The rows in a usage.jsonl text; a broken line (half written when Obsidian closed) is skipped, never fatal. */
export function parseUsage(text: string): UsageRow[] {
  const out: UsageRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = obj(JSON.parse(line));
      if (typeof r.at !== 'number' || typeof r.day !== 'string' || !PROVIDER_IDS.includes(String(r.provider))) continue;
      out.push({
        at: r.at, day: r.day, provider: r.provider as Provider, model: typeof r.model === 'string' ? r.model : '',
        input: n(r.input), output: n(r.output), cacheRead: n(r.cacheRead),
        cost: typeof r.cost === 'number' && Number.isFinite(r.cost) && r.cost >= 0 ? r.cost : null,
      });
    } catch {
      // skipped
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------ limits */

export interface SpendLimits {
  /** dollars a day; 0 means no daily limit */
  dailyUsd: number;
  /** dollars a calendar month; 0 means no monthly limit */
  monthlyUsd: number;
}

/** The same defaults as ICOR Agents. */
export const DEFAULT_LIMITS: SpendLimits = { dailyUsd: 2, monthlyUsd: 20 };

/** Where the limits live: this device's local storage, so each device keeps its own. */
export const LIMITS_KEY = 'icor-ink-spend-limits';

const limitOf = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : fallback);

export function normaliseLimits(raw: unknown): SpendLimits {
  const r = obj(raw);
  return { dailyUsd: limitOf(r.dailyUsd, DEFAULT_LIMITS.dailyUsd), monthlyUsd: limitOf(r.monthlyUsd, DEFAULT_LIMITS.monthlyUsd) };
}

export const limitsOn = (l: SpendLimits): boolean => l.dailyUsd > 0 || l.monthlyUsd > 0;

export interface Spend {
  /** dollars today, local day */
  today: number;
  /** dollars this calendar month */
  month: number;
  /** readings this month */
  pages: number;
  /** tokens this month: input (cached included) and output */
  tokensIn: number;
  tokensOut: number;
  /** readings this month whose model had no price: spent, but not counted */
  unpriced: number;
}

export function spendFrom(rows: readonly UsageRow[], now = Date.now()): Spend {
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const out: Spend = { today: 0, month: 0, pages: 0, tokensIn: 0, tokensOut: 0, unpriced: 0 };
  for (const r of rows) {
    if (!r.day.startsWith(month)) continue;
    out.pages += 1;
    out.tokensIn += r.input + r.cacheRead;
    out.tokensOut += r.output;
    if (r.cost === null) { out.unpriced += 1; continue; }
    out.month += r.cost;
    if (r.day === today) out.today += r.cost;
  }
  return out;
}

/** Dollars the way people read them: $0.42, < $0.01, $12.00. */
export function dollars(v: number): string {
  if (v > 0 && v < 0.01) return '< $0.01';
  return `$${v.toFixed(2)}`;
}

/** One reading's cost, which is mostly a fraction of a cent: $0.0003, < $0.0001, $0.02. */
export function pageDollars(v: number): string {
  if (v >= 0.01) return `$${v.toFixed(2)}`;
  if (v > 0 && v < 0.0001) return '< $0.0001';
  return `$${v.toFixed(4)}`;
}

const WHERE = "ICOR Handwriting's settings, under Advanced, on this device";

export type LimitVerdict = { ok: true; warning: string | null } | { ok: false; message: string };

const WARN_AT = 0.8;

/** May the next reading go out, and is a limit close. */
export function checkLimits(spend: Spend, limits: SpendLimits): LimitVerdict {
  if (limits.dailyUsd > 0 && spend.today >= limits.dailyUsd) {
    return { ok: false, message: `You reached your daily spending limit for reading handwriting: ${dollars(spend.today)} of ${dollars(limits.dailyUsd)} today. It starts again tomorrow, or raise it in ${WHERE}.` };
  }
  if (limits.monthlyUsd > 0 && spend.month >= limits.monthlyUsd) {
    return { ok: false, message: `You reached your monthly spending limit for reading handwriting: ${dollars(spend.month)} of ${dollars(limits.monthlyUsd)} this month. It starts again next month, or raise it in ${WHERE}.` };
  }
  let warning: string | null = null;
  if (limits.dailyUsd > 0 && spend.today >= limits.dailyUsd * WARN_AT) warning = `${dollars(spend.today)} of your ${dollars(limits.dailyUsd)} daily limit used.`;
  else if (limits.monthlyUsd > 0 && spend.month >= limits.monthlyUsd * WARN_AT) warning = `${dollars(spend.month)} of your ${dollars(limits.monthlyUsd)} monthly limit used.`;
  return { ok: true, warning };
}

/** Today and the month against their limits, for under a reading and in the settings. */
export function spendLine(spend: Spend, limits: SpendLimits): string {
  const part = (label: string, used: number, limit: number): string => (limit > 0 ? `${label} ${dollars(used)} of ${dollars(limit)}` : `${label} ${dollars(used)}, no limit`);
  return `${part('Today', spend.today, limits.dailyUsd)} · ${part('this month', spend.month, limits.monthlyUsd)}`;
}

const count = (v: number): string => v.toLocaleString('en-US');

/** What one reading cost: the dollars and the tokens behind them. */
export function readingLine(row: UsageRow): string {
  const tokens = `${count(row.input + row.cacheRead)} tokens in, ${count(row.output)} out`;
  return row.cost === null ? `This reading: ${tokens}, price not known` : `This reading: ${pageDollars(row.cost)} (${tokens})`;
}

/** The month's use, for the settings. */
export function monthLine(spend: Spend): string {
  if (!spend.pages) return 'Nothing read with your key this month.';
  const pages = `${spend.pages} ${spend.pages === 1 ? 'reading' : 'readings'}`;
  const unpriced = spend.unpriced ? `, ${spend.unpriced} of them with a model whose price is not known` : '';
  return `This month: ${pages}, ${count(spend.tokensIn)} tokens in, ${count(spend.tokensOut)} out${unpriced}.`;
}

/** The words for a model the price table does not know, while a limit is on. */
export function unpricedModelMessage(model: string): string {
  return `ICOR Handwriting does not know what ${model} costs, so your spending limit could not count it. Leave the model empty for the default, name one it knows, or set both limits to 0 in ${WHERE} to turn them off.`;
}
