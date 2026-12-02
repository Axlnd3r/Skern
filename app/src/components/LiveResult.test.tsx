// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { score, type Path } from "../../../shared/score";
import type { LiveCandle, LiveView } from "@/lib/live";
import type { OwnPath } from "@/lib/liveResult";
import type { HistoryState } from "@/lib/roundContext";
import type { LiveState } from "@/lib/useLive";
import { EXPLAINER, LiveResultView, REPLAY_TEXT, type LiveResultViewProps } from "./LiveResult";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const OWN: Path = [
  { close: 4, high: 6, low: -1 },
  { close: 2, high: 5, low: 0 },
  { close: 6, high: 8, low: 1 },
];
const HUMAN: Path = [
  { close: 3, high: 5, low: -1 },
  { close: 3, high: 5, low: 1 },
  { close: 4, high: 6, low: 2 },
];
const REAL: Path = [
  { close: 3, high: 5, low: -2 },
  { close: 1, high: 4, low: -1 },
  { close: 5, high: 7, low: 0 },
];
const T = 9;
const lc = (open: number, close: number, complete: boolean): LiveCandle => ({ open, close, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, complete });
const liveOf = (candles: LiveCandle[], mode: "live" | "replay" = "live"): LiveState => {
  const live: LiveView = { id: "1", ticker: "AAPL", mode, candleSec: 300, marketEnd: 0, candlesEnd: 900, asOf: 3600 * 14 + 300, candles };
  return { status: "ready", live };
};
const own: OwnPath = { path: OWN, source: "chain" };
const history: HistoryState = { status: "ready", history: Array.from({ length: 20 }, (_, i) => ({ close: i - 10, high: i - 8, low: i - 12 })) };

function render(over: Partial<LiveResultViewProps> = {}) {
  const props: LiveResultViewProps = { T, history, live: liveOf([]), own, human: null, agent: null, ...over };
  act(() => root.render(<LiveResultView {...props} />));
}
const q = (sel: string) => container.querySelector(sel);
const text = (sel: string) => q(sel)?.textContent ?? "";

describe("LiveResultView while the candles form", () => {
  it("fewer than 3 complete: no score number, a per-candle comparison instead, the forming candle marked", () => {
    render({ live: liveOf([lc(0, 3, true), lc(3, 1, false)]) });
    expect(q("[data-testid=live-score]")).toBeNull();
    expect(q("[data-live-score]")).toBeNull();
    expect(text("[data-testid=live-no-score]")).toMatch(/all 3 real candles are complete/i);
    expect(text("[data-testid=live-status]")).toMatch(/1 of 3 complete, candle 2 still forming/);
    expect(text("[data-testid=live-status]")).toMatch(/14:05 UTC/);
    const rows = [...container.querySelectorAll("[data-testid=live-facts] tbody tr")];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toMatch(/1.*\+0\.04%.*\+0\.03%.*\+0\.01%.*same/);
    expect(rows[1]?.textContent).toMatch(/2 \(forming\)/);
    // the chart marks the forming real candle (dashed outline, no solid fill) and says so
    const real = [...container.querySelectorAll('[data-series="real"]')];
    expect(real).toHaveLength(2);
    expect(real[0]?.getAttribute("data-forming")).toBeNull();
    expect(real[1]?.getAttribute("data-forming")).toBe("true");
    expect(real[1]?.querySelector("rect")?.getAttribute("class")).toContain("forming");
    expect(real[1]?.querySelector("rect")?.getAttribute("fill")).toBeNull();
    // a complete real candle is solid by direction (0 -> 3 closes above its open: green), with no fill attribute of its own
    expect(real[0]?.querySelector("rect")?.getAttribute("class")).toBe("body up");
    expect(real[0]?.querySelector("line")?.getAttribute("class")).toBe("wick up");
    expect(text("[data-testid=forming-label]")).toBe("forming");
    expect(text(".legend")).toMatch(/still forming/);
  });

  it("3 complete candles: a provisional score from the shared score, labeled", () => {
    render({ live: liveOf([lc(0, 3, true), lc(3, 1, true), lc(1, 5, true)]) });
    const real: Path = [
      { close: 3, high: 4, low: -1 },
      { close: 1, high: 4, low: 0 },
      { close: 5, high: 6, low: 0 },
    ];
    const el = q("[data-testid=live-score]") as HTMLElement;
    expect(q("[data-live-score]")?.getAttribute("data-live-score")).toBe(String(score(OWN, real, T)));
    expect(el.textContent).toMatch(/provisional until settled/i);
    expect(el.textContent).toMatch(/your score so far/i);
  });

  it("a path that is only saved in this browser has no score", () => {
    render({ own: { path: OWN, source: "local" }, live: liveOf([lc(0, 3, true), lc(3, 1, true), lc(1, 5, true)]) });
    expect(q("[data-live-score]")).toBeNull();
    expect(text("[data-testid=live-no-own]")).toMatch(/not revealed on chain/i);
  });

  it("no own path: says so, the chart and explainer still show", () => {
    render({ own: null, live: liveOf([lc(0, 3, true)]) });
    expect(text("[data-testid=live-no-own]")).toMatch(/no path of yours/i);
    expect(q("svg.chart")).not.toBeNull();
    expect(q("[data-testid=live-facts]")).toBeNull();
  });

  it("draws your path, both consensus paths when frozen and the history", () => {
    render({ human: HUMAN, agent: REAL, live: liveOf([lc(0, 3, true)]) });
    expect(container.querySelectorAll('[data-series="own"]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-series="human"]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-series="agent"]')).toHaveLength(3);
    expect(container.querySelectorAll(".hist-body").length).toBeGreaterThan(0);
    expect(q("[data-testid=now-divider]")).not.toBeNull();
  });
});

