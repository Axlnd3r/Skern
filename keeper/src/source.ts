// Price feed plumbing between a market-data provider and the keeper: the one p0 scale, bars -> real candles,
// bars -> (P0, T) for a new round, a labeled replay wrapper, and the licence-safe source URL.
//
// P0 SCALE (the only one): the on-chain `p0` is `round(price * 1_000_000)` (price in micro-units of the quote
// currency, a plain uint256). `toBps` takes a float p0, so the keeper converts once with `p0ToFloat`
// (`Number(p0) / 1e6`) and everything after `toBps` is integer bp. The contract never interprets p0.
//
// Licensing: provider data may not be redistributed. Only integer bp moves relative to P0 leave this module
// (candles, T). Raw prices are never logged and never put into a source URL.
import { toBps, computeT } from "./t";
import { MIN_LAST_SAMPLES, buildCandles, candleFromSamples, type Bar, type CandleSource } from "./candles";
import type { RoundConfig } from "./rounds";
import type { Candle, Path } from "../../shared/score";

export const P0_SCALE = 1_000_000n;
const P0_SCALE_NUM = 1_000_000;
/** Provider bars are one minute long; a sample is taken at the last second of the bar (its close). */
export const BAR_SEC = 60;
/** A newest bar older than this means the market is closed or the feed is stale: do not open a round on it. */
const MAX_STALE_SEC = 600;

export class DataError extends Error {
  constructor(
    readonly code: "NO_DATA" | "STALE" | "BAD_DATA",
    message: string,
  ) {
    super(message);
    this.name = "DataError";
  }
}

/** A provider behind `CandleSource`, plus what the keeper needs to label the data it posted. */
export interface PriceFeed extends CandleSource {
  /** "live" = candles of the real current session; "replay" = historical candles shifted into the present. */
  readonly mode: "live" | "replay";
  /** Generic attribution page of the provider (no symbol, no prices). */
  readonly attributionBase: string;
  /** Extra query parameters of the attribution URL (for example `feed=iex`). No prices, no symbols. */
  readonly attributionParams: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------------------------------------- p0 scale

/** Price (float, provider unit) -> on-chain p0. Throws on a non-finite or non-positive price. */
export function priceToP0(price: number): bigint {
  if (!Number.isFinite(price) || price <= 0) throw new DataError("BAD_DATA", "price must be finite and > 0");
  const scaled = Math.round(price * P0_SCALE_NUM);
  if (!Number.isSafeInteger(scaled) || scaled < 1) throw new DataError("BAD_DATA", "price out of range for the p0 scale");
  return BigInt(scaled);
}

/** On-chain p0 -> float for `toBps`. Throws if it cannot be represented exactly. */
export function p0ToFloat(p0: bigint): number {
  if (typeof p0 !== "bigint" || p0 < 1n || p0 > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new DataError("BAD_DATA", "p0 must be a bigint in 1..2^53-1");
  }
  return Number(p0) / P0_SCALE_NUM;
}

/** `bytes32` ticker -> string (trailing zero bytes stripped), the inverse of `stringToHex(t, {size: 32})`. */
export function tickerFromBytes32(b: string): string {
  if (!/^0x[0-9a-fA-F]{64}$/.test(b)) throw new Error("ticker must be 32 bytes of hex");
  const bytes = Buffer.from(b.slice(2), "hex");
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return bytes.subarray(0, end).toString("utf8");
}

// ---------------------------------------------------------------------------------------------- bars -> candles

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
 * The three real candles of a round from one-minute bars. `p0` is the on-chain value of THIS round and
 * `startTs` its `marketEnd`: callers must take both from the same `getRound(id)` result.
 *
 * Each bar contributes one sample (its close, at the last second of the minute) to `buildCandles`, which
 * takes `close` = mean of the last 5 samples of the interval. The bar highs and lows then widen each
 * candle's high/low (widening keeps the path valid). An interval with fewer than 5 bars is NO_DATA: the
 * keeper never fills gaps or invents a candle.
 */
export function barsToCandles(bars: readonly Bar[], p0: bigint, startTs: number, intervalSec: number): Path {
  const p0f = p0ToFloat(p0);
  if (startTs % BAR_SEC !== 0 || intervalSec % BAR_SEC !== 0) {
    throw new DataError("BAD_DATA", "the candle window is not aligned to the one-minute bar grid");
  }
  const end = startTs + 3 * intervalSec;
  const inside = bars.filter((b) => b.t >= startTs && b.t + BAR_SEC <= end);
  for (const b of inside) checkBar(b);
  const samples = inside.map((b) => ({ t: b.t + BAR_SEC - 1, p: toBps(b.close, p0f) }));
  let path: Path;
  try {
    path = buildCandles(samples, startTs, intervalSec);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/^buildCandles: interval \d+ has \d+ samples/.test(msg)) throw new DataError("NO_DATA", msg);
    throw e;
  }
  const widened = path.map((c, i) => {
    const from = startTs + i * intervalSec;
    return widenWithBars(c, inside, from, from + intervalSec, p0f);
  });
  return [widened[0], widened[1], widened[2]] as unknown as Path;
}

