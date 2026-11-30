// GET /live/:id: the real candles of a round as they form. The candles come from the settlement code path
// (`liveCandles` shares its aggregation with `barsToCandles`), are cached for 60 s per round, and never carry p0 or a price.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Bar } from "../src/candles";
import { startDemo } from "../src/demo";
import { createLiveService, liveRoundFromState, type LiveResult, type LiveRound } from "../src/live";
import type { LoopOps } from "../src/ops";
import { createRelay, type Relay, type RelayChain, type RelayOptions } from "../src/relay";
import type { KeeperDeps, RoundConfig } from "../src/rounds";
import { barsToCandles, liveCandles, replayFeed, type PriceFeed } from "../src/source";
import { emptyState } from "../src/state";

const M = 1_800_000_000; // marketEnd, a multiple of 300
const CANDLE = 300;
const END = M + 3 * CANDLE;
const P0 = 100_000_000n; // price 100.00 in micro-units
const DEADLINE = END + 3600;
const ROUND: LiveRound = { ticker: "AAPL", p0: P0, marketEnd: M, candleSec: CANDLE, settleDeadline: DEADLINE };

/** minute k: [close, high, low] in bp relative to P0 (open = close). */
const MINUTES: [number, number, number][] = [
  [10, 15, -20], [20, 25, 15], [30, 35, 25], [40, 45, 35], [50, 55, 45], // candle 1
  [-10, 0, -15], [-20, -5, -25], [-30, -10, -35], [-40, -20, -45], [-50, -30, -55], // candle 2
  [5, 8, 2], [5, 9, 1], [6, 10, 3], [6, 7, 0], [7, 12, 4], // candle 3
];
const px = (bp: number): number => 100 + bp / 100;
const barOf = (k: number, drop = false): Bar | undefined => {
  if (drop) return undefined;
  const [c, h, l] = MINUTES[k] as [number, number, number];
  return { t: M + 60 * k, open: px(c), high: px(h), low: px(l), close: px(c) };
};
const allBars = (without: number[] = []): Bar[] => MINUTES.map((_, k) => barOf(k, without.includes(k))).filter((b): b is Bar => b !== undefined);

/** Hand-computed: close = round(mean of the last 5 closes), high/low widened by the bar extremes and the open. */
const EXPECTED_FINAL = [
  { open: 0, close: 30, high: 55, low: -20 },
  { open: 30, close: -30, high: 30, low: -55 },
  { open: -30, close: 6, high: 12, low: -30 }, // mean of 5,5,6,6,7 = 5.8 -> 6
];

interface Clock {
  ms: number;
}

/** A provider that has only the bars that exist at the clock (a bar is there once its minute is over). */
function fakeFeed(clock: Clock, over: { bars?: Bar[]; mode?: "live" | "replay" } = {}) {
  const state = { calls: 0, fail: false, gate: undefined as Promise<void> | undefined, asked: [] as [number, number][] };
  const feed: PriceFeed = {
    mode: over.mode ?? "live",
    attributionBase: "https://twelvedata.com/",
    attributionParams: {},
    async bars(_ticker, from, to) {
      state.calls++;
      state.asked.push([from, to]);
      if (state.gate) await state.gate;
      if (state.fail) throw new Error("provider down");
      const nowSec = Math.floor(clock.ms / 1000);
      return (over.bars ?? allBars()).filter((b) => b.t >= from && b.t < to && b.t + 60 <= nowSec);
    },
  };
  return { feed, state };
}

function service(clock: Clock, over: { bars?: Bar[]; mode?: "live" | "replay"; round?: LiveRound | undefined } = {}) {
  const f = fakeFeed(clock, over);
  const round = "round" in over ? over.round : ROUND;
  const svc = createLiveService({
    feed: f.feed,
    roundOf: (id) => (id === 1n ? round : undefined),
    nowMs: () => clock.ms,
    delaySec: 60,
  });
  return { ...f, svc };
}

