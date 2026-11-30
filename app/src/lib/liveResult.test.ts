import { describe, expect, it } from "vitest";
import { score, type Path } from "../../../shared/score";
import type { LiveCandle, LiveView } from "./live";
import { candleFacts, chooseReal, completeCount, completeRealPath, deriveOwnPath, formatAsOf, scoreLine } from "./liveResult";
import type { EntryRead } from "./near";
import type { SaltLookup, SaltRecord } from "./saltStore";

const OWN: Path = [
  { close: 4, high: 6, low: -1 },
  { close: 2, high: 5, low: 0 },
  { close: 6, high: 8, low: 1 },
];
const REAL: Path = [
  { close: 3, high: 5, low: -2 },
  { close: 1, high: 4, low: -1 },
  { close: 5, high: 7, low: 0 },
];
const lc = (open: number, close: number, complete: boolean): LiveCandle => ({ open, close, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, complete });
const live = (candles: LiveCandle[]): LiveView => ({ id: "1", ticker: "AAPL", mode: "live", candleSec: 300, marketEnd: 1, candlesEnd: 901, asOf: 5, candles });
const entry = (kind: 0 | 1 | 2, revealed: boolean, path: Path = OWN): EntryRead => ({ kind, revealed, path });
const found = (path: Path): SaltLookup => ({ state: "found", record: { path } as unknown as SaltRecord });

describe("deriveOwnPath", () => {
  it("a revealed human entry comes from the chain, even if a local record exists", () => {
    expect(deriveOwnPath({ entry: entry(1, true), lookup: found(REAL) })).toEqual({ path: OWN, source: "chain" });
  });
  it("a committed, unrevealed entry shows the path saved in this browser, marked local", () => {
    expect(deriveOwnPath({ entry: entry(1, false, REAL), lookup: found(OWN) })).toEqual({ path: OWN, source: "local" });
  });
  it("an unreadable entry still shows a saved path as local", () => {
    expect(deriveOwnPath({ entry: null, lookup: found(OWN) })?.source).toBe("local");
    expect(deriveOwnPath({ entry: undefined, lookup: found(OWN) })?.source).toBe("local");
  });
  it("no path for no entry, an agent entry, or nothing saved", () => {
    expect(deriveOwnPath({ entry: entry(0, false), lookup: found(OWN) })).toBeNull();
    expect(deriveOwnPath({ entry: entry(2, true), lookup: found(OWN) })).toBeNull();
    expect(deriveOwnPath({ entry: entry(1, false), lookup: { state: "none" } })).toBeNull();
    expect(deriveOwnPath({ entry: entry(1, false), lookup: { state: "corrupt" } })).toBeNull();
    expect(deriveOwnPath({ entry: undefined, lookup: undefined })).toBeNull();
  });
});

describe("chooseReal", () => {
  it("the keeper's candles as far as they have formed; none when there are none", () => {
    const forming = live([lc(0, 3, true), lc(3, 1, false)]);
    expect(chooseReal({ live: forming })).toEqual({ source: "live", candles: forming.candles });
    expect(chooseReal({ live: live([]) })).toEqual({ source: "none", candles: [] });
    expect(chooseReal({ live: undefined })).toEqual({ source: "none", candles: [] });
  });
});

describe("completeCount and completeRealPath", () => {
  it("counts the complete prefix", () => {
    expect(completeCount([])).toBe(0);
    expect(completeCount([lc(0, 1, true), lc(1, 2, false)])).toBe(1);
    expect(completeCount([lc(0, 1, true), lc(1, 2, true), lc(2, 3, true)])).toBe(3);
  });
  it("a path exists only with 3 complete candles", () => {
    expect(completeRealPath([lc(0, 1, true), lc(1, 2, true)])).toBeNull();
    expect(completeRealPath([lc(0, 1, true), lc(1, 2, true), lc(2, 3, false)])).toBeNull();
    expect(completeRealPath([lc(0, 1, true), lc(1, 2, true), lc(2, 3, true)])).toHaveLength(3);
  });
});

describe("scoreLine: only with 3 complete candles, only from the shared score", () => {
  const complete3 = chooseReal({ live: live([lc(0, 3, true), lc(3, 1, true), lc(1, 5, true)]) });
  const own = { path: OWN, source: "chain" as const };
  it("with fewer than 3 complete candles there is no number", () => {
    for (const candles of [[], [lc(0, 3, true)], [lc(0, 3, true), lc(3, 1, true)], [lc(0, 3, true), lc(3, 1, true), lc(1, 5, false)]]) {
      expect(scoreLine({ own, real: { source: "live", candles }, T: 9 })).toBeNull();
    }
  });
  it("with 3 complete live candles it equals the shared score of the same candles", () => {
    const line = scoreLine({ own, real: complete3, T: 9 });
    const real = completeRealPath(complete3.candles) as Path;
    expect(line).toEqual({ value: score(OWN, real, 9) });
  });
  it("a path that is only saved in this browser has no score", () => {
    expect(scoreLine({ own: { path: OWN, source: "local" }, real: complete3, T: 9 })).toBeNull();
    expect(scoreLine({ own: null, real: complete3, T: 9 })).toBeNull();
  });
  it("an invalid T gives no score instead of throwing", () => {
    expect(scoreLine({ own, real: complete3, T: 0 })).toBeNull();
  });
});

describe("candleFacts: comparisons, not a score", () => {
  it("one row per real candle so far, with the close difference and the direction match", () => {
    const rows = candleFacts(OWN, [lc(0, 3, true), lc(3, 1, false)]);
    expect(rows).toEqual([
      { n: 1, yourClose: 4, realClose: 3, diffBp: 1, direction: "same", forming: false }, // both up from 0
      { n: 2, yourClose: 2, realClose: 1, diffBp: 1, direction: "same", forming: true }, // yours 4 -> 2 down, real 3 -> 1 down
    ]);
  });
  it("different direction, and flat counts as its own direction", () => {
    const rows = candleFacts(OWN, [lc(0, -2, true), lc(-2, -2, true), lc(-2, 5, true)]);
    expect(rows.map((r) => r.direction)).toEqual(["different", "different", "same"]);
    const flat = candleFacts([{ close: 0, high: 0, low: 0 }, OWN[1], OWN[2]], [lc(0, 0, true)]);
    expect(flat[0]?.direction).toBe("same");
  });
  it("is empty without an own path or without real candles", () => {
    expect(candleFacts(null, [lc(0, 1, true)])).toEqual([]);
    expect(candleFacts(OWN, [])).toEqual([]);
  });
});

describe("formatAsOf", () => {
  it("shows UTC time of day", () => {
    expect(formatAsOf(0)).toBe("00:00 UTC");
    expect(formatAsOf(3600 * 14 + 60 * 5)).toBe("14:05 UTC");
    expect(formatAsOf(NaN)).toBe("");
  });
});