/** `c` with high/low widened by the bar highs/lows of the bars that start in `[from, to)` (widening keeps it valid). */
function widenWithBars(c: Candle, bars: readonly Bar[], from: number, to: number, p0f: number): Candle {
  let high = c.high;
  let low = c.low;
  for (const b of bars) {
    if (b.t < from || b.t >= to) continue;
    high = Math.max(high, toBps(b.high, p0f));
    low = Math.min(low, toBps(b.low, p0f));
  }
  return { close: c.close, high, low };
}

/** A real candle for the live endpoint: `open_1 = 0`, `open_i = close_(i-1)`, all int bp relative to P0. */
export interface LiveCandle extends Candle {
  open: number;
  /** True once the candle equals what `barsToCandles` (so `postCandles`) will produce for it. */
  complete: boolean;
}

/**
 * The real candles of a round as far as the one-minute `bars` reach at `nowSec`, for `GET /live/:id`. Same window,
 * same bar filter, same per-candle aggregation (`candleFromSamples`) and same widening as `barsToCandles`, so a
 * `complete` candle is exactly the candle `postCandles` posts. A candle that has bars but is still forming (or whose
 * data may still arrive: it ended less than `delaySec` ago, the loop's `dataDelaySec`) has `complete: false` and is
 * built from the bars there are; the list stops at the first candle with no bar yet. A candle is complete only when
 * every earlier one is, its interval ended `delaySec` ago and it holds at least 5 bars (the settlement minimum).
 * Throws `DataError` (BAD_DATA) on an invalid bar, like `barsToCandles`.
 */
export function liveCandles(bars: readonly Bar[], p0: bigint, startTs: number, intervalSec: number, nowSec: number, delaySec: number): LiveCandle[] {
  const p0f = p0ToFloat(p0);
  if (startTs % BAR_SEC !== 0 || intervalSec % BAR_SEC !== 0) {
    throw new DataError("BAD_DATA", "the candle window is not aligned to the one-minute bar grid");
  }
  const end = startTs + 3 * intervalSec;
  const inside = bars.filter((b) => b.t >= startTs && b.t + BAR_SEC <= end && b.t + BAR_SEC <= nowSec);
  for (const b of inside) checkBar(b);
  const samples = inside.map((b) => ({ t: b.t + BAR_SEC - 1, p: toBps(b.close, p0f) })).sort((a, b) => a.t - b.t);
  const out: LiveCandle[] = [];
  let open = 0; // open_1 = P0 = 0 bp
  let prevComplete = true;
  for (let i = 0; i < 3; i++) {
    const from = startTs + i * intervalSec;
    const to = from + intervalSec;
    const inInterval = samples.filter((s) => s.t >= from && s.t < to);
    if (inInterval.length === 0) break;
    const c = widenWithBars(candleFromSamples(inInterval, open), inside, from, to, p0f);
    const complete: boolean = prevComplete && to + delaySec <= nowSec && inInterval.length >= MIN_LAST_SAMPLES;
    out.push({ open, close: c.close, high: c.high, low: c.low, complete });
    prevComplete = complete;
    open = c.close;
  }
  return out;
}

/** Close of the last bar of every COMPLETE `intervalSec` bucket before `now`, oldest first. */
export function closesPerInterval(bars: readonly Bar[], intervalSec: number, now: number): number[] {
  const byBucket = new Map<number, Bar>();
  for (const b of [...bars].sort((x, y) => x.t - y.t)) {
    const start = Math.floor(b.t / intervalSec) * intervalSec;
    if (start + intervalSec > now) continue; // partial bucket
    byBucket.set(start, b);
  }
  return [...byBucket.keys()].sort((a, b) => a - b).map((k) => (byBucket.get(k) as Bar).close);
}

// ---------------------------------------------------------------------------------------------- planning a round

