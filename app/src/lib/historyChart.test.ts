import { describe, expect, it } from "vitest";
import { AXIS_FONT, MIN_HIT, PLOT_BOTTOM, PLOT_LEFT, PLOT_TOP, VIEW_H, VIEW_W, chartFrame, historyColumns, historyCount, historyShapes, labelWidth, maxLabelChars, visibleShapes } from "./historyChart";

const c = (close: number, high: number, low: number) => ({ close, high, low });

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

describe("maxLabelChars and labelWidth: the price gutter fits the longest label", () => {
  it("counts every tick, the ends of the range and extra values, as formatted percent strings", () => {
    expect(maxLabelChars({ lo: -50, hi: 50 }, [-50, 0, 50])).toBe(6); // "+0.50%"
    expect(maxLabelChars({ lo: -50, hi: 50 }, [0], [10000])).toBe(8); // "+100.00%"
    expect(maxLabelChars({ lo: -1_500_000, hi: 10 }, [0])).toBe(10); // "-15000.00%"
  });
  it("is wider for longer labels and holds the glyphs at the chart font", () => {
    expect(labelWidth(8)).toBeGreaterThan(labelWidth(6));
    expect(labelWidth(6)).toBe(Math.ceil(6 * 0.6 * AXIS_FONT));
  });
});

describe("chartFrame: plot, price gutter, slots, divider and history zone", () => {
  for (const withHistory of [true, false]) {
    for (const maxChars of [6, 8, 10]) {
      for (const hit of [0, 22, 41, 60]) {
        it(`holds together (history ${withHistory}, ${maxChars} chars, hit ${hit})`, () => {
          const f = chartFrame({ maxChars, withHistory, hit });
          // the gutter holds the longest label: it starts right of the plot and ends inside the svg
          expect(f.priceLabelX - labelWidth(maxChars)).toBeGreaterThanOrEqual(f.plotRight);
          expect(f.priceLabelX).toBeLessThan(VIEW_W);
          expect(f.plotRight).toBeGreaterThan(PLOT_LEFT);
          // 3 slots, left to right, each 3 handle columns (hit) wide, all inside the plot
          expect(f.hit).toBeGreaterThanOrEqual(MIN_HIT);
          expect(f.hit).toBeLessThanOrEqual(Math.max(MIN_HIT, hit));
          if (hit <= 41) expect(f.hit).toBe(Math.max(MIN_HIT, hit));
          expect(f.slots[1] - f.slots[0]).toBeCloseTo(f.pitch, 6);
          expect(f.slots[2] - f.slots[1]).toBeCloseTo(f.pitch, 6);
          expect(f.pitch).toBeGreaterThanOrEqual(3 * f.hit);
          expect(f.slots[0] - 1.5 * f.hit).toBeGreaterThanOrEqual(PLOT_LEFT);
          expect(f.slots[2] + 1.5 * f.hit).toBeLessThanOrEqual(f.plotRight);
          // the divider and the history zone sit left of the first slot
          expect(f.dividerX).toBeLessThan(f.slots[0] - 1.5 * f.hit);
          expect(f.histRight).toBeLessThan(f.dividerX);
        });
      }
    }
  }
  it("without history the slots are spread over the plot (wider apart than the minimum)", () => {
    const spread = chartFrame({ maxChars: 6, withHistory: false, hit: 22 });
    const packed = chartFrame({ maxChars: 6, withHistory: true, hit: 22 });
    expect(spread.pitch).toBeGreaterThan(packed.pitch);
  });
  it("minPitch widens the slots", () => {
    expect(chartFrame({ maxChars: 6, withHistory: true, minPitch: 100 }).pitch).toBe(100);
  });
  it("on a phone (24 px at 308 px = 41 units) the 9 handle columns still leave a history zone", () => {
    const f = chartFrame({ maxChars: 6, withHistory: true, hit: Math.ceil((24 * VIEW_W) / 304) });
    expect(f.histRight - f.histLeft).toBeGreaterThanOrEqual(28); // 4 candles of 7 units
    expect(f.hit).toBe(Math.ceil((24 * VIEW_W) / 304));
  });
});

describe("historyColumns: x positions inside the history zone", () => {
  const frame = chartFrame({ maxChars: 6, withHistory: true, hit: 22 });
  it("fit left of the divider, in order, evenly spaced, and never overlap", () => {
    for (const n of [0, 1, 6, 12]) {
      const cols = historyColumns(n, frame);
      expect(cols.xs).toHaveLength(n);
      for (let i = 1; i < n; i++) expect((cols.xs[i] as number) - (cols.xs[i - 1] as number)).toBe(cols.pitch);
      if (n > 0) {
        expect((cols.xs[0] as number) - cols.bodyW / 2).toBeGreaterThanOrEqual(cols.left);
        expect((cols.xs[n - 1] as number) + cols.bodyW / 2).toBeLessThan(cols.dividerX);
        expect(cols.bodyW).toBeLessThan(cols.pitch);
      }
    }
  });
});

describe("chart text rows", () => {
  it("two text rows (time ticks, candle names) fit under the plot, inside the svg", () => {
    expect(PLOT_TOP).toBeLessThan(PLOT_BOTTOM);
    expect(PLOT_BOTTOM + 40 + AXIS_FONT / 4).toBeLessThan(VIEW_H);
  });
});
