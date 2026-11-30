import { describe, expect, it } from "vitest";
import { WARN_BELOW_SEC, phaseClock } from "./phaseClock";
import { formatCountdown } from "./round";

describe("phaseClock", () => {
  it("says what closes and uses the shared countdown formatter", () => {
    expect(phaseClock("commit", 125)).toEqual({ label: "Commit closes in", text: formatCountdown(125), warn: false });
    expect(phaseClock("commit", 125)?.text).toBe("2:05");
    expect(phaseClock("reveal", 61)).toEqual({ label: "Reveal closes in", text: "1:01", warn: false });
    expect(phaseClock("commit", 3725)?.text).toBe("1:02:05");
  });

  it("warns strictly under 20 seconds", () => {
    expect(WARN_BELOW_SEC).toBe(20);
    expect(phaseClock("commit", 21)?.warn).toBe(false);
    expect(phaseClock("commit", 20)?.warn).toBe(false);
    expect(phaseClock("commit", 19)?.warn).toBe(true);
    expect(phaseClock("commit", 0)).toEqual({ label: "Commit closes in", text: "0:00", warn: true });
    expect(phaseClock("reveal", 5)?.warn).toBe(true);
  });

  it("has no clock for other phases or without a reading", () => {
    for (const p of ["market", "play", "settled", "void", undefined] as const) expect(phaseClock(p, 30)).toBeNull();
    expect(phaseClock("commit", undefined)).toBeNull();
    expect(phaseClock("commit", NaN)).toBeNull();
  });
});
