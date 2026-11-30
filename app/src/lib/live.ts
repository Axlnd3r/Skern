// The live candles of a round from the keeper (GET {keeper}/live/:id, keeper/src/live.ts): after the market closes
// the 3 real candles form over 3 * candleSec. int bp relative to the round's P0 (open_1 = 0, open_i = close_(i-1)),
// never a price. The answer is untrusted and validated strictly; anything else is "not available" (null).
// The keeper caches for 60 s, so the app polls every 20 s and stops when nothing can change any more.

import { keeperGetJson, type KeeperDeps } from "./keeperGet";
import { MAX_ABS_BP, isInt } from "./roundContext";
import type { Phase } from "./round";

export type LiveCandle = { open: number; close: number; high: number; low: number; complete: boolean };

export type LiveView = {
  id: string;
  ticker: string;
  /** "replay": a past session shifted to now (a mechanism demo); "live": the real session. */
  mode: "live" | "replay";
  candleSec: number;
  marketEnd: number;
  candlesEnd: number;
  /** Unix seconds when the keeper read the feed for this answer. */
  asOf: number;
  candles: LiveCandle[];
};

/** Poll interval, and how long after candlesEnd the app keeps asking for candles that never complete. */
export const POLL_MS = 20_000;
export const POLL_GRACE_SEC = 300;

const MAX_CANDLE_SEC = 86_400;

function parseLiveCandle(raw: unknown, expectedOpen: number): LiveCandle | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { open, close, high, low, complete } = raw as Record<string, unknown>;
  if (!isInt(open) || !isInt(close) || !isInt(high) || !isInt(low) || typeof complete !== "boolean") return null;
  if ([open, close, high, low].some((v) => Math.abs(v) > MAX_ABS_BP)) return null;
  if (open !== expectedOpen) return null;
  if (high < Math.max(open, close) || low > Math.min(open, close)) return null;
  return { open, close, high, low, complete };
}

/** Validates the keeper's answer for round id. Null = not available. */
export function parseLive(raw: unknown, id: bigint): LiveView | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.id !== id.toString()) return null;
  if (typeof o.ticker !== "string" || o.ticker.length > 32) return null;
  if (o.mode !== "live" && o.mode !== "replay") return null;
  const { candleSec, marketEnd, candlesEnd, asOf } = o;
  if (!isInt(candleSec) || candleSec < 1 || candleSec > MAX_CANDLE_SEC) return null;
  if (!isInt(marketEnd) || marketEnd < 0 || !isInt(candlesEnd) || candlesEnd !== marketEnd + 3 * candleSec) return null;
  if (!isInt(asOf) || asOf < 0) return null;
  const list = o.candles;
  if (!Array.isArray(list) || list.length > 3) return null;
  const candles: LiveCandle[] = [];
  let open = 0;
  let allComplete = true;
  for (const item of list) {
    const c = parseLiveCandle(item, open);
    if (c === null) return null;
    if (c.complete && !allComplete) return null; // a candle is complete only after every earlier one is
    allComplete = allComplete && c.complete;
    candles.push(c);
    open = c.close;
  }
  return { id: o.id, ticker: o.ticker, mode: o.mode, candleSec, marketEnd, candlesEnd, asOf, candles };
}

/** GET /live/:id, validated. Never throws; null for 404 (unknown round or not started), 503, a bad answer or no keeper. */
export async function fetchLive(deps: KeeperDeps, id: bigint): Promise<LiveView | null> {
  if (id <= 0n) return null;
  const json = await keeperGetJson(deps, `/live/${id.toString()}`);
  return json === null ? null : parseLive(json, id);
}

/**
 * Whether the app should (still) ask for live candles: only in the play phase (the candles form after the market
 * closes; once the round is settled the chain has them), never after all 3 are complete, and not later than
 * POLL_GRACE_SEC after candlesEnd. Before the first answer, candlesEndSec (from the chain's round, if known) stands
 * in for the keeper's own candlesEnd.
 */
export function shouldPoll(i: { phase: Phase | undefined; live: LiveView | undefined; nowSec: number; candlesEndSec?: number }): boolean {
  if (i.phase !== "play") return false;
  if (i.live !== undefined) {
    if (i.live.candles.length === 3 && i.live.candles.every((c) => c.complete)) return false;
    return i.nowSec <= i.live.candlesEnd + POLL_GRACE_SEC;
  }
  return i.candlesEndSec === undefined || i.nowSec <= i.candlesEndSec + POLL_GRACE_SEC;
}
