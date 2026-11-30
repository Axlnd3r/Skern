import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BP_NOTE, formatPercent } from "./percent";

describe("formatPercent (int bp -> percent string, integer math)", () => {
  it("formats the documented examples", () => {
    expect(formatPercent(45)).toBe("+0.45%");
    expect(formatPercent(-22)).toBe("-0.22%");
    expect(formatPercent(0)).toBe("0.00%");
  });

  it("pads the fraction and keeps the whole part", () => {
    expect(formatPercent(1)).toBe("+0.01%");
    expect(formatPercent(-1)).toBe("-0.01%");
    expect(formatPercent(9)).toBe("+0.09%");
    expect(formatPercent(100)).toBe("+1.00%");
    expect(formatPercent(-100)).toBe("-1.00%");
    expect(formatPercent(101)).toBe("+1.01%");
    expect(formatPercent(12345)).toBe("+123.45%");
    expect(formatPercent(-1_000_000)).toBe("-10000.00%");
  });

  it("never prints a sign for zero, also negative zero", () => {
    expect(formatPercent(-0)).toBe("0.00%");
    expect(formatPercent(0, { showPlus: false })).toBe("0.00%");
  });

  it("showPlus: false drops only the plus", () => {
    expect(formatPercent(45, { showPlus: false })).toBe("0.45%");
    expect(formatPercent(-45, { showPlus: false })).toBe("-0.45%");
    expect(formatPercent(45, { showPlus: true })).toBe("+0.45%");
  });

  it("is exact at the int32 extremes (no float rounding)", () => {
    expect(formatPercent(2147483647)).toBe("+21474836.47%");
    expect(formatPercent(-2147483648)).toBe("-21474836.48%");
    expect(formatPercent(Number.MAX_SAFE_INTEGER)).toBe("+90071992547409.91%");
  });

  it("returns n/a for anything that is not a safe integer", () => {
    for (const v of [1.5, NaN, Infinity, -Infinity, 2 ** 53, "5" as unknown as number, undefined as unknown as number, null as unknown as number]) {
      expect(formatPercent(v), String(v)).toBe("n/a");
    }
  });

  it("matches the arithmetic definition for a sweep of values", () => {
    for (let bp = -1234; bp <= 1234; bp++) {
      const s = formatPercent(bp);
      const m = /^([+-]?)(\d+)\.(\d{2})%$/.exec(s);
      expect(m, s).not.toBeNull();
      const back = (m?.[1] === "-" ? -1 : 1) * (Number(m?.[2]) * 100 + Number(m?.[3]));
      expect(back + 0).toBe(bp);
    }
  });

  it("the formatter source has no float conversion or Math call (integer BigInt math only)", () => {
    const src = readFileSync(join(__dirname, "percent.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(src).not.toMatch(/parseFloat|toFixed|Math\.|Number\(/);
    expect(BP_NOTE).toBe("1% = 100 bp");
  });
});
