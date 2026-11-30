// The live candles of a round, served by `GET /live/:id` (see relay.ts): after the market closes the round's 3 real
// candles form over `3 * candleSec`, and the app shows them growing next to the player's drawing.
//
// The candles come from the same code the keeper settles with (`liveCandles` in source.ts, which shares the
// per-candle aggregation with `buildCandles` / `barsToCandles`), so a candle marked `complete` equals the candle
// `postCandles` will post. Only integers in bp relative to the round's P0 leave here: never p0, never a price.
//
// Provider budget: at most ONE feed call per round per `minIntervalSec` (default 60) however many browsers poll.
// Requests that arrive while a fetch is running share it (single flight). A failed fetch counts as a call too (no
// retry before the interval is over) and the last good answer keeps being served with its own `asOf`; with none
// yet the answer is UNAVAILABLE (503). After `candlesEnd + delaySec`, once all 3 candles are complete, the answer
// is cached for good (it cannot change any more) and costs nothing. A round that never completes (a missing bar, a
// closed session, a void round) stops being read once it is past its `settleDeadline` (or the loop gave up on it):
// from then on the last cached value is served for good (503 if there never was one), so it cannot burn the
// provider's daily budget. A request never waits longer than `waitMs` for a feed read: it gets the cached value
// (or 503) while the read carries on for the next request.
import type { Bar } from "./candles";
import { BAR_SEC, liveCandles, type LiveCandle, type PriceFeed } from "./source";
import type { KeeperState } from "./state";

/** The response body of `GET /live/:id`. */
export interface LiveResponse {
  /** Round id, decimal string. */
  id: string;
  ticker: string;
  mode: "live" | "replay";
  candleSec: number;
  marketEnd: number;
  /** `marketEnd + 3 * candleSec`. */
  candlesEnd: number;
  /** Unix seconds when the feed was read for this answer. */
  asOf: number;
  /** 0 to 3 candles: the ones that have at least one bar. */
  candles: LiveCandle[];
}

export type LiveResult =
  | { kind: "ok"; data: LiveResponse }
  /** No such round (or one the keeper cannot trust). */
  | { kind: "unknown" }
  /** The round exists but its market has not ended yet. */
  | { kind: "not_started" }
  /** No cached value and the feed failed. */
  | { kind: "unavailable" };

/** What the live endpoint needs of a stored round. `p0` stays inside the keeper. */
export interface LiveRound {
  ticker: string;
  p0: bigint;
  marketEnd: number;
  candleSec: number;
  /** After this (unix seconds) the candles can no longer be posted: the feed is not read any more. */
  settleDeadline: number;
  /** The loop ended this round without settling it (missed deadline, different candles posted, id mismatch). */
  abandoned?: boolean;
}

/** The round the keeper opened as `id`, or undefined (same rules as `roundContextFromState`). */
export function liveRoundFromState(state: KeeperState, id: bigint): LiveRound | undefined {
  const rec = state.rounds.find((r) => r.id !== undefined && r.id === id.toString() && r.outcome !== "id_mismatch");
  if (!rec) return undefined;
  return {
    ticker: rec.cfg.ticker,
    p0: BigInt(rec.cfg.p0),
    marketEnd: rec.cfg.marketEnd,
    candleSec: rec.cfg.candleSec,
    settleDeadline: rec.cfg.settleDeadline,
    abandoned: rec.stage === "done" && rec.outcome !== undefined && rec.outcome !== "settled",
  };
}

export interface LiveOptions {
  feed: PriceFeed;
  roundOf: (id: bigint) => LiveRound | undefined;
  /** Wall clock in ms (injectable). Provider timestamps are wall clock, so this is not the chain time. */
  nowMs?: () => number;
  /**
   * The loop's `dataDelaySec`: a candle is complete only this long after its interval ended. Default 60, and it must
   * be at least 60 (the bar length): a bar that starts inside an interval ends at most 60 s after it, and the parity
   * with `postCandles` (which reads the window `delaySec` after it ended) needs every bar of the interval in by then.
   */
  delaySec?: number;
  /** A request waits at most this long (ms) for a feed read, then answers from the cache. Default 10 000. */
  waitMs?: number;
  /** Minimum time between two feed calls for one round. Default 60. */
  minIntervalSec?: number;
  log?: (msg: string) => void;
}

interface Slot {
  value?: LiveResponse;
  /** Wall clock (ms) of the last feed call, successful or not. */
  attemptedAt?: number;
  inflight?: Promise<void>;
  permanent?: boolean;
}

export interface LiveService {
  get(id: bigint): Promise<LiveResult>;
}

const copyOf = (v: LiveResponse): LiveResponse => ({ ...v, candles: v.candles.map((c) => ({ ...c })) });

export function createLiveService(opts: LiveOptions): LiveService {
  const nowMs = opts.nowMs ?? (() => Date.now());
  const delaySec = opts.delaySec ?? 60;
  if (!Number.isFinite(delaySec) || delaySec < BAR_SEC) throw new Error(`createLiveService: delaySec must be at least ${BAR_SEC}`);
  const waitMs = opts.waitMs ?? 10_000;
  const minMs = (opts.minIntervalSec ?? 60) * 1000;
  const log = opts.log ?? (() => {});
  const slots = new Map<string, Slot>();

  async function refresh(slot: Slot, id: bigint, round: LiveRound): Promise<void> {
    const candlesEnd = round.marketEnd + 3 * round.candleSec;
    const at = nowMs();
    slot.attemptedAt = at;
    const nowSec = Math.floor(at / 1000);
    try {
      // The same window the settlement path reads, so a throttle or cache below sees the same request.
      const bars: Bar[] = await opts.feed.bars(round.ticker, round.marketEnd, candlesEnd, BAR_SEC);
      const candles = liveCandles(bars, round.p0, round.marketEnd, round.candleSec, nowSec, delaySec);
      slot.value = {
        id: id.toString(),
        ticker: round.ticker,
        mode: opts.feed.mode,
        candleSec: round.candleSec,
        marketEnd: round.marketEnd,
        candlesEnd,
        asOf: nowSec,
        candles,
      };
      slot.permanent = nowSec >= candlesEnd + delaySec && candles.length === 3 && candles.every((c) => c.complete);
    } catch (e) {
      // Never log the message of a provider error that could carry request details; the class name is enough.
      log(`live ${id}: feed read failed (${e instanceof Error ? e.name : "error"}); serving ${slot.value ? "the last value" : "nothing"}`);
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
    async get(id: bigint): Promise<LiveResult> {
      const round = opts.roundOf(id);
      if (!round) return { kind: "unknown" };
      const nowSec = Math.floor(nowMs() / 1000);
      if (nowSec < round.marketEnd) return { kind: "not_started" };

      const key = id.toString();
      let slot = slots.get(key);
      if (!slot) {
        slot = {};
        slots.set(key, slot);
      }
      const over = nowSec > round.settleDeadline || round.abandoned === true;
      if (!slot.permanent && !over) {
        if (slot.inflight) {
          await waitBounded(slot.inflight);
        } else if (slot.attemptedAt === undefined || nowMs() - slot.attemptedAt >= minMs) {
          const s = slot;
          s.inflight = refresh(s, id, round).finally(() => {
            s.inflight = undefined;
          });
          await waitBounded(s.inflight);
        }
      }
      return slot.value ? { kind: "ok", data: copyOf(slot.value) } : { kind: "unavailable" };
    },
  };
}
