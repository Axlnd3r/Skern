// GET /ticker: the live 5-minute candles of the Home page. Candle building (bp relative to the first open, no price),
// the provider budget (lazy, one read per interval, single flight, last good answer), the route (200 / 503 / 405 /
// 429 / CORS) and the demo and serve.ts wiring. No provider call is made: the feed is a mock.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Bar } from "../src/candles";
import { startDemo } from "../src/demo";
import type { LoopOps } from "../src/ops";
import { createRelay, type Relay, type RelayChain, type RelayOptions } from "../src/relay";
import type { KeeperDeps, RoundConfig } from "../src/rounds";
import { startServe } from "../src/serve";
import { replayFeed, type PriceFeed } from "../src/source";
import {
  MAX_TICKER_CANDLES,
  createTickerService,
  tickerCandles,
  tickerSettingsFromEnv,
  type TickerResponse,
  type TickerResult,
} from "../src/ticker";

const NOW = 1_800_000_000 + 7 * 60 + 25; // 7 min 25 s into a 5-minute grid cell (1_800_000_000 is a multiple of 300)
const CELL = 1_800_000_000 + 300; // start of the forming candle
const BASE_PX = 187.43; // a provider price: it must never appear in any output

const cents = (x: number): number => Math.round(x * 100) / 100;
/** A bar of minute `t` with a deterministic wiggle around BASE_PX. */
function barAt(t: number): Bar {
  const k = ((t / 60) % 17) - 8;
  const open = cents(BASE_PX + k * 0.07);
  const close = cents(BASE_PX + (k + 1) * 0.07);
  return { t, open, close, high: cents(Math.max(open, close) + 0.05), low: cents(Math.min(open, close) - 0.04) };
}
/** Every minute bar that started in [from, to). */
function minutes(from: number, to: number): Bar[] {
  const out: Bar[] = [];
  for (let t = Math.ceil(from / 60) * 60; t < to; t += 60) out.push(barAt(t));
  return out;
}

interface Clock {
  ms: number;
}

function mockFeed(clock: Clock, over: { mode?: "live" | "replay"; bars?: (from: number, to: number) => Bar[] } = {}) {
  const state = { calls: 0, fail: false, gate: undefined as Promise<void> | undefined, asked: [] as [number, number, number][] };
  const feed: PriceFeed = {
    mode: over.mode ?? "live",
    attributionBase: "https://twelvedata.com/",
    attributionParams: {},
    async bars(_ticker, from, to, interval) {
      state.calls++;
      state.asked.push([from, to, interval]);
      if (state.gate) await state.gate;
      if (state.fail) throw new Error("provider down https://secret.example/?apikey=SHOULD-NOT-LEAK");
      const nowSec = Math.floor(clock.ms / 1000);
      const all = over.bars ? over.bars(from, to) : minutes(from, to);
      return all.filter((b) => b.t >= from && b.t < to && b.t + 60 <= nowSec + 60); // the running minute is there too
    },
  };
  return { feed, state };
}

