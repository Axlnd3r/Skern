import { describe, expect, it } from "vitest";
import { boundsForT } from "./path";
import { displayBound, historyColumns, historyCount, historyShapes, visibleShapes } from "./historyChart";

const c = (close: number, high: number, low: number) => ({ close, high, low });

describe("displayBound: the y range covers the history and the drawing bounds", () => {
  it("is the drawing bound without history", () => {
    expect(displayBound(9, [])).toBe(boundsForT(9));
    expect(displayBound(100, [])).toBe(500);
  });
  it("expands to the largest history move in either direction (highs and lows count, not only closes)", () => {
    expect(displayBound(9, [c(0, 200, -10)])).toBeGreaterThan(200);
    expect(displayBound(9, [c(0, 10, -300)])).toBeGreaterThan(300);
    expect(displayBound(9, [c(-80, 5, -90)])).toBeGreaterThanOrEqual(90);
  });
  it("never shrinks below the drawing bound and keeps a small margin above the history", () => {
    expect(displayBound(100, [c(1, 2, -1)])).toBe(500);
    const b = displayBound(9, [c(0, 200, -10)]);
    expect(b).toBeGreaterThanOrEqual(200);
    expect(b).toBeLessThanOrEqual(260);
  });
  it("is an integer and always at least the drawing bound, for any input", () => {
    for (const T of [0, 1, 9, 100, -3, NaN, 2 ** 40]) {
      for (const h of [[], [c(0, 0, 0)], [c(1000, 2000, -3000)], [c(2 ** 31 - 1, 2 ** 31 - 1, 0)]]) {
        const b = displayBound(T, h);
        expect(Number.isInteger(b)).toBe(true);
        expect(b).toBeGreaterThanOrEqual(boundsForT(T));
        expect(b).toBeLessThanOrEqual(2 ** 31 - 1);
      }
    }
  });
});

describe("visibleShapes and historyCount", () => {
  const many = Array.from({ length: 23 }, (_, i) => c(i, i + 1, i - 1));
  it("keeps the newest candles; fewer on a narrow screen", () => {
    expect(historyCount(false)).toBeGreaterThan(historyCount(true));
    const wide = visibleShapes(many, false);
    const narrow = visibleShapes(many, true);
    expect(wide).toHaveLength(historyCount(false));
    expect(narrow).toHaveLength(historyCount(true));
    expect(wide.at(-1)?.close).toBe(22);
    expect(narrow.at(-1)?.close).toBe(22);
    expect(visibleShapes(many.slice(0, 3), false)).toHaveLength(3);
    expect(visibleShapes([], true)).toEqual([]);
  });
  it("a candle cut off from the oldest side still opens at the close before it", () => {
    const wide = visibleShapes(many, false);
    expect(wide[0]?.hasOpen).toBe(true);
    expect(wide[0]?.open).toBe(10); // 23 candles, 12 shown: the first shown is index 11, whose open is close 10
    expect(visibleShapes(many.slice(0, 5), false)[0]?.hasOpen).toBe(false);
  });
});

describe("historyShapes: opens come from the previous close", () => {
  it("the first candle has no open and is a doji at its close; the others open at the previous close", () => {
    const s = historyShapes([c(-4, 2, -8), c(3, 6, -5), c(0, 4, -2)]);
    expect(s.map((x) => x.open)).toEqual([-4, -4, 3]);
    expect(s.map((x) => x.up)).toEqual([true, true, false]);
    expect(s[0]?.hasOpen).toBe(false);
    expect(s[1]?.hasOpen).toBe(true);
  });
  it("widens a wick that does not reach the open (rounding in the feed), never the body", () => {
    const [, b] = historyShapes([c(10, 12, 8), c(20, 20, 15)]);
    expect(b?.open).toBe(10);
    expect(b?.low).toBe(10);
    expect(b?.high).toBe(20);
  });
});

describe("historyColumns: x positions inside the history zone", () => {
  it("fit left of the divider, in order, evenly spaced, and never overlap", () => {
    for (const n of [0, 1, 6, 12]) {
      const cols = historyColumns(n);
      expect(cols.xs).toHaveLength(n);
      for (let i = 1; i < n; i++) expect((cols.xs[i] as number) - (cols.xs[i - 1] as number)).toBe(cols.pitch);
      if (n > 0) {
        expect(cols.xs[0] as number - cols.bodyW / 2).toBeGreaterThanOrEqual(cols.left);
        expect((cols.xs[n - 1] as number) + cols.bodyW / 2).toBeLessThan(cols.dividerX);
        expect(cols.bodyW).toBeLessThan(cols.pitch);
      }
    }
  });
});
