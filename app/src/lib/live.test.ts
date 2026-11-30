import { describe, expect, it, vi } from "vitest";
import { POLL_MS, POLL_GRACE_SEC, fetchLive, parseLive, shouldPoll, type LiveView } from "./live";

const good = {
  id: "1",
  ticker: "AAPL",
  mode: "replay",
  candleSec: 300,
  marketEnd: 1_000,
  candlesEnd: 1_900,
  asOf: 1_400,
  candles: [
    { open: 0, close: 4, high: 6, low: -2, complete: true },
    { open: 4, close: 1, high: 5, low: -3, complete: false },
  ],
};
const mut = (over: Record<string, unknown>) => ({ ...good, ...over });

describe("parseLive", () => {
  it("accepts the keeper shape", () => {
    const v = parseLive(good, 1n) as LiveView;
    expect(v.mode).toBe("replay");
    expect(v.candles).toEqual(good.candles);
    expect(v.candlesEnd).toBe(1_900);
  });
  it("accepts 0 candles and 3 complete candles, and mode live", () => {
    expect(parseLive(mut({ candles: [], mode: "live" }), 1n)?.candles).toEqual([]);
    const three = [
      { open: 0, close: 4, high: 6, low: -2, complete: true },
      { open: 4, close: 1, high: 5, low: -3, complete: true },
      { open: 1, close: 1, high: 1, low: 1, complete: true },
    ];
    expect(parseLive(mut({ candles: three }), 1n)?.candles).toHaveLength(3);
  });
  it("rejects another round's answer", () => {
    expect(parseLive(good, 2n)).toBeNull();
    expect(parseLive(mut({ id: 1 }), 1n)).toBeNull();
  });
  it("rejects anything that is not exactly the shape", () => {
    const c = good.candles;
    const bad: unknown[] = [
      null,
      undefined,
      "x",
      3,
      [],
      {},
      mut({ ticker: 5 }),
      mut({ mode: "paper" }),
      mut({ candleSec: 0 }),
      mut({ candleSec: 1.5 }),
      mut({ marketEnd: -1 }),
      mut({ marketEnd: "1000" }),
      mut({ candlesEnd: 1_901 }), // must be marketEnd + 3 * candleSec
      mut({ asOf: NaN }),
      mut({ candles: "no" }),
      mut({ candles: [...c, ...c] }), // 4 candles
      mut({ candles: [{ ...c[0], open: 1 }] }), // open_1 must be 0
      mut({ candles: [c[0], { ...c[1], open: 5 }] }), // open_i must be the previous close
      mut({ candles: [{ ...c[0], high: 3 }] }), // high below close
      mut({ candles: [{ ...c[0], low: 1 }] }), // low above open
      mut({ candles: [{ ...c[0], close: 1.5 }] }),
      mut({ candles: [{ ...c[0], complete: "yes" }] }),
      mut({ candles: [{ ...c[0], close: 2_000_000, high: 2_000_000 }] }),
      mut({ candles: [{ ...c[0], complete: false }, { ...c[1], complete: true }] }), // a complete candle after a forming one
      mut({ candles: [null] }),
    ];
    for (const b of bad) expect(parseLive(b, 1n), JSON.stringify(b)).toBeNull();
  });
  it("keeps only the known fields (never a price)", () => {
    const v = parseLive(mut({ p0: "187.1", candles: [{ ...good.candles[0], price: 1 }] }), 1n);
    expect(JSON.stringify(v)).not.toMatch(/187|price|p0/);
  });
});

describe("fetchLive", () => {
  const deps = (f: unknown, baseUrl: string | undefined = "http://k.test") => ({ fetch: f as typeof fetch, baseUrl, timeoutMs: 500 });
  it("GETs /live/:id and validates", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(good), { status: 200 }));
    expect((await fetchLive(deps(f), 1n))?.candles).toHaveLength(2);
    expect((f.mock.calls as unknown as [string][])[0]?.[0]).toBe("http://k.test/live/1");
  });
  it("is null for 404, 503, bad JSON, another round, no keeper and network errors", async () => {
    const run = (f: unknown) => fetchLive(deps(f), 1n);
    const r = (body: string, status: number) => async () => new Response(body, { status });
    expect(await run(r("{}", 404))).toBeNull();
    expect(await run(r("{}", 503))).toBeNull();
    expect(await run(r("<html>", 200))).toBeNull();
    expect(await run(r(JSON.stringify({ ...good, id: "9" }), 200))).toBeNull();
    expect(await fetchLive({ fetch: r(JSON.stringify(good), 200) as unknown as typeof fetch, baseUrl: undefined, timeoutMs: 1 }, 1n)).toBeNull();
    expect(
      await run(async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).toBeNull();
  });
});

describe("shouldPoll", () => {
  const live = (n: number, complete: number): LiveView => ({
    id: "1",
    ticker: "AAPL",
    mode: "live",
    candleSec: 300,
    marketEnd: 1_000,
    candlesEnd: 1_900,
    asOf: 1_500,
    candles: Array.from({ length: n }, (_, i) => ({ open: 0, close: 0, high: 0, low: 0, complete: i < complete })),
  });
  it("polls in the play phase until all 3 candles are complete", () => {
    expect(shouldPoll({ phase: "play", live: undefined, nowSec: 1_100 })).toBe(true);
    expect(shouldPoll({ phase: "play", live: live(2, 1), nowSec: 1_500 })).toBe(true);
    expect(shouldPoll({ phase: "play", live: live(3, 3), nowSec: 1_950 })).toBe(false);
  });
  it("stops a few minutes after candlesEnd even if candles are missing", () => {
    expect(shouldPoll({ phase: "play", live: live(2, 2), nowSec: 1_900 + POLL_GRACE_SEC })).toBe(true);
    expect(shouldPoll({ phase: "play", live: live(2, 2), nowSec: 1_900 + POLL_GRACE_SEC + 1 })).toBe(false);
  });
  it("without an answer yet it uses the chain's candlesEnd, and polls only in the play phase", () => {
    expect(shouldPoll({ phase: "play", live: undefined, nowSec: 5_000, candlesEndSec: 1_900 })).toBe(false);
    expect(shouldPoll({ phase: "play", live: undefined, nowSec: 1_000, candlesEndSec: 1_900 })).toBe(true);
    for (const phase of ["settled", "void", "commit", "reveal", "market"] as const) expect(shouldPoll({ phase, live: undefined, nowSec: 1_100 })).toBe(false);
  });
  it("polls every 20 s (the keeper caches for 60 s)", () => {
    expect(POLL_MS).toBe(20_000);
  });
});