describe("LiveResultView without the keeper", () => {
  it("play phase: the page says live candles are not available and still shows the chart and explainer", () => {
    render({ live: { status: "unavailable" }, history: { status: "unavailable" } });
    expect(text("[data-testid=live-status]")).toMatch(/not available right now/i);
    expect(q("svg.chart")).not.toBeNull();
    expect(container.querySelectorAll(".hist-body")).toHaveLength(0);
    expect(text("[data-testid=live-explainer]")).toBe(EXPLAINER);
    expect(q("[data-live-score]")).toBeNull();
  });
  it("loading", () => {
    render({ live: { status: "loading" } });
    expect(text("[data-testid=live-status]")).toMatch(/looking for the real candles/i);
  });
});

describe("replay label and the rest of the text", () => {
  it("replay mode carries the visible label with the exact wording", () => {
    render({ live: liveOf([lc(0, 3, true)], "replay") });
    expect(text("[data-testid=replay-label]")).toContain(REPLAY_TEXT);
    expect(text("[data-testid=replay-label]")).toMatch(/^replay/i);
    expect(REPLAY_TEXT).toBe("Replay: a past session shifted to now, a mechanism demo, not a live prediction.");
  });
  it("no replay label for a live session or without the keeper", () => {
    render({ live: liveOf([lc(0, 3, true)], "live") });
    expect(q("[data-testid=replay-label]")).toBeNull();
    render({ live: { status: "unavailable" } });
    expect(q("[data-testid=replay-label]")).toBeNull();
  });
  it("the explainer gives the weights in plain words and the baseline rule", () => {
    render();
    const t = text("[data-testid=live-explainer]");
    expect(t).toMatch(/close counts 50%/);
    expect(t).toMatch(/range 20%/);
    expect(t).toMatch(/direction 30%/);
    expect(t).toMatch(/0 to 100/);
    expect(t).toMatch(/baseline/);
    expect(t).toMatch(/reward/);
  });
  it("shows percent moves (axis, table, labels), never bp or a price", () => {
    render({ live: liveOf([lc(0, 3, true), lc(3, 1, false)]) });
    const axis = [...container.querySelectorAll("text.axis")].map((t) => t.textContent ?? "");
    expect(axis.some((t) => /^\+\d+\.\d{2}%$/.test(t))).toBe(true);
    expect(axis.some((t) => /^-\d+\.\d{2}%$/.test(t))).toBe(true);
    expect(container.textContent).not.toMatch(/\dbp\b|\bbp\b|basis point/i);
  });
  it("shows percent moves only, never a price", () => {
    render({ live: liveOf([lc(0, 3, true), lc(3, 1, false)]) });
    expect(container.textContent).not.toMatch(/\$|USD|price of/i);
  });
});