const okData = (r: TickerResult): TickerResponse => {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${r.kind}`);
  return r.data;
};

// ---------------------------------------------------------------------------------------------- candle building

describe("tickerCandles", () => {
  it("is bp relative to the open of the first candle: candles[0].open is 0, everything is an integer", () => {
    const r = tickerCandles(minutes(NOW - 3 * 3600, NOW + 1), 300, NOW);
    if (!r) throw new Error("no candles");
    expect(r.candles[0]?.open).toBe(0);
    for (const c of r.candles) {
      for (const v of [c.open, c.close, c.high, c.low]) expect(Number.isInteger(v)).toBe(true);
      expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
      expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
      expect(c.t % 300).toBe(0);
    }
    // oldest first, consecutive
    r.candles.forEach((c, i) => {
      if (i > 0) expect(c.t - (r.candles[i - 1] as { t: number }).t).toBe(300);
    });
  });

  it("known answer: one candle of 5 bars, open of the first bar, close of the last, extremes of the bar highs and lows", () => {
    const t0 = 1_800_000_000;
    const bars: Bar[] = [
      { t: t0, open: 100, high: 100.5, low: 99.9, close: 100.2 },
      { t: t0 + 60, open: 100.2, high: 101, low: 100.1, close: 100.9 },
      { t: t0 + 120, open: 100.9, high: 101.2, low: 100.7, close: 101.1 },
      { t: t0 + 180, open: 101.1, high: 101.1, low: 100.3, close: 100.4 },
      { t: t0 + 240, open: 100.4, high: 100.6, low: 99.8, close: 100.5 },
      // forming candle: one bar
      { t: t0 + 300, open: 100.5, high: 100.7, low: 100.4, close: 100.65 },
    ];
    const r = tickerCandles(bars, 300, t0 + 330);
    expect(r).toEqual({
      asOf: t0 + 300,
      candles: [
        { t: t0, open: 0, close: 50, high: 120, low: -20 },
        { t: t0 + 300, open: 50, close: 65, high: 70, low: 40 },
      ],
    });
  });

  it("returns at most 48 candles (the newest) and undefined without bars", () => {
    const many = tickerCandles(minutes(NOW - 10 * 3600, NOW + 1), 300, NOW);
    expect(many?.candles.length).toBe(MAX_TICKER_CANDLES);
    expect(many?.candles[MAX_TICKER_CANDLES - 1]?.t).toBe(CELL);
    expect(many?.candles[0]?.open).toBe(0);
    expect(tickerCandles([], 300, NOW)).toBeUndefined();
  });

  it("keeps only the contiguous newest run: a missing 5-minute bucket ends it", () => {
    const bars = [...minutes(CELL - 3600, CELL - 1200), ...minutes(CELL - 900, NOW + 1)];
    const r = tickerCandles(bars, 300, NOW);
    expect(r?.candles[0]?.t).toBe(CELL - 900);
    expect(r?.candles.length).toBe(4);
    expect(r?.candles[0]?.open).toBe(0);
  });

  it("ignores off-grid bars and bars that start after now, one bar per timestamp", () => {
    const base = minutes(CELL - 600, NOW + 1);
    const offGrid: Bar = { ...barAt(CELL), t: CELL + 17, high: 999, low: 1, open: 500, close: 500 };
    const future: Bar = { ...barAt(NOW + 120), t: Math.ceil((NOW + 120) / 60) * 60 };
    const dup: Bar = { ...barAt(CELL), close: barAt(CELL).close, high: barAt(CELL).high };
    const r = tickerCandles([...base, offGrid, future, dup], 300, NOW);
    const clean = tickerCandles(base, 300, NOW);
    expect(r).toEqual(clean);
  });

  it("refuses an invalid bar (high/low do not contain open and close) instead of drawing it", () => {
    const bars = minutes(CELL - 600, NOW + 1);
    bars[2] = { ...(bars[2] as Bar), high: (bars[2] as Bar).low - 1 };
    expect(() => tickerCandles(bars, 300, NOW)).toThrow(/high\/low/);
    const zero = minutes(CELL - 600, NOW + 1);
    zero[0] = { ...(zero[0] as Bar), open: 0 };
    expect(() => tickerCandles(zero, 300, NOW)).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------- the service

describe("ticker service: budget and answers", () => {
  const mk = (clock: Clock, over: Parameters<typeof mockFeed>[1] = {}, extra: Partial<Parameters<typeof createTickerService>[0]> = {}) => {
    const f = mockFeed(clock, over);
    const svc = createTickerService({ feed: f.feed, ticker: "AAPL", nowMs: () => clock.ms, ...extra });
    return { ...f, svc };
  };

  it("is lazy: creating it and waiting reads nothing", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock);
    clock.ms += 3 * 3600 * 1000;
    expect(s.state.calls).toBe(0);
  });

  it("at most one provider read per interval however often it is asked; a new read after the interval", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock); // default interval 150 s
    const first = okData(await s.svc.get());
    for (let i = 0; i < 30; i++) {
      clock.ms += 4000; // 120 s in total
      okData(await s.svc.get());
    }
    expect(s.state.calls).toBe(1);
    clock.ms = NOW * 1000 + 149_000;
    await s.svc.get();
    expect(s.state.calls).toBe(1);
    clock.ms = NOW * 1000 + 150_000;
    const next = okData(await s.svc.get());
    expect(s.state.calls).toBe(2);
    expect(next.nextUpdateSec).toBe(NOW + 300);
    expect(first.nextUpdateSec).toBe(NOW + 150);
    // a day of constant polling: never more than 86400 / 150 reads
    const day0 = s.state.calls;
    for (let sec = 1; sec <= 86_400; sec += 10) {
      clock.ms = (NOW + 150) * 1000 + sec * 1000;
      await s.svc.get();
    }
    expect(s.state.calls - day0).toBeLessThanOrEqual(Math.ceil(86_400 / 150));
  });

  it("honors a custom interval", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock, {}, { minIntervalSec: 60 });
    await s.svc.get();
    clock.ms += 59_000;
    await s.svc.get();
    expect(s.state.calls).toBe(1);
    clock.ms += 1000;
    const d = okData(await s.svc.get());
    expect(s.state.calls).toBe(2);
    expect(d.nextUpdateSec).toBe(NOW + 120);
  });

  it("single flight: concurrent requests share one provider read", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock);
    let release: () => void = () => {};
    s.state.gate = new Promise<void>((r) => (release = r));
    const all = Promise.all(Array.from({ length: 10 }, () => s.svc.get()));
    await new Promise((r) => setTimeout(r, 10));
    expect(s.state.calls).toBe(1);
    release();
    const results = await all;
    expect(s.state.calls).toBe(1);
    for (const r of results) expect(okData(r).candles.length).toBeGreaterThan(0);
  });

  it("a request waits at most waitMs for a slow read and then answers 503 / the cache; the read still finishes", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock, {}, { waitMs: 20 });
    let release: () => void = () => {};
    s.state.gate = new Promise<void>((r) => (release = r));
    expect((await s.svc.get()).kind).toBe("unavailable"); // nothing cached yet
    expect((await s.svc.get()).kind).toBe("unavailable"); // joins the same read
    expect(s.state.calls).toBe(1);
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect((await s.svc.get()).kind).toBe("ok");
    expect(s.state.calls).toBe(1);
  });

  it("serves the last good answer when a later read fails; a failed read counts (no retry inside the interval)", async () => {
    const clock = { ms: NOW * 1000 };
    const logs: string[] = [];
    const s = mk(clock, {}, { log: (m) => logs.push(m) });
    const good = okData(await s.svc.get());
    s.state.fail = true;
    clock.ms += 150_000;
    const stale = okData(await s.svc.get());
    expect(s.state.calls).toBe(2);
    expect(stale.asOf).toBe(good.asOf);
    expect(stale.candles).toEqual(good.candles);
    expect(stale.nextUpdateSec).toBe(NOW + 300); // the next read may happen 150 s after the failed attempt
    for (let i = 0; i < 20; i++) {
      clock.ms += 5000;
      await s.svc.get();
    }
    expect(s.state.calls).toBe(2);
    s.state.fail = false;
    clock.ms += 60_000;
    okData(await s.svc.get());
    expect(s.state.calls).toBe(3);
    // no provider text in the log
    expect(logs.join("\n")).not.toMatch(/SHOULD-NOT-LEAK|secret\.example|apikey/);
  });

  it("503 (unavailable) when there was never a good read: failure, no bars, or a stale newest bar", async () => {
    const clock = { ms: NOW * 1000 };
    const down = mk(clock);
    down.state.fail = true;
    expect((await down.svc.get()).kind).toBe("unavailable");

    const empty = mk(clock, { bars: () => [] });
    expect((await empty.svc.get()).kind).toBe("unavailable");

    // the market closed 2 hours ago: the newest bar is far too old to be called live
    const closed = mk(clock, { bars: (from, to) => minutes(from, Math.min(to, NOW - 7200)) });
    expect((await closed.svc.get()).kind).toBe("unavailable");

    // a bad bar is a failed read, never a drawn candle
    const bad = mk(clock, { bars: (from, to) => minutes(from, to).map((b, i) => (i === 3 ? { ...b, high: b.low - 1 } : b)) });
    expect((await bad.svc.get()).kind).toBe("unavailable");
  });

  it("asks for the 48 newest candle buckets of 1-minute bars through the feed, up to the running minute", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock);
    const d = okData(await s.svc.get());
    const [from, to, interval] = s.state.asked[0] as [number, number, number];
    expect(interval).toBe(60);
    expect(from).toBe(CELL - 47 * 300);
    expect(to).toBe(Math.floor(NOW / 60) * 60 + 60);
    expect(d.candles.length).toBe(48);
    expect(d.candles[47]?.t).toBe(CELL);
    expect(d.asOf).toBe(Math.floor(NOW / 60) * 60);
  });

  it("the replay feed is labeled replay and is read in the present clock", async () => {
    const OFFSET = 86_400;
    const clock = { ms: NOW * 1000 };
    // a "historical" provider that has bars one day ago
    const inner = mockFeed(clock, { bars: (from, to) => minutes(from, to) });
    const feed = replayFeed(inner.feed, OFFSET);
    const svc = createTickerService({ feed, ticker: "AAPL", nowMs: () => clock.ms });
    const d = okData(await svc.get());
    expect(d.mode).toBe("replay");
    expect(d.candles[47]?.t).toBe(CELL);
    expect(inner.state.asked[0]?.[0]).toBe(CELL - 47 * 300 - OFFSET);
    // live label for a live feed
    expect(okData(await mk(clock).svc.get()).mode).toBe("live");
  });

  it("the JSON has exactly the interface keys, only integers, and no price or p0", async () => {
    const clock = { ms: NOW * 1000 };
    const s = mk(clock);
    const d = okData(await s.svc.get());
    expect(Object.keys(d)).toEqual(["ticker", "mode", "candleSec", "asOf", "nextUpdateSec", "candles"]);
    expect(d).toMatchObject({ ticker: "AAPL", mode: "live", candleSec: 300 });
    for (const c of d.candles) expect(Object.keys(c).sort()).toEqual(["close", "high", "low", "open", "t"]);
    const json = JSON.stringify(d);
    expect(json).not.toMatch(/\d\.\d/); // no float anywhere
    expect(json).not.toMatch(/\b18[0-9]\b/); // BASE_PX = 187.43 (and its neighbours) never appear as a price
    expect(json).not.toMatch(/p0|price/i);
    // the answer is a copy: changing it does not change the cache
    d.candles[0] = { t: 1, open: 9, close: 9, high: 9, low: 9 };
    expect(okData(await s.svc.get()).candles[0]?.open).toBe(0);
  });
});

describe("tickerSettingsFromEnv", () => {
  it("defaults to AAPL and 150 s; takes DEMO_TICKER and TICKER_MIN_INTERVAL_SEC; refuses a quota-burning interval", () => {
    expect(tickerSettingsFromEnv({})).toEqual({ ticker: "AAPL", minIntervalSec: 150 });
    expect(tickerSettingsFromEnv({}, 300)).toEqual({ ticker: "AAPL", minIntervalSec: 300 });
    expect(tickerSettingsFromEnv({ TICKER_MIN_INTERVAL_SEC: "60" }, 300).minIntervalSec).toBe(60);
    expect(tickerSettingsFromEnv({ DEMO_TICKER: "MSFT", TICKER_MIN_INTERVAL_SEC: "300" })).toEqual({ ticker: "MSFT", minIntervalSec: 300 });
    for (const bad of ["0", "5", "29", "-60", "1.5", "abc", "1e3"]) {
      expect(() => tickerSettingsFromEnv({ TICKER_MIN_INTERVAL_SEC: bad }), bad).toThrow(/TICKER_MIN_INTERVAL_SEC/);
    }
  });
});

// ---------------------------------------------------------------------------------------------- the route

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

function relayWith(tickerOf: RelayOptions["tickerOf"], extra: Partial<RelayOptions> = {}): Relay {
  const r = createRelay({ chain: noChain, flushMs: 0, log: () => {}, tickerOf, ...extra });
  relays.push(r);
  return r;
}

describe("GET /ticker on the relay", () => {
  const get = (r: Relay, path = "/ticker", ip = "10.0.0.1", method = "GET") => r.handle({ method, path, ip, body: "" });
  const service = (clock: Clock, fail = false) => {
    const f = mockFeed(clock);
    f.state.fail = fail;
    return { ...f, svc: createTickerService({ feed: f.feed, ticker: "AAPL", nowMs: () => clock.ms }) };
  };

  it("200 with the bare ticker JSON; 503 {error: UNAVAILABLE} when there was never a good read", async () => {
    const good = relayWith(service({ ms: NOW * 1000 }).svc.get);
    const ok = await get(good);
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ ticker: "AAPL", mode: "live", candleSec: 300 });
    const down = relayWith(service({ ms: NOW * 1000 }, true).svc.get);
    const bad = await get(down);
    expect(bad.status).toBe(503);
    expect(bad.json).toEqual({ error: "UNAVAILABLE" });
  });

  it("405 for a non-GET, 500 when tickerOf throws, 404 without tickerOf, 404 for /ticker/x", async () => {
    const r = relayWith(async () => ({ kind: "unavailable" }));
    expect(await get(r, "/ticker", "10.0.0.2", "POST")).toMatchObject({ status: 405 });
    const boom = relayWith(async () => {
      throw new Error("boom");
    });
    expect(await get(boom)).toMatchObject({ status: 500, body: { code: "INTERNAL" } });
    const none = createRelay({ chain: noChain, flushMs: 0, log: () => {} });
    expect(await get(none)).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await get(r, "/ticker/x")).toMatchObject({ status: 404 });
  });

  it("has its own per-IP rate limit that does not use up the reveal budget", async () => {
    const r = relayWith(async () => ({ kind: "unavailable" }), { tickerBurst: 2, tickerPerMin: 1, ratePerMin: 1, burst: 1 });
    expect((await get(r)).status).toBe(503);
    expect((await get(r)).status).toBe(503);
    expect(await get(r)).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
    expect((await get(r, "/ticker", "10.0.0.2")).status).toBe(503);
    const rv = await r.handle({ method: "POST", path: "/reveal", ip: "10.0.0.1", contentType: "application/json", body: "{}" });
    expect(rv.status).toBe(400);
  });

  it("over HTTP: CORS for an allowed origin only (as /live), preflight, the exact 503 body", async () => {
    const r = relayWith(service({ ms: NOW * 1000 }).svc.get, { allowOrigins: ["https://app.example"] });
    const { port } = await r.listen(0);
    const base = `http://127.0.0.1:${port}`;

    const okRes = await fetch(`${base}/ticker?x=1`, { headers: { origin: "https://app.example" } });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(okRes.headers.get("content-type")).toBe("application/json");
    const json = (await okRes.json()) as TickerResponse;
    expect(json.candles[0]?.open).toBe(0);
    expect(json.candles.length).toBe(48);

    const other = await fetch(`${base}/ticker`, { headers: { origin: "https://evil.example" } });
    expect(other.status).toBe(200);
    expect(other.headers.get("access-control-allow-origin")).toBeNull();

    const pre = await fetch(`${base}/ticker`, { method: "OPTIONS", headers: { origin: "https://app.example" } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(pre.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    const preEvil = await fetch(`${base}/ticker`, { method: "OPTIONS", headers: { origin: "https://evil.example" } });
    expect(preEvil.status).toBe(204);
    expect(preEvil.headers.get("access-control-allow-origin")).toBeNull();

    const down = relayWith(service({ ms: NOW * 1000 }, true).svc.get, { allowOrigins: ["https://app.example"] });
    const d = await down.listen(0);
    const bad = await fetch(`http://127.0.0.1:${d.port}/ticker`, { headers: { origin: "https://app.example" } });
    expect(bad.status).toBe(503);
    expect(bad.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(await bad.json()).toEqual({ error: "UNAVAILABLE" });
  });
});

// ---------------------------------------------------------------------------------------------- wiring

describe("serve.ts: relay + ticker only", () => {
  it("serves /health and /ticker with no key and no chain, 404 for /live and /context, and sends no reveal", async () => {
    const clock = { ms: NOW * 1000 };
    const f = mockFeed(clock);
    const h = await startServe({
      env: { RELAY_PORT: "0", RELAY_HOST: "127.0.0.1", RELAY_ALLOW_ORIGIN: "https://app.example", KEEPER_STATE_DIR: join(tmpdir(), "no-such-keeper-dir") },
      feed: f.feed,
      nowMs: () => clock.ms,
      log: () => {},
    });
    try {
      const base = `http://127.0.0.1:${h.port}`;
      expect((await fetch(`${base}/health`)).status).toBe(200);
      const t = await fetch(`${base}/ticker`, { headers: { origin: "https://app.example" } });
      expect(t.status).toBe(200);
      expect(t.headers.get("access-control-allow-origin")).toBe("https://app.example");
      expect(((await t.json()) as TickerResponse).candles[0]?.open).toBe(0);
      for (let i = 0; i < 5; i++) await fetch(`${base}/ticker`);
      expect(f.state.calls).toBe(1);
      expect((await fetch(`${base}/live/1`)).status).toBe(404);
      expect((await fetch(`${base}/context/1`)).status).toBe(404);
      const flat = { close: 0, high: 0, low: 0 };
      const body = JSON.stringify({ id: "1", who: "0x5FbDB2315678afecb367f032d93F642f64180aa3", salt: `0x${"11".repeat(32)}`, path: [flat, flat, flat] });
      const rv = await fetch(`${base}/reveal`, { method: "POST", headers: { "content-type": "application/json" }, body });
      expect(rv.status).toBe(503); // no chain here: nothing can be sent
      expect(((await rv.json()) as { code: string }).code).toBe("RPC_ERROR");
    } finally {
      await h.stop();
    }
  });

  it("without a TWELVEDATA_API_KEY and no injected feed it refuses to start; a bad interval refuses too", async () => {
    await expect(startServe({ env: { RELAY_PORT: "0" }, log: () => {} })).rejects.toThrow(/TWELVEDATA_API_KEY/);
    const f = mockFeed({ ms: NOW * 1000 });
    await expect(startServe({ env: { RELAY_PORT: "0", TICKER_MIN_INTERVAL_SEC: "2" }, feed: f.feed, log: () => {} })).rejects.toThrow(/TICKER_MIN_INTERVAL_SEC/);
  });

  it("never reads KEEPER_PRIVATE_KEY", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/serve.ts", import.meta.url), "utf8");
    expect(src.replace(/^\s*\/\/.*$/gm, "")).not.toMatch(/PRIVATE_KEY|privateKeyToAccount|createKeeperDeps|loadKeeperConfig/);
  });
});