export interface RoundTemplate {
  ticker: string;
  candleSec: number;
  commitSec: number;
  revealSec: number;
  marketSec: number;
  /** Delay between `now` and the start of the commit window (the open transaction lands a block or two later). */
  leadSec: number;
  /** `marketEnd` is rounded up to a multiple of this (default 60, the bar length) by lengthening the commit window. */
  alignSec?: number;
  /** `settleDeadline = marketEnd + 3*candleSec + settleGraceSec`. */
  settleGraceSec: number;
  entryStake: bigint;
  /** How much history to fetch for T (default `24 * candleSec`). */
  historySec?: number;
  /** Fewest complete candle closes needed for T (default 4). */
  minCloses?: number;
}

/** The four absolute timestamps (unix seconds) of a round opened at chain time `now`. */
export function roundTimes(t: RoundTemplate, now: number): Pick<RoundConfig, "commitEnd" | "revealEnd" | "marketEnd" | "settleDeadline"> {
  let commitEnd = now + t.leadSec + t.commitSec;
  // Candle 1 opens at marketEnd and the provider's bars sit on a minute grid: unless marketEnd is a multiple of
  // the bar length, every candle would own one whole bar less (4 instead of 5 in a 5-minute candle) and could
  // never be built. The commit window absorbs the padding (so it lasts commitSec to commitSec + 59 s); the
  // reveal and market windows keep their exact length.
  const align = t.alignSec ?? BAR_SEC;
  const rem = (commitEnd + t.revealSec + t.marketSec) % align;
  if (rem !== 0) commitEnd += align - rem;
  const revealEnd = commitEnd + t.revealSec;
  const marketEnd = revealEnd + t.marketSec;
  return { commitEnd, revealEnd, marketEnd, settleDeadline: marketEnd + 3 * t.candleSec + t.settleGraceSec };
}

/** At most this many history candles are kept per round (the agents read the last 50 anyway). */
export const MAX_HISTORY_CANDLES = 50;

/**
 * The complete `intervalSec` candles in `[fromTs, now)`, oldest first, as integer bp relative to `p0` (the on-chain
 * value of the round they belong to): close = close of the last bar of the interval, high / low = the extremes of the
 * bar highs / lows. At most `MAX_HISTORY_CANDLES` (the newest ones). Only bp leave this function, never a price.
 *
 * Only the contiguous newest run of complete intervals is returned (see `historyCandlesWithEnd`).
 *
 * "Complete" means the interval starts at or after `fromTs` (the start of the fetch: an interval cut off there has
 * understated extremes), ends at or before `now` (the current partial interval is ignored, like in
 * `closesPerInterval`), and holds every one of its `intervalSec / BAR_SEC` one-minute bars (a gap would understate
 * high/low, so that interval is left out rather than invented).
 */
export function historyCandles(bars: readonly Bar[], intervalSec: number, fromTs: number, now: number, p0: bigint): Candle[] {
  return historyCandlesWithEnd(bars, intervalSec, fromTs, now, p0).candles;
}

/**
 * `historyCandles` plus `endTs`: the end (unix seconds, exclusive) of the newest history candle, in the clock of the
 * bars (a replay feed has already shifted them to the present). Undefined when there is no candle.
 */
export function historyCandlesWithEnd(
  bars: readonly Bar[],
  intervalSec: number,
  fromTs: number,
  now: number,
  p0: bigint,
): { candles: Candle[]; endTs: number | undefined } {
  const p0f = p0ToFloat(p0);
  const perInterval = Math.floor(intervalSec / BAR_SEC);
  const byBucket = new Map<number, Map<number, Bar>>();
  for (const b of bars) {
    if (b.t % BAR_SEC !== 0) continue; // an off-grid bar must not fill the slot of a missing on-grid minute
    const start = Math.floor(b.t / intervalSec) * intervalSec;
    if (start < fromTs || start + intervalSec > now) continue; // cut off at the start, or still running
    let m = byBucket.get(start);
    if (!m) byBucket.set(start, (m = new Map()));
    m.set(b.t, b); // one bar per timestamp
  }
  // Only the CONTIGUOUS newest tail counts: walking back from the newest complete interval, stop at the first gap
  // (an incomplete or missing interval). The app labels candle k as `endTs - back * intervalSec`, and the agents read
  // the list as consecutive candles, so a candle older than a gap would be mislabeled or misread.
  const complete = [...byBucket.keys()].filter((k) => (byBucket.get(k) as Map<number, Bar>).size === perInterval).sort((x, y) => x - y);
  const tail: number[] = [];
  for (let i = complete.length - 1; i >= 0 && tail.length < MAX_HISTORY_CANDLES; i--) {
    const k = complete[i] as number;
    if (tail.length > 0 && k !== (tail[0] as number) - intervalSec) break;
    tail.unshift(k);
  }
  const out: Candle[] = tail.map((k) => {
    const inB = [...(byBucket.get(k) as Map<number, Bar>).values()].sort((x, y) => x.t - y.t);
    return {
      close: toBps((inB[inB.length - 1] as Bar).close, p0f),
      high: toBps(Math.max(...inB.map((x) => x.high)), p0f),
      low: toBps(Math.min(...inB.map((x) => x.low)), p0f),
    };
  });
  const lastStart = tail[tail.length - 1];
  return { candles: out, endTs: lastStart === undefined ? undefined : lastStart + intervalSec };
}

