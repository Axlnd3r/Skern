// The round context the keeper serves at `GET {keeper}/context/:id` (keeper/src/relay.ts): the ticker, the
// tolerance T and the recent real candles as int bp relative to the round's P0, oldest first. The app uses it only
// to show the history left of the draw chart. It carries no price and the app never asks for one.
//
// The keeper is untrusted input: the answer is validated strictly here (exact types, integers, bounded sizes and
// sane candles) and anything else is "unavailable" (null). A local type is used on purpose: the app does not import
// from agents/.

import { keeperGetJson, type KeeperDeps } from "./keeperGet";

export type HistoryCandle = { close: number; high: number; low: number };

/** Optional timing metadata the keeper may add (Task 24). Each field is validated on its own; an invalid one is dropped. */
export type ContextMeta = {
  /** Candle length in seconds (60..86400). */
  candleSec?: number;
  /** Unix seconds: the end of the newest complete history candle on the candle grid (in the round's clock, already shifted in a replay). It is not the P0 time: P0 comes from a later bar. */
  historyEndTs?: number;
  /** "replay": a past session shifted to now. "live": the market as it is. */
  mode?: "live" | "replay";
};

/** What the app keeps of the context: the history (the chain's own T is used for the round, never this one) and the optional metadata. */
export type RoundContextView = { T: number; history: HistoryCandle[] } & ContextMeta;

export const MIN_CANDLE_SEC = 60;
export const MAX_CANDLE_SEC = 86_400;

/** The optional fields, each checked alone: a bad one is left out, the context stays usable. */
export function parseContextMeta(o: Record<string, unknown>): ContextMeta {
  const meta: ContextMeta = {};
  if (isInt(o.candleSec) && o.candleSec >= MIN_CANDLE_SEC && o.candleSec <= MAX_CANDLE_SEC) meta.candleSec = o.candleSec;
  if (isInt(o.historyEndTs) && o.historyEndTs >= 0) meta.historyEndTs = o.historyEndTs;
  if (o.mode === "live" || o.mode === "replay") meta.mode = o.mode;
  return meta;
}

/** At most this many candles are accepted (the keeper stores about 23). */
export const MAX_HISTORY = 60;
/** A history move beyond +-1 000 000 bp (10 000%) is not a plausible bar: treated as bad data. */
export const MAX_ABS_BP = 1_000_000;
const INT32_MAX = 2147483647;

export const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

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
  return { T: o.T, history, ...parseContextMeta(o) };
}

export type ContextDeps = KeeperDeps;

/** GET /context/:id, validated. Never throws; null for anything that is not a valid context. */
export async function fetchRoundContext(deps: ContextDeps, id: bigint): Promise<RoundContextView | null> {
  if (id <= 0n) return null;
  const json = await keeperGetJson(deps, `/context/${id.toString()}`);
  return json === null ? null : parseRoundContext(json);
}

/** What the draw chart is told about the history: still loading, not available (no round, keeper down, 404, bad data), or ready. */
export type HistoryState =
  | { status: "loading" }
  | { status: "unavailable" }
  | ({ status: "ready"; history: HistoryCandle[] } & ContextMeta);

/** The ready state for a validated context: the history and the metadata the keeper sent (T is not kept: the chain's T is used). */
export function readyState(ctx: RoundContextView): HistoryState {
  return {
    status: "ready",
    history: ctx.history,
    ...(ctx.candleSec !== undefined ? { candleSec: ctx.candleSec } : {}),
    ...(ctx.historyEndTs !== undefined ? { historyEndTs: ctx.historyEndTs } : {}),
    ...(ctx.mode !== undefined ? { mode: ctx.mode } : {}),
  };
}
