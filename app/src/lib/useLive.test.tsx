// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Phase } from "./round";

vi.mock("./chain", () => ({ keeperUrl: "http://k.test" }));

import { useLive } from "./useLive";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ id, phase }: { id: bigint | undefined; phase: Phase | undefined }) {
  const s = useLive(id, phase);
  return <p data-status={s.status}>{s.status === "ready" ? `n:${s.live.candles.length}:${s.live.id}` : s.status}</p>;
}

const NOW = 1_000_000;
const body = (id: string, n: number, complete: number) => ({
  id,
  ticker: "AAPL",
  mode: "live",
  candleSec: 300,
  marketEnd: NOW - 100,
  candlesEnd: NOW - 100 + 900,
  asOf: NOW,
  candles: Array.from({ length: n }, (_, i) => ({ open: 0, close: 0, high: 0, low: 0, complete: i < complete })),
});
const answer = (id: string, n: number, complete: number) => async () => new Response(JSON.stringify(body(id, n, complete)), { status: 200 });
const down = async () => new Response("{}", { status: 503 });

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const text = () => container.querySelector("p")?.textContent;
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const render = (id: bigint | undefined, phase: Phase | undefined) => act(() => root.render(<Probe id={id} phase={phase} />));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useLive", () => {
  it("no request outside the play and settled phases or without a round", async () => {
    for (const [id, phase] of [[undefined, "play"], [1n, "market"], [1n, "commit"], [1n, "void"], [1n, undefined]] as const) {
      render(id, phase);
      await settle(60_000);
      expect(text()).toBe("unavailable");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("polls every 20 s while a candle is forming and stops once all 3 are complete", async () => {
    fetchMock.mockImplementation(answer("1", 2, 1));
    render(1n, "play");
    await settle();
    expect(text()).toBe("n:2:1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await settle(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockImplementation(answer("1", 3, 3));
    await settle(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(text()).toBe("n:3:1");
    await settle(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(3); // all complete: no more requests
  });

  it("a failed poll keeps the last good answer", async () => {
    fetchMock.mockImplementationOnce(answer("1", 1, 0)).mockImplementation(down);
    render(1n, "play");
    await settle();
    expect(text()).toBe("n:1:1");
    await settle(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(text()).toBe("n:1:1");
  });

  it("a keeper that never answers is unavailable (and keeps being asked while the candles can still form)", async () => {
    fetchMock.mockImplementation(down);
    render(1n, "play");
    expect(text()).toBe("loading");
    await settle();
    expect(text()).toBe("unavailable");
    await settle(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops asking 5 minutes after candlesEnd even if a candle never completes", async () => {
    fetchMock.mockImplementation(answer("1", 2, 2));
    render(1n, "play");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime((NOW - 100 + 900 + 301) * 1000); // past candlesEnd + 300 s
    await settle(20_000);
    const calls = fetchMock.mock.calls.length;
    await settle(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("in the settled phase it asks exactly once (for the replay label) and never polls", async () => {
    fetchMock.mockImplementation(answer("1", 1, 0));
    render(1n, "settled");
    await settle(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a new round id shows loading and never the previous round's candles", async () => {
    fetchMock.mockImplementationOnce(answer("1", 2, 1));
    render(1n, "play");
    await settle();
    expect(text()).toBe("n:2:1");
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    render(2n, "play");
    expect(text()).toBe("loading");
    await settle(1_000);
    expect(text()).toBe("loading");
  });

  it("unmounting stops all requests", async () => {
    fetchMock.mockImplementation(answer("1", 1, 0));
    render(1n, "play");
    await settle();
    act(() => root.unmount());
    await settle(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });
});
