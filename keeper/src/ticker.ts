// The live ticker of the app's Home page, served by `GET /ticker` (see relay.ts): the newest 5-minute candles of the
// demo ticker, always moving while someone watches. It is NOT a round: nothing here touches the chain.
//
// Only integers in bp leave this module, relative to the OPEN of the first returned candle (so `candles[0].open ===
// 0`): never a price, never a round's p0. That keeps the provider's data from being republished (same rule as
// source.ts / live.ts) while the app can still draw a real-looking chart and the percent move.
//
// Provider budget (the provider is Twelve Data, free plan: 800 credits/day):
//   - lazy: no request for `/ticker` means no provider read at all;
//   - at most ONE provider read per `minIntervalSec` (default 150, so at most 576 reads a day even when the page is
//     watched around the clock), however many browsers poll. A failed read counts as a read: no retry before the
//     interval is over;
//   - single flight: requests that arrive while a read runs share it. A request waits at most `waitMs` for it, then
//     answers from the cache (or 503) while the read carries on for the next request.
// The last good answer keeps being served after a failed read (its `asOf` tells the app how old it is). A read whose
// newest bar is older than `maxAgeSec` (market closed, feed stale) is not a good read: it is treated as a failure, so
// a cold start outside the session answers 503 instead of a frozen chart labeled live. Use the replay feed to run
// the ticker outside US hours (mode "replay" is passed through to the app).
import { toBps } from "./t";
import type { Bar } from "./candles";
import { BAR_SEC, DataError, type PriceFeed } from "./source";

/** At most this many candles are returned (the newest). */
export const MAX_TICKER_CANDLES = 48;
export const TICKER_CANDLE_SEC = 300;
export const DEFAULT_TICKER_MIN_INTERVAL_SEC = 150;
/** A newest bar older than this makes a read "stale" (not a good read). */
export const DEFAULT_TICKER_MAX_AGE_SEC = 900;
/** `TICKER_MIN_INTERVAL_SEC` below this is refused: it would burn the provider's daily quota. */
export const MIN_ALLOWED_INTERVAL_SEC = 30;

/** One candle of `/ticker`: all int bp relative to the open of the first returned candle. */
export interface TickerCandle {
  /** Unix seconds, start of the candle. */
  t: number;
  open: number;
  close: number;
  high: number;
  low: number;
}

/** The response body of `GET /ticker` (the shared interface of plan Task 30; field names are fixed). */
export interface TickerResponse {
  ticker: string;
  mode: "live" | "replay";
  candleSec: number;
  /** Unix seconds of the newest bar used. */
  asOf: number;
  /** Unix seconds after which a new provider read may happen. */
  nextUpdateSec: number;
  candles: TickerCandle[];
}

export type TickerResult = { kind: "ok"; data: TickerResponse } | { kind: "unavailable" };

function checkBar(b: Bar): void {
  if (!Number.isSafeInteger(b.t) || b.t <= 0) throw new DataError("BAD_DATA", "bar with a bad timestamp");
  for (const v of [b.open, b.high, b.low, b.close]) {
    if (!Number.isFinite(v) || v <= 0) throw new DataError("BAD_DATA", "bar with a non-positive or non-finite price");
  }
  if (b.high < Math.max(b.open, b.close) || b.low > Math.min(b.open, b.close)) {
    throw new DataError("BAD_DATA", "bar whose high/low do not contain its open and close");
  }
}

/**
 * One-minute bars -> the newest `maxCandles` candles of `candleSec`, as int bp relative to the open of the first
 * returned candle. Pure and deterministic.
 *
 * - An off-grid bar (`t` not a multiple of 60) is ignored, as in `historyCandlesWithEnd`: it must not fill the slot of
 *   a missing minute. A bar that starts after `nowSec` is ignored. One bar per timestamp (the later one wins).
 * - Only the CONTIGUOUS newest run of candle buckets counts (a bucket with no bar at all ends the run), so the
 *   candle times are consecutive. The newest candle may still be forming; a candle with a missing minute is shown
 *   from the bars there are (display only, nothing is posted).
 * - open = open of the candle's first bar, close = close of its last bar, high/low = extremes of the bar highs/lows
 *   (then widened to include open and close). The base is the open of the first bar of the first returned candle.
 * - Throws `DataError` (BAD_DATA) on an invalid bar or an unrepresentable move. Returns undefined when no bar remains.
 */