/**
 * Builds the config of the next round from recent bars: P0 = close of the newest bar (must be fresh),
 * T = `computeT` over the closes of the complete `candleSec` intervals. Throws `DataError` when there is no
 * usable data (nothing is opened then).
 */
export async function planRound(t: RoundTemplate, feed: PriceFeed, now: number): Promise<RoundConfig> {
  return (await planRoundWithHistory(t, feed, now)).config;
}

/**
 * `planRound` plus the pre-round history of the SAME bars (no second provider call), as int32 bp relative to the
 * new round's P0. If the history cannot be converted (absurd prices) it is empty; the round still opens.
 */
export async function planRoundWithHistory(
  t: RoundTemplate,
  feed: PriceFeed,
  now: number,
): Promise<{ config: RoundConfig; historyBp: Candle[]; historyEndTs?: number }> {
  const history = t.historySec ?? 24 * t.candleSec;
  const fromTs = now - history;
  const bars = await feed.bars(t.ticker, fromTs, now, BAR_SEC);
  if (bars.length === 0) throw new DataError("NO_DATA", "the feed returned no bars; not opening a round");
  for (const b of bars) checkBar(b);
  const sorted = [...bars].sort((a, b) => a.t - b.t);
  const newest = sorted[sorted.length - 1] as Bar;
  if (now - newest.t > MAX_STALE_SEC) throw new DataError("STALE", "the newest bar is too old (market closed?); not opening a round");
  const closes = closesPerInterval(sorted, t.candleSec, now);
  const need = t.minCloses ?? 4;
  if (closes.length < need) throw new DataError("NO_DATA", `only ${closes.length} complete candle closes, need ${need}; not opening a round`);
  const config: RoundConfig = {
    ticker: t.ticker,
    p0: priceToP0(newest.close),
    T: computeT(closes),
    candleSec: t.candleSec,
    entryStake: t.entryStake,
    ...roundTimes(t, now),
  };
  let historyBp: Candle[];
  let historyEndTs: number | undefined;
  try {
    ({ candles: historyBp, endTs: historyEndTs } = historyCandlesWithEnd(sorted, t.candleSec, fromTs, now, config.p0));
  } catch {
    historyBp = [];
    historyEndTs = undefined;
  }
  return { config, historyBp, ...(historyEndTs !== undefined ? { historyEndTs } : {}) };
}

// ---------------------------------------------------------------------------------------------- source URL, replay

/**
 * The `sourceUrl` handed to `postCandles` (its keccak is the on-chain `sourceHash`). Generic attribution:
 * provider page, feed, mode and the time window; no symbol and no price, so no provider data is republished.
 */
export function sourceUrlFor(feed: PriceFeed, fromTs: number, toTs: number): string {
  const q = new URLSearchParams({ ...feed.attributionParams, mode: feed.mode, from: String(fromTs), to: String(toTs) });
  return `${feed.attributionBase}?${q.toString()}`;
}

/**
 * Serves historical bars as if they were current: a request for `[from, to)` is answered with the bars of
 * `[from - offsetSec, to - offsetSec)`, timestamps shifted forward by `offsetSec`. Used to run labeled "replay"
 * demo rounds outside the US session. The mode and the offset appear in `sourceUrlFor`.
 */
export function replayFeed(inner: PriceFeed, offsetSec: number): PriceFeed {
  if (!Number.isSafeInteger(offsetSec) || offsetSec <= 0 || offsetSec % BAR_SEC !== 0) {
    throw new Error("replay offset must be a positive whole number of minutes, in seconds (it must keep the bar grid)");
  }
  return {
    mode: "replay",
    attributionBase: inner.attributionBase,
    attributionParams: { ...inner.attributionParams, replay_offset: String(offsetSec) },
    async bars(ticker, fromTs, toTs, intervalSec) {
      const bars = await inner.bars(ticker, fromTs - offsetSec, toTs - offsetSec, intervalSec);
      return bars.map((b) => ({ ...b, t: b.t + offsetSec }));
    },
  };
}
