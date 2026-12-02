import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fitRange, makeScale, niceStep, niceTicks } from "./chartScale";

describe("fitRange: fitted to the data, never to a fixed bound", () => {
  it("a calm chart gets the minimum half range on both sides of P0", () => {
    expect(fitRange([], 100)).toEqual({ lo: -100, hi: 100 });
    expect(fitRange([3, -4, 10], 100)).toEqual({ lo: -100, hi: 100 });
  });
  it("grows past the minimum with a 10% margin of the data span, asymmetrically", () => {
    // data -40..300 (P0 counts), span 340, margin 34
    expect(fitRange([120, 300, -40], 100)).toEqual({ lo: -100, hi: 334 });
    // data -500..20: span 520, margin 52
    expect(fitRange([-500, 20], 100)).toEqual({ lo: -552, hi: 100 });
  });
  it("always contains P0 and every finite value, with lo < 0 < hi", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), { maxLength: 30 }), fc.integer({ min: 0, max: 5000 }), (vals, half) => {
        const r = fitRange(vals, half);
        expect(r.lo).toBeLessThan(0);
        expect(r.hi).toBeGreaterThan(0);
        for (const v of vals) {
          expect(r.lo).toBeLessThanOrEqual(v);
          expect(r.hi).toBeGreaterThanOrEqual(v);
        }
        expect(Number.isInteger(r.lo) && Number.isInteger(r.hi)).toBe(true);
      }),
    );
  });
  it("ignores non-finite values (untrusted data) and stays within int32", () => {
    expect(fitRange([Number.NaN, Number.POSITIVE_INFINITY, 5], 10)).toEqual({ lo: -10, hi: 10 });
    const r = fitRange([2147483647, -2147483648], 10);
    expect(r.hi).toBeLessThanOrEqual(2147483647);
    expect(r.lo).toBeGreaterThanOrEqual(-2147483648);
    expect(fitRange([], Number.NaN)).toEqual({ lo: -1, hi: 1 });
  });
});

describe("niceStep and niceTicks: round percent steps", () => {
  it("picks 1, 2, 5 x 10^k bp", () => {
    expect(niceStep(200, 5)).toBe(50); // 0.50%
    expect(niceStep(60, 5)).toBe(20);
    expect(niceStep(10, 5)).toBe(2);
    expect(niceStep(1000, 5)).toBe(200);
    expect(niceStep(0, 5)).toBe(1);
  });
  it("ticks are multiples of the step inside the range, ascending, and include P0 when it is inside", () => {
    expect(niceTicks({ lo: -100, hi: 100 })).toEqual([-100, -50, 0, 50, 100]);
    expect(niceTicks({ lo: -552, hi: 100 })).toEqual([-400, -200, 0]);
    fc.assert(
      fc.property(fc.integer({ min: -100000, max: -1 }), fc.integer({ min: 1, max: 100000 }), (lo, hi) => {
        const ticks = niceTicks({ lo, hi });
        expect(ticks.length).toBeGreaterThan(0);
        expect(ticks.length).toBeLessThanOrEqual(12);
        expect(ticks).toContain(0);
        for (let i = 0; i < ticks.length; i++) {
          expect(ticks[i]).toBeGreaterThanOrEqual(lo);
          expect(ticks[i]).toBeLessThanOrEqual(hi);
          if (i > 0) expect(ticks[i]).toBeGreaterThan(ticks[i - 1] as number);
        }
      }),
    );
  });
  it("never returns -0", () => {
    expect(niceTicks({ lo: -100, hi: 100 }).some((t) => Object.is(t, -0))).toBe(false);
  });
});

describe("makeScale: value <-> y", () => {
  const s = makeScale({ lo: -100, hi: 300 }, 14, 320);
  it("puts hi at the top and lo at the bottom of the plot", () => {
    expect(s.y(300)).toBe(14);
    expect(s.y(-100)).toBe(334);
    expect(s.y(0)).toBe(14 + (300 / 400) * 320);
  });
  it("maps a y back to an integer and clamps to the visible range", () => {
    expect(s.value(14)).toBe(300);
    expect(s.value(334)).toBe(-100);
    expect(s.value(-500)).toBe(300);
    expect(s.value(9999)).toBe(-100);
    expect(s.value(Number.NaN)).toBe(0);
    expect(Number.isInteger(s.value(123.456))).toBe(true);
  });
  it("valueFree keeps going past the edges of the plot, as integers, saturating at int32", () => {
    expect(s.valueFree(14 - 32)).toBe(340); // 32 units above the top = 40 more bp at 1.25 bp per unit
    expect(s.valueFree(334 + 32)).toBe(-140);
    expect(s.valueFree(Number.NaN)).toBe(0);
    expect(s.valueFree(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(s.valueFree(-1e12)).toBe(2147483647);
    expect(s.valueFree(1e12)).toBe(-2147483648);
  });
  it("a value survives a round trip through y for any range", () => {
    fc.assert(
      fc.property(fc.integer({ min: -50000, max: -1 }), fc.integer({ min: 1, max: 50000 }), fc.double({ min: 0, max: 1, noNaN: true }), (lo, hi, f) => {
        const sc = makeScale({ lo, hi }, 14, 322);
        const v = Math.round(lo + f * (hi - lo));
        expect(sc.value(sc.y(v))).toBe(v);
      }),
    );
  });
});