export function tickerCandles(
  bars: readonly Bar[],
  candleSec: number,
  nowSec: number,
  maxCandles: number = MAX_TICKER_CANDLES,
): { candles: TickerCandle[]; asOf: number } | undefined {
  if (!Number.isSafeInteger(candleSec) || candleSec <= 0 || candleSec % BAR_SEC !== 0) {
    throw new Error("tickerCandles: candleSec must be a positive whole number of minutes, in seconds");
  }
  const byTs = new Map<number, Bar>();
  for (const b of bars) {
    if (b.t % BAR_SEC !== 0) continue; // off-grid
    if (b.t > nowSec) continue; // not started yet
    byTs.set(b.t, b);
  }
  const byBucket = new Map<number, Bar[]>();
  for (const b of [...byTs.values()].sort((x, y) => x.t - y.t)) {
    checkBar(b);
    const start = Math.floor(b.t / candleSec) * candleSec;
    let list = byBucket.get(start);
    if (!list) byBucket.set(start, (list = []));
    list.push(b);
  }
  const keys = [...byBucket.keys()].sort((a, b) => a - b);
  const run: number[] = [];
  for (let i = keys.length - 1; i >= 0 && run.length < maxCandles; i--) {
    const k = keys[i] as number;
    if (run.length > 0 && k !== (run[0] as number) - candleSec) break;
    run.unshift(k);
  }
  if (run.length === 0) return undefined;

  const first = (byBucket.get(run[0] as number) as Bar[])[0] as Bar;
  const base = first.open; // a float provider price; used only inside toBps below
  const candles: TickerCandle[] = run.map((k) => {
    const list = byBucket.get(k) as Bar[];
    const open = toBps((list[0] as Bar).open, base);
    const close = toBps((list[list.length - 1] as Bar).close, base);
    const high = Math.max(toBps(Math.max(...list.map((x) => x.high)), base), open, close);
    const low = Math.min(toBps(Math.min(...list.map((x) => x.low)), base), open, close);
    return { t: k, open, close, high, low };
  });
  const newest = byBucket.get(run[run.length - 1] as number) as Bar[];
  return { candles, asOf: (newest[newest.length - 1] as Bar).t };
}

export interface TickerOptions {
  feed: PriceFeed;
  ticker: string;
  /** Wall clock in ms (injectable). Provider timestamps are wall clock. */
  nowMs?: () => number;
  /** Minimum time between two provider reads. Default 150. */
  minIntervalSec?: number;
  /** Candle length in seconds, a multiple of 60. Default 300. */
  candleSec?: number;
  /** A read whose newest bar is older than this is stale (a failure). Default 900. */
  maxAgeSec?: number;
  /** A request waits at most this long (ms) for a provider read, then answers from the cache. Default 10 000. */
  waitMs?: number;
  log?: (msg: string) => void;
}

export interface TickerService {
  get(): Promise<TickerResult>;
}

interface Good {
  mode: "live" | "replay";
  asOf: number;
  candles: TickerCandle[];
}

