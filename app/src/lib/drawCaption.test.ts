import { describe, expect, it } from "vitest";
import { REPLAY_NOTE, candleLength, drawCaption, formatUtcHm, futureTickLabel, historyTicks, hmLabelWidth, tickStride } from "./drawCaption";

// 2026-11-30 14:05:00 UTC
const END = Date.UTC(2026, 10, 30, 14, 5, 0) / 1000;

describe("formatUtcHm", () => {
  it("formats UTC HH:MM with integer math", () => {
    expect(formatUtcHm(END)).toBe("14:05");
    expect(formatUtcHm(0)).toBe("00:00");
    expect(formatUtcHm(86_399)).toBe("23:59");
    expect(formatUtcHm(86_400)).toBe("00:00");
    expect(formatUtcHm(END + 59)).toBe("14:05");
    expect(formatUtcHm(END + 60)).toBe("14:06");
  });
  it("is null for anything that is not a non-negative safe integer", () => {
    for (const v of [-1, 1.5, NaN, Infinity, 2 ** 53, "x" as unknown as number]) expect(formatUtcHm(v)).toBeNull();
  });
});

describe("candleLength / futureTickLabel", () => {
  it("names the candle length", () => {
    expect(candleLength(300)).toBe("5-minute");
    expect(candleLength(60)).toBe("1-minute");
    expect(candleLength(90)).toBe("90-second");
    expect(candleLength(undefined)).toBeNull();
    expect(candleLength(0)).toBeNull();
  });
  it("labels the drawable candles +5m/+10m/+15m", () => {
    expect([1, 2, 3].map((n) => futureTickLabel(n, 300))).toEqual(["+5m", "+10m", "+15m"]);
    expect(futureTickLabel(1, 90)).toBe("+90s");
    expect(futureTickLabel(1, undefined)).toBeNull();
    expect(futureTickLabel(0, 300)).toBeNull();
  });
});

describe("drawCaption", () => {
  it("full caption with times for a live round", () => {
    const c = drawCaption({ ticker: "AAPL", candleSec: 300, historyEndTs: END, shown: 12, mode: "live" });
    expect(c.title).toBe("AAPL \u00b7 5-minute candles \u00b7 last 12 candles up to now (13:05\u201314:05 UTC)");
    expect(c.replayNote).toBeNull();
    expect(c.instruction).toBe("Draw where you think the next three 5-minute candles will go.");
  });
  it("a replay adds the exact note", () => {
    const c = drawCaption({ ticker: "AAPL", candleSec: 300, historyEndTs: END, shown: 6, mode: "replay" });
    expect(c.title).toContain("last 6 candles up to now (13:35\u201314:05 UTC)");
    expect(c.replayNote).toBe(REPLAY_NOTE);
    expect(REPLAY_NOTE).toBe("Replay of a past session, shifted to now \u2014 a mechanism demo, not a live prediction.");
  });
  it("without the timing fields the caption omits times and the replay note", () => {
    const c = drawCaption({ ticker: "AAPL", shown: 12 });
    expect(c.title).toBe("AAPL \u00b7 last 12 candles up to now");
    expect(c.title).not.toMatch(/UTC|\d\d:\d\d/);
    expect(c.replayNote).toBeNull();
    expect(c.instruction).toBe("Draw where you think the next three candles will go.");
  });
  it("candleSec without historyEndTs gives the length but no times", () => {
    expect(drawCaption({ ticker: "AAPL", candleSec: 300, shown: 12 }).title).toBe("AAPL \u00b7 5-minute candles \u00b7 last 12 candles up to now");
  });
  it("historyEndTs without candleSec gives no times (the start is unknown)", () => {
    expect(drawCaption({ ticker: "AAPL", historyEndTs: END, shown: 12 }).title).toBe("AAPL \u00b7 last 12 candles up to now");
  });
  it("one candle is singular; a missing ticker is skipped; mode live has no replay note", () => {
    expect(drawCaption({ candleSec: 300, shown: 1 }).title).toBe("5-minute candles \u00b7 last 1 candle up to now");
    expect(drawCaption({ shown: 2, mode: "live" }).replayNote).toBeNull();
  });
  it("a range before the epoch start gives no times instead of garbage", () => {
    expect(drawCaption({ ticker: "X", candleSec: 300, historyEndTs: 100, shown: 12 }).title).toBe("X \u00b7 5-minute candles \u00b7 last 12 candles up to now");
  });
});

describe("tick stride and history ticks", () => {
  it("every 3rd candle when the labels fit, a wider stride (multiple of 3) when they would touch", () => {
    const w = hmLabelWidth(17);
    expect(tickStride(21, w)).toBe(3); // narrow screen: 6 candles
    expect(tickStride(10, w)).toBe(6); // 12 candles in the 130 unit zone
    expect(tickStride(26, w)).toBe(3);
    expect(tickStride(0, w) % 3).toBe(0);
  });
  it("labels the newest candle and every stride-th one back, oldest first", () => {
    const t = historyTicks({ historyEndTs: END, candleSec: 300, count: 12, stride: 3 });
    expect(t.map((x) => x.index)).toEqual([2, 5, 8, 11]);
    expect(t.map((x) => x.label)).toEqual(["13:20", "13:35", "13:50", "14:05"]);
    expect(historyTicks({ historyEndTs: END, candleSec: 300, count: 6, stride: 3 }).map((x) => x.label)).toEqual(["13:50", "14:05"]);
  });
  it("is empty without a valid length or end time or count", () => {
    expect(historyTicks({ candleSec: 300, count: 12, stride: 3 })).toEqual([]);
    expect(historyTicks({ historyEndTs: END, count: 12, stride: 3 })).toEqual([]);
    expect(historyTicks({ historyEndTs: END, candleSec: 300, count: 0, stride: 3 })).toEqual([]);
    expect(historyTicks({ historyEndTs: END, candleSec: 0, count: 3, stride: 3 })).toEqual([]);
  });
});
