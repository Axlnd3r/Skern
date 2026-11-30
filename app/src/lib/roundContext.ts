// The round context the keeper serves at `GET {keeper}/context/:id` (keeper/src/relay.ts): the ticker, the
// tolerance T and the recent real candles as int bp relative to the round's P0, oldest first. The app uses it only
// to show the history left of the draw chart. It carries no price and the app never asks for one.
//
// The keeper is untrusted input: the answer is validated strictly here (exact types, integers, bounded sizes and
// sane candles) and anything else is "unavailable" (null). A local type is used on purpose: the app does not import
// from agents/.

export type HistoryCandle = { close: number; high: number; low: number };

/** What the app keeps of the context: the history (the chain's own T is used for the round, never this one). */
export type RoundContextView = { T: number; history: HistoryCandle[] };

/** At most this many candles are accepted (the keeper stores about 23). */
export const MAX_HISTORY = 60;
/** A history move beyond +-1 000 000 bp (10 000%) is not a plausible bar: treated as bad data. */
const MAX_ABS_BP = 1_000_000;
const INT32_MAX = 2147483647;
/** Larger answers are ignored without parsing. */
const MAX_BODY_CHARS = 100_000;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

function parseCandle(raw: unknown): HistoryCandle | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { close, high, low } = raw as Record<string, unknown>;
  if (!isInt(close) || !isInt(high) || !isInt(low)) return null;
  if ([close, high, low].some((v) => Math.abs(v) > MAX_ABS_BP)) return null;
  if (high < low || close > high || close < low) return null;
  return { close, high, low };
}

/** Validates the keeper's answer. Null = unavailable (also for an empty history: there is nothing to show). */
export function parseRoundContext(raw: unknown): RoundContextView | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.ticker !== "string") return null;
  if (o.candleCount !== 3) return null;
  if (!isInt(o.T) || o.T < 1 || o.T > INT32_MAX) return null;
  const list = o.recentCandlesBp;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_HISTORY) return null;
  const history: HistoryCandle[] = [];
  for (const item of list) {
    const c = parseCandle(item);
    if (c === null) return null;
    history.push(c);
  }
  return { T: o.T, history };
}

export type ContextDeps = {
  fetch: typeof fetch;
  /** From `parseKeeperUrl`; undefined means not configured. */
  baseUrl: string | undefined;
  timeoutMs: number;
};

/** GET /context/:id, validated. Never throws; null for anything that is not a valid context. */
export async function fetchRoundContext(deps: ContextDeps, id: bigint): Promise<RoundContextView | null> {
  if (deps.baseUrl === undefined || id <= 0n) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs);
  try {
    const res = await deps.fetch(`${deps.baseUrl}/context/${id.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      signal: ctl.signal,
    });
    if (res.status !== 200) return null;
    const text = await res.text();
    if (text.length > MAX_BODY_CHARS) return null;
    return parseRoundContext(JSON.parse(text) as unknown);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** What the draw chart is told about the history: still loading, not available (no round, keeper down, 404, bad data), or ready. */
export type HistoryState = { status: "loading" } | { status: "unavailable" } | { status: "ready"; history: HistoryCandle[] };