export function createTickerService(opts: TickerOptions): TickerService {
  const nowMs = opts.nowMs ?? (() => Date.now());
  const minSec = opts.minIntervalSec ?? DEFAULT_TICKER_MIN_INTERVAL_SEC;
  if (!Number.isFinite(minSec) || minSec <= 0) throw new Error("createTickerService: minIntervalSec must be > 0");
  const minMs = minSec * 1000;
  const candleSec = opts.candleSec ?? TICKER_CANDLE_SEC;
  if (!Number.isSafeInteger(candleSec) || candleSec <= 0 || candleSec % BAR_SEC !== 0) {
    throw new Error("createTickerService: candleSec must be a positive whole number of minutes, in seconds");
  }
  const maxAge = opts.maxAgeSec ?? DEFAULT_TICKER_MAX_AGE_SEC;
  const waitMs = opts.waitMs ?? 10_000;
  const log = opts.log ?? (() => {});

  let value: Good | undefined;
  /** Wall clock (ms) of the last provider read, successful or not. */
  let attemptedAt: number | undefined;
  let inflight: Promise<void> | undefined;

  async function refresh(): Promise<void> {
    const at = nowMs();
    attemptedAt = at;
    const nowSec = Math.floor(at / 1000);
    try {
      // The 48 newest candle buckets, up to and including the minute that is running now.
      const fromTs = Math.floor(nowSec / candleSec) * candleSec - (MAX_TICKER_CANDLES - 1) * candleSec;
      const toTs = Math.floor(nowSec / BAR_SEC) * BAR_SEC + BAR_SEC;
      const bars = await opts.feed.bars(opts.ticker, fromTs, toTs, BAR_SEC);
      const built = tickerCandles(bars, candleSec, nowSec);
      if (!built) throw new DataError("NO_DATA", "the feed returned no usable bars");
      if (nowSec - built.asOf > maxAge) throw new DataError("STALE", "the newest bar is too old (market closed?)");
      value = { mode: opts.feed.mode, asOf: built.asOf, candles: built.candles };
    } catch (e) {
      // Never log the message of a provider error that could carry request details; the class name is enough.
      log(`ticker: feed read failed (${e instanceof Error ? e.name : "error"}); serving ${value ? "the last value" : "nothing"}`);
    }
  }

  /** Waits for `p` (never rejects) for at most `waitMs`; the underlying work is not cancelled. */
  async function waitBounded(p: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    });
    try {
      await Promise.race([p, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async get(): Promise<TickerResult> {
      if (inflight) {
        await waitBounded(inflight);
      } else if (attemptedAt === undefined || nowMs() - attemptedAt >= minMs) {
        const p = refresh().finally(() => {
          if (inflight === p) inflight = undefined;
        });
        inflight = p;
        await waitBounded(p);
      }
      if (!value) return { kind: "unavailable" };
      return {
        kind: "ok",
        data: {
          ticker: opts.ticker,
          mode: value.mode,
          candleSec,
          asOf: value.asOf,
          nextUpdateSec: Math.ceil(((attemptedAt as number) + minMs) / 1000),
          candles: value.candles.map((c) => ({ t: c.t, open: c.open, close: c.close, high: c.high, low: c.low })),
        },
      };
    },
  };
}

/**
 * `DEMO_TICKER` (default AAPL) and `TICKER_MIN_INTERVAL_SEC` (at least 30; `defaultIntervalSec` when unset, 150 unless
 * the caller says otherwise: demo.ts passes 300 so settlement keeps its quota). Throws on a bad value.
 */
export function tickerSettingsFromEnv(
  env: Record<string, string | undefined>,
  defaultIntervalSec: number = DEFAULT_TICKER_MIN_INTERVAL_SEC,
): { ticker: string; minIntervalSec: number } {
  const ticker = (env.DEMO_TICKER ?? "").trim() || "AAPL";
  const raw = (env.TICKER_MIN_INTERVAL_SEC ?? "").trim();
  if (raw === "") return { ticker, minIntervalSec: defaultIntervalSec };
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < MIN_ALLOWED_INTERVAL_SEC) {
    throw new Error(`TICKER_MIN_INTERVAL_SEC must be a whole number of seconds, at least ${MIN_ALLOWED_INTERVAL_SEC}`);
  }
  return { ticker, minIntervalSec: n };
}
