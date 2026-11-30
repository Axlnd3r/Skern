import { describe, expect, it, vi } from "vitest";
import { MAX_HISTORY, fetchRoundContext, parseRoundContext, readyState } from "./roundContext";

const good = {
  ticker: "AAPL",
  T: 9,
  candleCount: 3,
  recentCandlesBp: [
    { close: -4, high: 2, low: -8 },
    { close: 3, high: 6, low: -5 },
    { close: 0, high: 4, low: -2 },
  ],
};

describe("parseRoundContext", () => {
  it("accepts the keeper shape and keeps the history in order", () => {
    const v = parseRoundContext(good);
    expect(v).toEqual({ T: 9, history: good.recentCandlesBp });
  });

  it("accepts a history far larger than T (real moves are not limited by the tolerance)", () => {
    const v = parseRoundContext({ ...good, recentCandlesBp: [{ close: 120, high: 150, low: -40 }] });
    expect(v?.history).toEqual([{ close: 120, high: 150, low: -40 }]);
  });

  it("an empty history is unavailable (nothing to draw)", () => {
    expect(parseRoundContext({ ...good, recentCandlesBp: [] })).toBeNull();
  });

  it("rejects anything that is not the exact shape", () => {
    const bad: unknown[] = [
      null,
      undefined,
      "x",
      7,
      [],
      {},
      { ...good, candleCount: 2 },
      { ...good, candleCount: "3" },
      { ...good, T: 0 },
      { ...good, T: -1 },
      { ...good, T: 1.5 },
      { ...good, T: "9" },
      { ...good, T: 2 ** 31 },
      { ...good, ticker: 5 },
      { ...good, recentCandlesBp: "nope" },
      { ...good, recentCandlesBp: null },
      { ...good, recentCandlesBp: [null] },
      { ...good, recentCandlesBp: [{ close: 1, high: 2 }] },
      { ...good, recentCandlesBp: [{ close: 1.5, high: 2, low: 0 }] },
      { ...good, recentCandlesBp: [{ close: "1", high: 2, low: 0 }] },
      { ...good, recentCandlesBp: [{ close: NaN, high: 2, low: 0 }] },
      { ...good, recentCandlesBp: [{ close: Infinity, high: 2, low: 0 }] },
      { ...good, recentCandlesBp: [{ close: 5, high: 2, low: 0 }] }, // close above high
      { ...good, recentCandlesBp: [{ close: -5, high: 2, low: -2 }] }, // close below low
      { ...good, recentCandlesBp: [{ close: 0, high: -1, low: 1 }] }, // high below low
      { ...good, recentCandlesBp: [{ close: 2 ** 31, high: 2 ** 31, low: 0 }] },
      { ...good, recentCandlesBp: [{ close: 0, high: 2_000_000, low: 0 }] }, // absurd move
    ];
    for (const b of bad) expect(parseRoundContext(b), JSON.stringify(b)).toBeNull();
  });

  it("bounds the length", () => {
    const row = { close: 0, high: 1, low: -1 };
    expect(parseRoundContext({ ...good, recentCandlesBp: Array.from({ length: MAX_HISTORY }, () => row) })?.history).toHaveLength(MAX_HISTORY);
    expect(parseRoundContext({ ...good, recentCandlesBp: Array.from({ length: MAX_HISTORY + 1 }, () => row) })).toBeNull();
  });

  it("returns only known fields (extra keys, such as a price, are dropped)", () => {
    const v = parseRoundContext({
      ...good,
      p0: "187.12",
      recentCandlesBp: [{ close: 0, high: 1, low: -1, price: 187.1, __proto__: { x: 1 } }],
    });
    expect(v).toEqual({ T: 9, history: [{ close: 0, high: 1, low: -1 }] });
    expect(JSON.stringify(v)).not.toMatch(/187|price|p0/);
  });
});