const ok = (r: LiveResult) => {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${r.kind}`);
  return r.data;
};

describe("liveCandles (hand-computed)", () => {
  it("a partial first candle from the first minutes: mean of the bars so far, extremes widened by the open", () => {
    const bars = allBars().filter((b) => b.t < M + 180); // minutes 0..2: closes 10, 20, 30
    const out = liveCandles(bars, P0, M, CANDLE, M + 190, 60);
    expect(out).toEqual([{ open: 0, close: 20, high: 35, low: -20, complete: false }]);
  });

  it("final complete candles equal barsToCandles (what postCandles posts), with open = previous close", () => {
    const posted = barsToCandles(allBars(), P0, M, CANDLE);
    const live = liveCandles(allBars(), P0, M, CANDLE, END + 60, 60);
    expect(live.map((c) => c.complete)).toEqual([true, true, true]);
    expect(live.map(({ close, high, low }) => ({ close, high, low }))).toEqual([...posted]);
    expect(live).toEqual(EXPECTED_FINAL.map((c) => ({ ...c, complete: true })));
  });

  it("a candle that ended less than the delay ago is not complete yet; the list stops at the first candle without a bar", () => {
    // now = M + 305: minutes 0..4 are in (t + 60 <= now), candle 1 ended 5 s ago
    const early = liveCandles(allBars(), P0, M, CANDLE, M + 305, 60);
    expect(early).toEqual([{ ...EXPECTED_FINAL[0], complete: false }]);
    // now = END + 30: all three candles have bars; candle 3 ended 30 s ago
    const late = liveCandles(allBars(), P0, M, CANDLE, END + 30, 60);
    expect(late.map((c) => c.complete)).toEqual([true, true, false]);
    expect(late[2]).toMatchObject(EXPECTED_FINAL[2] as object);
  });

  it("a candle with fewer than 5 bars is never complete (postCandles would refuse it), nor are the ones after it", () => {
    const out = liveCandles(allBars([2]), P0, M, CANDLE, END + 600, 60);
    expect(out.map((c) => c.complete)).toEqual([false, false, false]);
    expect(() => barsToCandles(allBars([2]), P0, M, CANDLE)).toThrow(); // the settlement path refuses the same data
  });

  it("bars of the future (after now) and outside the three intervals are ignored", () => {
    const extra: Bar[] = [...allBars(), { t: END, open: 99, high: 120, low: 80, close: 99 }, { t: M - 60, open: 99, high: 120, low: 80, close: 99 }];
    expect(liveCandles(extra, P0, M, CANDLE, END + 60, 60)).toEqual(EXPECTED_FINAL.map((c) => ({ ...c, complete: true })));
    expect(liveCandles(allBars(), P0, M, CANDLE, M + 61, 60).length).toBe(1); // only minute 0 had passed
  });

  it("an invalid bar is a DataError, not a candle", () => {
    const bad: Bar[] = [{ t: M, open: 100, high: 99, low: 98, close: 100 }];
    expect(() => liveCandles(bad, P0, M, CANDLE, M + 120, 60)).toThrow();
  });
});

describe("createLiveService", () => {
  it("unknown round and a round before marketEnd: no feed call", async () => {
    const clock = { ms: (M - 1) * 1000 };
    const s = service(clock);
    expect(await s.svc.get(2n)).toEqual({ kind: "unknown" });
    expect(await s.svc.get(1n)).toEqual({ kind: "not_started" });
    expect(s.state.calls).toBe(0);
    clock.ms = M * 1000; // at marketEnd the market is over: served (no bar yet)
    const r = ok(await s.svc.get(1n));
    expect(r.candles).toEqual([]);
    expect(s.state.calls).toBe(1);
  });

  it("returns the exact shape: ids, mode, window, asOf, candles", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    const r = ok(await s.svc.get(1n));
    expect(Object.keys(r)).toEqual(["id", "ticker", "mode", "candleSec", "marketEnd", "candlesEnd", "asOf", "candles"]);
    expect(r).toEqual({
      id: "1",
      ticker: "AAPL",
      mode: "live",
      candleSec: 300,
      marketEnd: M,
      candlesEnd: END,
      asOf: M + 190,
      candles: [{ open: 0, close: 20, high: 35, low: -20, complete: false }],
    });
    expect(Object.keys(r.candles[0] ?? {})).toEqual(["open", "close", "high", "low", "complete"]);
    expect(s.state.asked).toEqual([[M, END]]); // the window the settlement path reads
  });

  it("passes the feed mode through", async () => {
    const clock = { ms: (M + 190) * 1000 };
    expect(ok(await service(clock, { mode: "replay" }).svc.get(1n)).mode).toBe("replay");
  });

  it("serves N requests within 60 s with one feed call, then reads again", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    for (let i = 0; i < 25; i++) {
      clock.ms += 1000; // 25 s in total
      ok(await s.svc.get(1n));
    }
    expect(s.state.calls).toBe(1);
    clock.ms = (M + 190 + 61) * 1000;
    const r = ok(await s.svc.get(1n));
    expect(s.state.calls).toBe(2);
    expect(r.asOf).toBe(M + 251);
    expect(r.candles.length).toBe(1);
    expect(r.candles[0]).toMatchObject({ close: 25, high: 45, low: -20 }); // minutes 0..3 are in by now: closes 10, 20, 30, 40
  });

  it("concurrent requests share one in-flight fetch", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    let release!: () => void;
    s.state.gate = new Promise<void>((r) => (release = r));
    const all = Promise.all([1, 2, 3, 4, 5].map(() => s.svc.get(1n)));
    await new Promise((r) => setTimeout(r, 10));
    expect(s.state.calls).toBe(1);
    release();
    const results = await all;
    expect(s.state.calls).toBe(1);
    for (const r of results) expect(ok(r)).toEqual(ok(results[0] as LiveResult));
  });

  it("a feed error serves the last cached value with its own asOf, and does not retry within 60 s", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    const first = ok(await s.svc.get(1n));
    s.state.fail = true;
    clock.ms += 61_000;
    const second = ok(await s.svc.get(1n)); // a call is made, fails, the old value is served
    expect(s.state.calls).toBe(2);
    expect(second).toEqual(first);
    expect(second.asOf).toBe(M + 190);
    clock.ms += 30_000;
    expect(ok(await s.svc.get(1n))).toEqual(first);
    expect(s.state.calls).toBe(2); // a failed call counts against the minute
    s.state.fail = false;
    clock.ms += 31_000;
    const third = ok(await s.svc.get(1n));
    expect(s.state.calls).toBe(3);
    expect(third.asOf).toBe(M + 190 + 61 + 30 + 31);
  });

  it("a feed error with nothing cached is unavailable, and it recovers on the next allowed call", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    s.state.fail = true;
    expect(await s.svc.get(1n)).toEqual({ kind: "unavailable" });
    expect(await s.svc.get(1n)).toEqual({ kind: "unavailable" });
    expect(s.state.calls).toBe(1);
    s.state.fail = false;
    clock.ms += 60_000;
    expect(ok(await s.svc.get(1n)).candles.length).toBe(1);
  });

  it("a bad bar from the provider is handled like a feed error (never thrown)", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock, { bars: [{ t: M, open: 100, high: 99, low: 98, close: 100 }] });
    expect(await s.svc.get(1n)).toEqual({ kind: "unavailable" });
  });

  it("after candlesEnd + delay with 3 complete candles the answer is cached for good", async () => {
    const clock = { ms: (END + 10) * 1000 };
    const s = service(clock);
    const early = ok(await s.svc.get(1n));
    expect(early.candles.map((c) => c.complete)).toEqual([true, true, false]);
    clock.ms = (END + 75) * 1000; // 65 s later: a new read is allowed
    const final = ok(await s.svc.get(1n));
    expect(s.state.calls).toBe(2);
    expect(final.candles).toEqual(EXPECTED_FINAL.map((c) => ({ ...c, complete: true })));
    clock.ms = (END + 100_000) * 1000;
    s.state.fail = true;
    expect(ok(await s.svc.get(1n))).toEqual(final);
    expect(s.state.calls).toBe(2);
  });

  it("a round that never completes is read once a minute until its settleDeadline, then never again", async () => {
    const clock = { ms: (END + 61) * 1000 };
    const s = service(clock, { bars: allBars([12]) }); // one bar of candle 3 never arrives
    const first = ok(await s.svc.get(1n));
    expect(first.candles.map((c) => c.complete)).toEqual([true, true, false]);
    let last = first;
    while (clock.ms < (DEADLINE + 1800) * 1000) {
      clock.ms += 61_000;
      last = ok(await s.svc.get(1n));
    }
    const calls = s.state.calls;
    expect(calls).toBeGreaterThan(30); // it did keep asking while the round could still settle
    expect(calls).toBeLessThanOrEqual(Math.ceil((DEADLINE - (END + 61)) / 61) + 2);
    for (let i = 0; i < 40; i++) {
      clock.ms += 61_000;
      expect(ok(await s.svc.get(1n))).toEqual(last); // the last cached value, for good
    }
    expect(s.state.calls).toBe(calls);
  });

  it("past the horizon with nothing ever fetched is unavailable and costs no call; an abandoned round stops early", async () => {
    const late = { ms: (DEADLINE + 1) * 1000 };
    const a = service(late);
    expect(await a.svc.get(1n)).toEqual({ kind: "unavailable" });
    expect(a.state.calls).toBe(0);

    const clock = { ms: (END + 61) * 1000 };
    const abandoned = { value: false };
    const f = fakeFeed(clock);
    const svc = createLiveService({ feed: f.feed, roundOf: () => ({ ...ROUND, abandoned: abandoned.value }), nowMs: () => clock.ms });
    const before = ok(await svc.get(1n));
    abandoned.value = true;
    clock.ms += 61_000;
    expect(ok(await svc.get(1n))).toEqual(before);
    expect(f.state.calls).toBe(1);
  });

  it("refuses a delaySec below the bar length (the parity with postCandles needs every bar of an interval in)", () => {
    const f = fakeFeed({ ms: 0 });
    for (const delaySec of [0, 59, -1, Number.NaN]) {
      expect(() => createLiveService({ feed: f.feed, roundOf: () => ROUND, delaySec })).toThrow(/delaySec/);
    }
    expect(() => createLiveService({ feed: f.feed, roundOf: () => ROUND, delaySec: 60 })).not.toThrow();
  });

  it("a request waits at most waitMs for a slow feed and gets the cache (or unavailable) while the read goes on", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const f = fakeFeed(clock);
    const svc = createLiveService({ feed: f.feed, roundOf: () => ROUND, nowMs: () => clock.ms, waitMs: 30 });
    // nothing cached yet, the feed hangs: 503 after waitMs, not after the feed
    let release!: () => void;
    f.state.gate = new Promise<void>((r) => (release = r));
    const t0 = Date.now();
    expect(await svc.get(1n)).toEqual({ kind: "unavailable" });
    expect(Date.now() - t0).toBeLessThan(1000);
    // a second request joins the same read and also gives up after waitMs
    expect(await svc.get(1n)).toEqual({ kind: "unavailable" });
    expect(f.state.calls).toBe(1);
    // the read finished in the background: the next request has the value
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(ok(await svc.get(1n)).candles.length).toBe(1);
    expect(f.state.calls).toBe(1);

    // with a cached value, a slow refresh is answered from the cache
    const cached = ok(await svc.get(1n));
    clock.ms += 61_000;
    f.state.gate = new Promise<void>((r) => (release = r));
    expect(ok(await svc.get(1n))).toEqual(cached);
    expect(f.state.calls).toBe(2);
    release();
  });

  it("the answer is a copy: changing it does not change the cache", async () => {
    const clock = { ms: (END + 61) * 1000 };
    const s = service(clock);
    const a = ok(await s.svc.get(1n));
    (a.candles[0] as { close: number }).close = 12345;
    a.candles.length = 0;
    expect(ok(await s.svc.get(1n)).candles[0]).toMatchObject({ close: 30 });
  });

  it("contains no p0 and no price: integers only", async () => {
    const clock = { ms: (END + 61) * 1000 };
    const text = JSON.stringify(ok(await service(clock).svc.get(1n)));
    expect(text).not.toContain(P0.toString());
    expect(text).not.toMatch(/p0|price/i);
    expect(text).not.toMatch(/\d\.\d/);
  });

  it("works through replayFeed (timestamps shifted into the present)", async () => {
    const clock = { ms: (END + 61) * 1000 };
    const past = fakeFeed({ ms: Number.MAX_SAFE_INTEGER }, { bars: allBars().map((b) => ({ ...b, t: b.t - 86_400 })) });
    const svc = createLiveService({
      feed: replayFeed(past.feed, 86_400),
      roundOf: () => ROUND,
      nowMs: () => clock.ms,
    });
    const r = ok(await svc.get(1n));
    expect(r.mode).toBe("replay");
    expect(r.candles).toEqual(EXPECTED_FINAL.map((c) => ({ ...c, complete: true })));
  });
});

describe("liveRoundFromState", () => {
  it("finds an opened round by id, not a planned one nor an id_mismatch", () => {
    const st = emptyState(31337, "0x0000000000000000000000000000000000000001");
    const cfg = { ticker: "AAPL", p0: "100000000", T: 15, commitEnd: 1, revealEnd: 2, marketEnd: M, candleSec: 300, settleDeadline: 4, entryStake: "10" };
    st.rounds.push({ seq: 1, cfg, fromBlock: "1", id: "1", stage: "open" });
    st.rounds.push({ seq: 2, cfg, fromBlock: "1", stage: "planned" });
    st.rounds.push({ seq: 3, cfg, fromBlock: "1", id: "3", stage: "done", outcome: "id_mismatch" });
    expect(liveRoundFromState(st, 1n)).toEqual({ ticker: "AAPL", p0: 100_000_000n, marketEnd: M, candleSec: 300, settleDeadline: 4, abandoned: false });
    st.rounds.push({ seq: 4, cfg, fromBlock: "1", id: "4", stage: "done", outcome: "settled" });
    st.rounds.push({ seq: 5, cfg, fromBlock: "1", id: "5", stage: "done", outcome: "missed_deadline" });
    expect(liveRoundFromState(st, 4n)?.abandoned).toBe(false);
    expect(liveRoundFromState(st, 5n)?.abandoned).toBe(true);
    expect(liveRoundFromState(st, 2n)).toBeUndefined();
    expect(liveRoundFromState(st, 3n)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------- over the relay

const relays: Relay[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of relays.splice(0)) await r.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const noChain: RelayChain = {
  chainNow: async () => 0,
  roundCount: async () => 0n,
  getRound: async () => ({ commitEnd: 0, revealEnd: 0 }),
  entryOf: async () => ({ kind: 0, revealed: false, hash: "0x" }),
  sendReveal: async () => "0x",
  waitReveal: async () => "success",
};

function relayWith(liveOf: RelayOptions["liveOf"], extra: Partial<RelayOptions> = {}): Relay {
  const r = createRelay({ chain: noChain, flushMs: 0, log: () => {}, liveOf, ...extra });
  relays.push(r);
  return r;
}

describe("GET /live/:id on the relay", () => {
  const get = (r: Relay, path: string, ip = "10.0.0.1", method = "GET") => r.handle({ method, path, ip, body: "" });

  it("maps the service results: 200 bare JSON, 404 unknown, 404 not started, 503 unavailable", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    const r = relayWith(s.svc.get);
    const good = await get(r, "/live/1");
    expect(good.status).toBe(200);
    expect(good.json).toMatchObject({ id: "1", candles: [{ open: 0, close: 20 }] });
    expect(await get(r, "/live/9")).toMatchObject({ status: 404, body: { ok: false, code: "UNKNOWN_ROUND" } });
    clock.ms = (M - 5) * 1000;
    const early = relayWith(service(clock).svc.get);
    expect(await get(early, "/live/1")).toMatchObject({ status: 404, body: { ok: false, code: "NOT_STARTED" } });
    const down = service({ ms: (M + 190) * 1000 });
    down.state.fail = true;
    expect(await get(relayWith(down.svc.get), "/live/1")).toMatchObject({ status: 503, body: { ok: false, code: "FEED_UNAVAILABLE" } });
  });

  it("400 for a bad id, 405 for a non-GET, 500 when liveOf throws, 404 without liveOf", async () => {
    const r = relayWith(async () => ({ kind: "unknown" }));
    for (const bad of ["/live/0", "/live/abc", "/live/-1", "/live/01", "/live/1.5", "/live/", "/live/1/2", "/live/" + "9".repeat(20)]) {
      expect(await get(r, bad), bad).toMatchObject({ status: 400, body: { code: "BAD_REQUEST" } });
    }
    expect(await get(r, "/live/1", "10.0.0.2", "POST")).toMatchObject({ status: 405 });
    const boom = relayWith(async () => {
      throw new Error("boom");
    });
    expect(await get(boom, "/live/1")).toMatchObject({ status: 500, body: { code: "INTERNAL" } });
    const none = createRelay({ chain: noChain, flushMs: 0, log: () => {} });
    expect(await get(none, "/live/1")).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  });

  it("has its own per-IP rate limit that does not use up the reveal budget", async () => {
    const r = relayWith(async () => ({ kind: "unknown" }), { liveBurst: 2, livePerMin: 1, ratePerMin: 1, burst: 1 });
    expect((await get(r, "/live/1")).status).toBe(404);
    expect((await get(r, "/live/1")).status).toBe(404);
    expect(await get(r, "/live/1")).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
    expect((await get(r, "/live/1", "10.0.0.2")).status).toBe(404);
    const rv = await r.handle({ method: "POST", path: "/reveal", ip: "10.0.0.1", contentType: "application/json", body: "{}" });
    expect(rv.status).toBe(400);
  });

  it("over HTTP: CORS for an allowed origin only, GET/OPTIONS preflight, same error shape", async () => {
    const clock = { ms: (M + 190) * 1000 };
    const s = service(clock);
    const r = relayWith(s.svc.get, { allowOrigins: ["https://app.example"] });
    const { port } = await r.listen(0);
    const base = `http://127.0.0.1:${port}`;

    const okRes = await fetch(`${base}/live/1`, { headers: { origin: "https://app.example" } });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(okRes.headers.get("content-type")).toBe("application/json");
    const json = (await okRes.json()) as { id: string; candles: unknown[] };
    expect(json.id).toBe("1");
    expect(json.candles.length).toBe(1);

    const other = await fetch(`${base}/live/1`, { headers: { origin: "https://evil.example" } });
    expect(other.status).toBe(200);
    expect(other.headers.get("access-control-allow-origin")).toBeNull();

    const pre = await fetch(`${base}/live/1`, { method: "OPTIONS", headers: { origin: "https://app.example" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(pre.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    const preEvil = await fetch(`${base}/live/1`, { method: "OPTIONS", headers: { origin: "https://evil.example" } });
    expect(preEvil.status).toBe(204);
    expect(preEvil.headers.get("access-control-allow-origin")).toBeNull();

    const nf = await fetch(`${base}/live/99`);
    expect(nf.status).toBe(404);
    expect(await nf.json()).toEqual({ ok: false, code: "UNKNOWN_ROUND", message: "no such round" });
    // the polling above cost one feed call
    expect(s.state.calls).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------- demo wiring

describe("demo wiring", () => {
  it("startDemo serves /live/1 from the round the loop opened, equal to what postCandles would post", async () => {
    const dir = mkdtempSync(join(tmpdir(), "live-demo-"));
    dirs.push(dir);
    const T0 = 1_800_000_000;
    const served: Bar[] = [];
    let calls = 0;
    const priceAt = (t: number): number => Math.round((123.4 + ((t / 60) % 13) * 0.01) * 100) / 100;
    const feed: PriceFeed = {
      mode: "live",
      attributionBase: "https://twelvedata.com/",
      attributionParams: {},
      async bars(_t, from, to) {
        calls++;
        const out: Bar[] = [];
        for (let t = Math.ceil(from / 60) * 60; t < to; t += 60) {
          const p = priceAt(t);
          out.push({ t, open: p, high: Math.round((p + 0.03) * 100) / 100, low: Math.round((p - 0.02) * 100) / 100, close: p });
        }
        served.push(...out);
        return out;
      },
    };
    const rounds = new Map<bigint, RoundConfig>();
    const chain = { now: T0 };
    const postedCalls: { id: bigint; path: readonly { close: number; high: number; low: number }[] }[] = [];
    const ops: LoopOps = {
      async verifyKeeper() {},
      chainNow: async () => chain.now,
      blockNumber: async () => 100n,
      async openRound(cfg) {
        const id = BigInt(rounds.size + 1);
        rounds.set(id, cfg);
        return id;
      },
      recoverRoundId: async () => undefined,
      async getRound(id) {
        const r = rounds.get(id);
        if (!r) throw new Error("unknown round");
        return r;
      },
      settled: async () => false,
      isVoid: async () => false,
      isFrozen: async () => false,
      freezeAll: async () => {},
      async postCandles(id, path) {
        postedCalls.push({ id, path });
      },
    };
    const clock = { ms: T0 * 1000 };
    const deps = { chainId: 31337, arenaAddress: "0x5FbDB2315678afecb367f032d93F642f64180aa3" } as unknown as KeeperDeps;
    const h = await startDemo({
      env: { RELAY_PORT: "0", RELAY_HOST: "127.0.0.1", KEEPER_STATE_DIR: dir, RELAY_ALLOW_ORIGIN: "https://app.example" },
      deps,
      ops,
      feed,
      nowMs: () => clock.ms,
      log: () => {},
    });
    try {
      const base = `http://127.0.0.1:${h.relayPort}`;
      expect((await fetch(`${base}/live/1`)).status).toBe(404); // no round yet
      await h.loop.tick();
      const rec = h.loop.state().rounds[0];
      if (!rec) throw new Error("no round");
      const marketEnd = rec.cfg.marketEnd;
      expect((await fetch(`${base}/live/1`)).status).toBe(404); // before marketEnd

      clock.ms = (marketEnd + 3 * 300 + 60) * 1000;
      const callsBefore = calls;
      const res = await fetch(`${base}/live/1`, { headers: { origin: "https://app.example" } });
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
      const body = (await res.json()) as { mode: string; marketEnd: number; candlesEnd: number; candles: { open: number; close: number; high: number; low: number; complete: boolean }[] };
      expect(calls).toBe(callsBefore + 1);
      expect(body).toMatchObject({ mode: "live", marketEnd, candlesEnd: marketEnd + 900 });
      expect(body.candles.map((c) => c.complete)).toEqual([true, true, true]);
      // the same conversion as the settlement path, on the same bars
      const posted = barsToCandles(served.filter((b) => b.t >= marketEnd && b.t < marketEnd + 900), BigInt(rec.cfg.p0), marketEnd, 300);
      expect(body.candles.map(({ close, high, low }) => ({ close, high, low }))).toEqual([...posted]);
      expect(body.candles[0]?.open).toBe(0);
      expect(body.candles[1]?.open).toBe(body.candles[0]?.close);
      expect(body.candles[2]?.open).toBe(body.candles[1]?.close);
      // parity with the settlement path: advance chain time, let the loop post through its (throttled) feed, and
      // compare what it passed to postCandles with the complete candles served here
      chain.now = marketEnd + 3 * 300 + 60;
      await h.loop.tick();
      expect(postedCalls.length).toBeGreaterThan(0);
      const postedPath = (postedCalls[0] as (typeof postedCalls)[number]).path.map(({ close, high, low }) => ({ close, high, low }));
      expect(body.candles.map(({ close, high, low }) => ({ close, high, low }))).toEqual(postedPath);
      // many more polls: no further provider call (cached for good)
      const callsAfterLoop = calls;
      for (let i = 0; i < 5; i++) await fetch(`${base}/live/1`);
      expect(calls).toBe(callsAfterLoop);
    } finally {
      await h.stop();
    }
  });
});
