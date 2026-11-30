// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./chain", () => ({ keeperUrl: "http://k.test" }));

import { useRoundContext } from "./useRoundContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ id }: { id: bigint | undefined }) {
  const s = useRoundContext(id);
  return <p data-status={s.status}>{s.status === "ready" ? `close:${s.history[0]?.close}` : s.status}</p>;
}

const body = (close: number) => ({ ticker: "AAPL", T: 9, candleCount: 3, recentCandlesBp: [{ close, high: close + 1, low: close - 1 }] });
const ok = (close: number) => new Response(JSON.stringify(body(close)), { status: 200 });
const notFound = () => new Response("{}", { status: 404 });

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const status = () => container.querySelector("p")?.getAttribute("data-status");
const text = () => container.querySelector("p")?.textContent;
const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const render = (id: bigint | undefined) => act(() => root.render(<Probe id={id} />));

beforeEach(() => {
  vi.useFakeTimers();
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

describe("useRoundContext", () => {
  it("is unavailable at once, with no request, when there is no live round", async () => {
    render(undefined);
    await settle(60_000);
    expect(status()).toBe("unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a new round id shows loading and never the previous round's history", async () => {
    fetchMock.mockImplementationOnce(async () => ok(11));
    render(1n);
    await settle();
    expect(text()).toBe("close:11");
    fetchMock.mockImplementation(() => new Promise(() => undefined)); // round 2 never answers
    render(2n);
    expect(status()).toBe("loading"); // already in the first render after the id changed
    await settle(1_000);
    expect(status()).toBe("loading");
    expect(text()).not.toMatch(/close:11/);
    expect((fetchMock.mock.calls.at(-1) as [string])[0]).toBe("http://k.test/context/2");
  });

  it("four 404s: exactly 4 requests, then unavailable, and nothing more afterwards", async () => {
    fetchMock.mockImplementation(async () => notFound());
    render(1n);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(status()).toBe("loading");
    await settle(8_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await settle(8_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await settle(8_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(status()).toBe("unavailable");
    await settle(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(status()).toBe("unavailable");
  });

  it("a 404 followed by a valid answer becomes ready", async () => {
    fetchMock.mockImplementationOnce(async () => notFound()).mockImplementation(async () => ok(7));
    render(1n);
    await settle();
    expect(status()).toBe("loading");
    await settle(8_000);
    expect(text()).toBe("close:7");
  });

  it("unmounting during the retry wait stops all requests", async () => {
    fetchMock.mockImplementation(async () => notFound());
    render(1n);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    await settle(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    root = createRoot(container); // the afterEach unmounts this one
  });
});