describe("parseRoundContext optional metadata (Task 24 fields)", () => {
  const meta = { candleSec: 300, historyEndTs: 1_764_500_000, mode: "replay" };

  it("keeps candleSec, historyEndTs and mode when valid", () => {
    expect(parseRoundContext({ ...good, ...meta })).toEqual({ T: 9, history: good.recentCandlesBp, ...meta });
    expect(parseRoundContext({ ...good, mode: "live" })?.mode).toBe("live");
  });

  it("without the fields the view has none of them (old keeper)", () => {
    const v = parseRoundContext(good) as Record<string, unknown>;
    for (const k of ["candleSec", "historyEndTs", "mode"]) expect(k in v, k).toBe(false);
  });

  it("an invalid optional field is dropped alone; the context and the other fields stay", () => {
    const badCandle = [0, 59, 86_401, 5.5, "300", NaN, Infinity, null, -300, 2 ** 53];
    for (const candleSec of badCandle) {
      const v = parseRoundContext({ ...good, ...meta, candleSec });
      expect(v, String(candleSec)).not.toBeNull();
      expect(v && "candleSec" in v, String(candleSec)).toBe(false);
      expect(v?.historyEndTs).toBe(meta.historyEndTs);
      expect(v?.mode).toBe("replay");
    }
    const badTs = [-1, 1.5, "1764500000", NaN, Infinity, null, 2 ** 53];
    for (const historyEndTs of badTs) {
      const v = parseRoundContext({ ...good, ...meta, historyEndTs });
      expect(v, String(historyEndTs)).not.toBeNull();
      expect(v && "historyEndTs" in v, String(historyEndTs)).toBe(false);
      expect(v?.candleSec).toBe(300);
    }
    for (const mode of ["", "Replay", "LIVE", "demo", 1, null, {}, ["live"]]) {
      const v = parseRoundContext({ ...good, ...meta, mode });
      expect(v, JSON.stringify(mode)).not.toBeNull();
      expect(v && "mode" in v, JSON.stringify(mode)).toBe(false);
      expect(v?.candleSec).toBe(300);
    }
  });

  it("accepts the range edges 60 and 86400", () => {
    expect(parseRoundContext({ ...good, candleSec: 60 })?.candleSec).toBe(60);
    expect(parseRoundContext({ ...good, candleSec: 86_400 })?.candleSec).toBe(86_400);
  });

  it("readyState carries the history and only the metadata that is present, never T", () => {
    expect(readyState(parseRoundContext({ ...good, ...meta })!)).toEqual({ status: "ready", history: good.recentCandlesBp, ...meta });
    expect(readyState(parseRoundContext(good)!)).toEqual({ status: "ready", history: good.recentCandlesBp });
    expect("T" in readyState(parseRoundContext(good)!)).toBe(false);
  });
});

describe("fetchRoundContext", () => {
  const json = (body: unknown, init: { status?: number } = {}) => new Response(JSON.stringify(body), { status: init.status ?? 200 });
  const deps = (f: typeof fetch, baseUrl: string | null = "http://k.test") => ({ fetch: f, baseUrl: baseUrl ?? undefined, timeoutMs: 1000 });

  it("GETs {keeper}/context/{id} and returns the validated view", async () => {
    const f = vi.fn(async () => json(good));
    const v = await fetchRoundContext(deps(f as unknown as typeof fetch), 7n);
    expect(v?.history).toHaveLength(3);
    const call = (f.mock.calls as unknown as [string, RequestInit][])[0] as [string, RequestInit];
    expect(call[0]).toBe("http://k.test/context/7");
    expect(call[1].method ?? "GET").toBe("GET");
    expect(call[1].credentials).toBe("omit");
  });

  it("is null when the keeper is not configured, 404, other statuses, bad JSON, bad shape, huge bodies or a network error", async () => {
    const run = (f: typeof fetch, base?: string | null) => fetchRoundContext(deps(f, base), 1n);
    expect(await run((async () => json(good)) as unknown as typeof fetch, null)).toBeNull();
    expect(await run((async () => json({ ok: false }, { status: 404 })) as unknown as typeof fetch)).toBeNull();
    expect(await run((async () => json(good, { status: 500 })) as unknown as typeof fetch)).toBeNull();
    expect(await run((async () => new Response("<html>")) as unknown as typeof fetch)).toBeNull();
    expect(await run((async () => json({ ...good, candleCount: 9 })) as unknown as typeof fetch)).toBeNull();
    expect(await run((async () => new Response(" ".repeat(200_000) + JSON.stringify(good))) as unknown as typeof fetch)).toBeNull();
    expect(
      await run((async () => {
        throw new TypeError("Failed to fetch");
      }) as unknown as typeof fetch),
    ).toBeNull();
  });

  it("aborts after the timeout", async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
    const v = await fetchRoundContext({ fetch: f as unknown as typeof fetch, baseUrl: "http://k.test", timeoutMs: 5 }, 1n);
    expect(v).toBeNull();
  });
});
