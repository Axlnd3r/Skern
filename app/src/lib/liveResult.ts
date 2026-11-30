// Pure derivations for the live result view on the reveal page (play phase): whose path is shown, which real candles are shown,
// the score line, and the per-candle facts. All values are int bp relative to P0.
//
// Scoring is NOT implemented here. The only number that is a score comes from `score` in shared/score.ts, which takes
// exactly 3 candles on each side, so a score exists only once all 3 real candles are complete (then it equals the
// score settlement will compute). With fewer, the view shows plain per-candle facts (a close difference in bp and
// whether the direction matches), which are comparisons, not a score.

import { isValid, score, type Path } from "../../../shared/score";
import type { LiveCandle, LiveView } from "./live";
import type { EntryRead } from "./near";
import type { SaltLookup } from "./saltStore";

export type OwnPath = {
  path: Path;
  /** "chain": revealed on chain (the entry counts). "local": only the path saved in this browser (not revealed on chain). */
  source: "chain" | "local";
};

/**
 * The player's own path. A revealed human entry is read from the chain. Otherwise the path saved in this browser at
 * commit time is shown (and marked as not revealed: such an entry has no score). An agent entry or no entry is none.
 */
export function deriveOwnPath(i: { entry: EntryRead | null | undefined; lookup: SaltLookup | undefined }): OwnPath | null {
  const { entry, lookup } = i;
  if (entry && entry.kind === 2) return null;
  if (entry && entry.kind === 1 && entry.revealed) return { path: entry.path, source: "chain" };
  if (entry && entry.kind === 0) return null;
  if (lookup && lookup.state === "found") return { path: lookup.record.path, source: "local" };
  return null;
}

export type RealCandles = {
  /** "live": from the keeper while the candles form. */
  source: "live" | "none";
  candles: LiveCandle[];
};

/**
 * The real candles to show while the round is in the play phase: the keeper's, as far as they have formed.
 * After settlement this view is not shown at all (the result screen behind the "Show my result" gate takes over).
 */
export function chooseReal(i: { live: LiveView | undefined }): RealCandles {
  if (i.live && i.live.candles.length > 0) return { source: "live", candles: i.live.candles };
  return { source: "none", candles: [] };
}

export function completeCount(candles: readonly LiveCandle[]): number {
  let n = 0;
  for (const c of candles) {
    if (!c.complete) break;
    n += 1;
  }
  return n;
}

/** The 3 real candles as a Path when all of them are complete and valid; otherwise null. */
export function completeRealPath(candles: readonly LiveCandle[]): Path | null {
  if (candles.length !== 3 || completeCount(candles) !== 3) return null;
  const path = candles.map((c) => ({ close: c.close, high: c.high, low: c.low })) as unknown as Path;
  return isValid(path) ? path : null;
}

export type ScoreLine = {
  /** Provisional until settled: all 3 candles are complete but not posted on chain yet. */
  value: number;
};

/**
 * The player's provisional score, or null. It needs a path revealed on chain (a local-only path has no entry and no
 * score) and all 3 real candles complete; it is computed with the shared `score`.
 */
export function scoreLine(i: { own: OwnPath | null; real: RealCandles; T: number }): ScoreLine | null {
  if (i.own === null || i.own.source !== "chain") return null;
  const path = completeRealPath(i.real.candles);
  if (path === null) return null;
  try {
    return { value: score(i.own.path, path, i.T) };
  } catch {
    return null;
  }
}

export type CandleFact = {
  /** 1..3 */
  n: number;
  yourClose: number;
  realClose: number;
  /** yourClose - realClose in bp. */
  diffBp: number;
  /** Whether both candles moved the same way (up, down or flat) from their own open. */
  direction: "same" | "different";
  /** The real candle is still forming: its close and direction can still change. */
  forming: boolean;
};

const sign = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);

/** One row per real candle that exists so far, compared with the same candle of the player's path. Facts, not a score. */
export function candleFacts(own: Path | null, real: readonly LiveCandle[]): CandleFact[] {
  if (own === null) return [];
  return real.slice(0, 3).map((r, i) => {
    const mine = own[i as 0 | 1 | 2];
    const myOpen = i === 0 ? 0 : own[(i - 1) as 0 | 1].close;
    return {
      n: i + 1,
      yourClose: mine.close,
      realClose: r.close,
      diffBp: mine.close - r.close,
      direction: sign(mine.close - myOpen) === sign(r.close - r.open) ? "same" : "different",
      forming: !r.complete,
    };
  });
}

/** "14:05 UTC" from unix seconds; empty for anything that is not a date. */
export function formatAsOf(asOfSec: number): string {
  const d = new Date(asOfSec * 1000);
  return Number.isFinite(d.getTime()) ? `${d.toISOString().slice(11, 16)} UTC` : "";
}