describe("keeper/.env.example", () => {
  it("documents the ticker interval and how to run serve.ts, with no secret value", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    expect(text).toMatch(/^# TICKER_MIN_INTERVAL_SEC=$/m);
    expect(text).toMatch(/300 s in demo\.ts/);
    expect(text).toMatch(/150 s in\s+# serve\.ts/);
    expect(text).toContain("pnpm dlx tsx keeper/src/serve.ts");
  });
});

describe("demo wiring", () => {
  for (const c of [
    { name: "startDemo serves /ticker next to /live with the same feed, one provider read for many polls; the default interval is 300 s", env: {}, interval: 300 },
    { name: "TICKER_MIN_INTERVAL_SEC overrides the demo default of 300 s", env: { TICKER_MIN_INTERVAL_SEC: "60" }, interval: 60 },
  ]) {
  it(c.name, async () => {
    const dir = mkdtempSync(join(tmpdir(), "ticker-demo-"));
    dirs.push(dir);
    const T0 = 1_800_000_000;
    let tickerReads = 0;
    const feed: PriceFeed = {
      mode: "live",
      attributionBase: "https://twelvedata.com/",
      attributionParams: {},
      async bars(_t, from, to) {
        if (to - from > 10_000) tickerReads++; // only the ticker reads a window of about 48 candles (the loop reads 2 h)
        return minutes(from, to);
      },
    };
    const clock = { ms: (T0 + 425) * 1000 };
    const rounds = new Map<bigint, RoundConfig>();
    const ops: LoopOps = {
      async verifyKeeper() {},
      chainNow: async () => T0,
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
      async postCandles() {},
    };
    const deps = { chainId: 31337, arenaAddress: "0x5FbDB2315678afecb367f032d93F642f64180aa3" } as unknown as KeeperDeps;
    const h = await startDemo({
      env: { RELAY_PORT: "0", RELAY_HOST: "127.0.0.1", KEEPER_STATE_DIR: dir, RELAY_ALLOW_ORIGIN: "https://app.example", ...c.env },
      deps,
      ops,
      feed,
      nowMs: () => clock.ms,
      log: () => {},
    });
    try {
      const base = `http://127.0.0.1:${h.relayPort}`;
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${base}/ticker`, { headers: { origin: "https://app.example" } });
        expect(res.status).toBe(200);
        expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
        const body = (await res.json()) as TickerResponse;
        expect(body).toMatchObject({ ticker: "AAPL", mode: "live", candleSec: 300 });
        expect(body.candles[0]?.open).toBe(0);
      }
      expect(tickerReads).toBe(1);
      const first = (await (await fetch(`${base}/ticker`)).json()) as TickerResponse;
      expect(first.nextUpdateSec).toBe(T0 + 425 + c.interval);
      // just before the interval is over: still no second read; at the interval: exactly one more
      clock.ms = (T0 + 425 + c.interval - 1) * 1000;
      await fetch(`${base}/ticker`);
      expect(tickerReads).toBe(1);
      clock.ms = (T0 + 425 + c.interval) * 1000;
      await fetch(`${base}/ticker`);
      expect(tickerReads).toBe(2);
    } finally {
      await h.stop();
    }
  });
  }
});
