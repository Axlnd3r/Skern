// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLOT_BOTTOM, PLOT_H, PLOT_TOP, VIEW_H, VIEW_W } from "@/lib/historyChart";
import { DrawChart, MIN_CHART_PX, MIN_TARGET_PX, type DrawChartProps } from "./DrawChart";

/** Right edge of the price labels (the svg width less the gutter padding). */
const PRICE_LABEL_X = VIEW_W - 6;

/** A handle's hit rectangle: its box and its center. */
type Box = { x: number; y: number; w: number; h: number; cx: number; cy: number };
const boxOf = (el: Element): Box => {
  const [x, y, w, h] = ["x", "y", "width", "height"].map((a) => Number(el.getAttribute(a)));
  return { x: x as number, y: y as number, w: w as number, h: h as number, cx: (x as number) + (w as number) / 2, cy: (y as number) + (h as number) / 2 };
};
const handleBox = (i: number) => boxOf(container.querySelector(`[data-handle="${i}"]`) as Element);
const allBoxes = () => [...container.querySelectorAll("[data-handle]")].map(boxOf);
/** Which handles' hit rectangles contain the point (svg units). */
const owners = (x: number, y: number) =>
  [...container.querySelectorAll("[data-handle]")].flatMap((el) => {
    const b = boxOf(el);
    return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ? [Number(el.getAttribute("data-handle"))] : [];
  });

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

const base: DrawChartProps = { T: 100, phase: "commit", closing: false, simulated: false, connected: true, onCommit: () => undefined };
function render(over: Partial<DrawChartProps> = {}) {
  act(() => root.render(<DrawChart {...base} {...over} />));
}
/** A new mount: the drawing state (handles, frozen range) starts from the flat path again. */
function renderFresh(over: Partial<DrawChartProps> = {}) {
  act(() => root.unmount());
  root = createRoot(container);
  render(over);
}
const commitButton = () => [...container.querySelectorAll("button")].find((b) => /Commit path|Working/.test(b.textContent ?? "")) as HTMLButtonElement;

describe("DrawChart commit button", () => {
  it("commits the drawn path when nothing blocks it", () => {
    const onCommit = vi.fn();
    render({ onCommit });
    expect(commitButton().disabled).toBe(false);
    act(() => commitButton().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]?.[0]).toHaveLength(3);
  });

  it("an outside reason (not registered, not enough points) disables it and is shown", () => {
    const onCommit = vi.fn();
    render({ onCommit, blocked: "Join as human first: this wallet is not registered." });
    expect(commitButton().disabled).toBe(true);
    expect(container.querySelector("[data-testid=commit-blocked]")?.textContent).toMatch(/join as human/i);
    act(() => commitButton().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("is disabled and says Working while a transaction is in progress", () => {
    render({ busy: true });
    expect(commitButton().disabled).toBe(true);
    expect(commitButton().textContent).toBe("Working...");
  });

  it("practice (simulated) rounds can never be committed", () => {
    const onCommit = vi.fn();
    render({ simulated: true, onCommit });
    expect(commitButton().disabled).toBe(true);
  });

  it("a drawing in progress survives the round changing from practice to live", () => {
    render({ simulated: true });
    const handle = container.querySelector('[data-handle="0"]') as SVGElement;
    act(() => {
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true }));
    });
    const before = container.querySelector('[data-field="c1-close"]')?.getAttribute("data-bp");
    expect(before).not.toBe("0");
    render({ simulated: false });
    expect(container.querySelector('[data-field="c1-close"]')?.getAttribute("data-bp")).toBe(before);
  });
});

describe("DrawChart drawing", () => {
  it("keeps one focusable slider per handle, 9 in all, with their names", () => {
    render();
    const sliders = [...container.querySelectorAll('[role="slider"]')];
    expect(sliders).toHaveLength(9);
    expect(sliders.map((e) => e.getAttribute("aria-label")).slice(0, 3)).toEqual(["Candle 1 high", "Candle 1 close", "Candle 1 low"]);
    for (const e of sliders) expect(e.getAttribute("tabindex")).toBe("0");
  });

  it("every handle's hit area is at least 24 px wide and tall at the rendered width, from a 360 px phone up", () => {
    for (const px of [MIN_CHART_PX, 360, 420, 600, 760, 1000]) {
      renderFresh({ widthPx: px });
      const inner = px - 4; // the svg border
      for (const b of allBoxes()) {
        expect((b.w / VIEW_W) * inner, `width at ${px} px`).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.05);
        expect((b.h / VIEW_W) * inner, `height at ${px} px`).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.05);
      }
    }
  });

  it("sibling hit areas never overlap, and each visible mark (and the points around it) selects its own handle", () => {
    const history = { status: "ready", history: Array.from({ length: 12 }, (_, i) => ({ close: i, high: i + 2, low: i - 2 })) } as const;
    for (const px of [MIN_CHART_PX, 420, 760]) {
      for (const withHistory of [false, true]) {
        renderFresh({ widthPx: px, ...(withHistory ? { history } : {}) });
        // pairwise disjoint (touching edges allowed): no point is inside two of them
        const boxes = allBoxes();
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const [p, q] = [boxes[i] as Box, boxes[j] as Box];
            const overlapX = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
            const overlapY = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
            expect(overlapX > 0.001 && overlapY > 0.001, `handles ${i} and ${j} overlap at ${px} px`).toBe(false);
          }
        }
        // every mark: its center, its outline points and 1 unit around its widest point select only its own handle
        const groups = [...container.querySelectorAll("svg.chart g")].filter((g) => g.querySelector(":scope > .mark") && g.querySelector(":scope > [data-handle]"));
        expect(groups).toHaveLength(9);
        for (const g of groups) {
          const own = Number(g.querySelector("[data-handle]")?.getAttribute("data-handle"));
          const mark = g.querySelector(".mark") as Element;
          const pts: [number, number][] =
            mark.tagName.toLowerCase() === "circle"
              ? [-6.5, 0, 6.5].flatMap((dx) => [-6.5, 0, 6.5].map((dy) => [Number(mark.getAttribute("cx")) + dx, Number(mark.getAttribute("cy")) + dy] as [number, number]))
              : (mark.getAttribute("points") ?? "").split(" ").map((p) => p.split(",").map(Number) as [number, number]);
          // a point just outside the mark on each side (1 unit) must still belong to this handle, not a sibling
          const b = handleBox(own);
          pts.push([b.cx + 1, b.cy], [b.cx - 1, b.cy], [b.cx, b.cy + 1], [b.cx, b.cy - 1]);
          for (const [x, y] of pts) expect(owners(x, y), `point ${x},${y} on the mark of handle ${own} at ${px} px`).toEqual([own]);
        }
      }
    }
  });

  it("the handle that is tapped is the one that moves: at the flat start a tap 1 unit right of the close dot is still the close handle", () => {
    renderFresh({ widthPx: MIN_CHART_PX });
    const close = handleBox(0);
    const rect = { top: 0, left: 0, right: 520, bottom: VIEW_H, width: VIEW_W, height: VIEW_H, x: 0, y: 0, toJSON: () => ({}) };
    (container.querySelector("svg.chart") as SVGSVGElement).getBoundingClientRect = () => rect;
    expect(owners(close.cx + 1, close.cy)).toEqual([0]);
    expect(owners(close.cx + close.w / 2 + 1, close.cy)).toEqual([2]); // the first point of the low column is the low handle (index 2)
    expect(owners(close.cx - close.w / 2 - 1, close.cy)).toEqual([1]); // ... and of the high column the high handle (index 1)
  });

  it("marks the three handle kinds with different shapes: circle, up triangle, down triangle", () => {
    render();
    const marks = [...container.querySelectorAll(".mark")].slice(0, 3);
    expect(marks.map((m) => m.tagName.toLowerCase())).toEqual(["polygon", "circle", "polygon"]); // drawn in the order high, close, low
    const apex = (m: Element) => {
      const pts = (m.getAttribute("points") ?? "").split(" ").map((p) => p.split(",").map(Number) as [number, number]);
      const cy = handleBox(1).cy;
      return (pts[0] as [number, number])[1] < cy; // first point is the tip
    };
    expect(apex(marks[0] as Element)).toBe(true); // high points up
    expect(apex(marks[2] as Element)).toBe(false); // low points down
    // the visible marks take no pointer events: the invisible handle circles stay the drag targets
    for (const m of container.querySelectorAll(".mark")) expect(m.getAttribute("data-handle")).toBeNull();
    expect(container.querySelectorAll(".mark").length).toBeGreaterThan(0);
  });

  it("the stylesheet gives the visible marks, the crosshair and the leader lines pointer-events: none, and the handle does not", () => {
    // jsdom does not load globals.css, so read the rule itself: a mark that took events would steal drags from its handle.
    const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const declsOf = (selector: string) => {
      const out = new Map<string, string>();
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!(m[1] as string).split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector)) continue;
        for (const d of (m[2] as string).split(";")) {
          const i = d.indexOf(":");
          if (i > 0) out.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
        }
      }
      return out;
    };
    render();
    expect(container.querySelector("svg.chart .mark")).not.toBeNull();
    for (const sel of [".chart .mark", ".chart .cross-line", ".chart .cross-label-bg", ".chart .cross-label", ".chart .leader"]) {
      expect(declsOf(sel).get("pointer-events"), sel).toBe("none");
    }
    expect(declsOf(".chart .handle").get("pointer-events")).not.toBe("none");
    // touch-action does not reach SVG children in Chromium, so the draw chart's svg itself must own the finger
    expect(container.querySelector("svg.chart")?.getAttribute("class")).toContain("drawable");
    expect(declsOf(".chart.drawable").get("touch-action")).toBe("none");
    // result charts keep vertical scrolling
    expect(declsOf(".chart").get("touch-action")).toBe("pan-y");
  });

  it("names the three handle kinds in a legend under the chart instead of hand-written notes inside it", () => {
    render();
    expect(container.querySelector(".annotations")).toBeNull();
    expect(container.querySelector("svg .chart-note")).toBeNull();
    const legend = container.querySelector(".handle-legend") as Element;
    expect(legend.textContent).toMatch(/close/);
    expect(legend.textContent).toMatch(/high/);
    expect(legend.textContent).toMatch(/low/);
    expect(legend.textContent).toMatch(/flat baseline/);
  });

  it("draws solid candles: green at or above the open, red below, with the same class on the wick; no hatching", () => {
    render();
    expect(container.querySelectorAll("defs pattern")).toHaveLength(0);
    const body = () => container.querySelector('[data-testid="candle-1"] .body') as Element;
    const wick = () => container.querySelector('[data-testid="candle-1"] .wick') as Element;
    expect(body().getAttribute("class")).toContain("up"); // the flat default candle counts as up
    expect(body().getAttribute("fill")).toBeNull(); // the color comes from the stylesheet class
    expect(wick().getAttribute("class")).toContain("up");
    act(() => {
      (container.querySelector('[data-handle="0"]') as SVGElement).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }));
    });
    expect(body().getAttribute("class")).toContain("down");
    expect(wick().getAttribute("class")).toContain("down");
  });

  it("the price scale is on the right in percent at round ticks, with faint grid lines and the P0 line", () => {
    render();
    const labels = [...container.querySelectorAll("text.axis.price")];
    expect(labels.length).toBeGreaterThanOrEqual(3);
    for (const l of labels) {
      expect(l.getAttribute("x")).toBe(String(PRICE_LABEL_X));
      expect(l.getAttribute("text-anchor")).toBe("end");
      expect(l.textContent).toMatch(/^[+-]?\d+\.\d{2}%$/);
    }
    const values = labels.map((l) => l.textContent);
    expect(values).toContain("0.00%");
    // one faint grid line per non-zero tick, plus the dashed P0 baseline
    expect(container.querySelectorAll("line.grid")).toHaveLength(labels.length - 1);
    expect(container.querySelectorAll("line.baseline")).toHaveLength(1);
    // the labels run top (high value) to bottom (low value)
    const rows = labels.map((l) => ({ v: Number((l.textContent ?? "").replace("%", "")), y: Number(l.getAttribute("y")) })).sort((a, b) => a.v - b.v);
    for (let i = 1; i < rows.length; i++) expect((rows[i] as { y: number }).y).toBeLessThan((rows[i - 1] as { y: number }).y);
  });

  it("the P0 line is the bold 0.00% tick, named in the legend; the long wording is behind How this works", () => {
    render();
    const axis = [...container.querySelectorAll("text.axis")].map((t) => t.textContent);
    expect(container.querySelector("text.axis.p0")?.textContent).toBe("0.00%");
    expect(container.querySelector(".handle-legend")?.textContent).toMatch(/\(P0\)/);
    expect(axis.join(" ")).not.toMatch(/flat baseline/);
    const how = container.querySelector("details.how") as Element;
    expect(how.querySelector("summary")?.textContent).toBe("How this works");
    expect(how.querySelector(".hint")?.textContent).toMatch(/flat baseline/);
  });
});

describe("DrawChart crosshair", () => {
  const rect = () => ({ top: 0, left: 0, right: VIEW_W, bottom: VIEW_H, width: VIEW_W, height: VIEW_H, x: 0, y: 0, toJSON: () => ({}) });
  const svg = () => {
    const el = container.querySelector("svg.chart") as SVGSVGElement;
    el.getBoundingClientRect = rect;
    return el;
  };
  const move = (target: Element, clientX: number, clientY: number) =>
    act(() => void target.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX, clientY })));

  it("follows the pointer over the plot with its value on the right scale, and goes away when the pointer leaves", () => {
    render({ T: 100 }); // flat chart: range -100..100 over y 14..330
    const el = svg();
    expect(container.querySelector("[data-testid=crosshair]")).toBeNull();
    move(el, 100, 14 + 316 / 4); // a quarter down from the top: +50 bp
    expect(container.querySelector("[data-testid=crosshair-value]")?.textContent).toBe("+0.50%");
    move(el, 100, 14 + (316 * 3) / 4);
    expect(container.querySelector("[data-testid=crosshair-value]")?.textContent).toBe("-0.50%");
    // outside the plot (the time axis row): no crosshair
    move(el, 100, 360);
    expect(container.querySelector("[data-testid=crosshair]")).toBeNull();
    move(el, 100, 100);
    expect(container.querySelector("[data-testid=crosshair]")).not.toBeNull();
    // React derives onPointerLeave from pointerout with no related target
    act(() => void el.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: null })));
    expect(container.querySelector("[data-testid=crosshair]")).toBeNull();
  });
});

describe("DrawChart price history", () => {
  const hist = (n: number, scale = 3) => Array.from({ length: n }, (_, i) => ({ close: (i % 5) * scale - 4, high: (i % 5) * scale + 3, low: (i % 5) * scale - 9 }));
  const ready = (history: { close: number; high: number; low: number }[]) => ({ status: "ready", history }) as const;
  const histBodies = () => [...container.querySelectorAll(".hist-body")];
  const num = (e: Element | null, a: string) => Number(e?.getAttribute(a));

  it("without history it has the plain layout and says the history is unavailable", () => {
    for (const history of [undefined, { status: "unavailable" } as const]) {
      render({ history });
      expect(histBodies()).toHaveLength(0);
      expect(container.querySelector("[data-testid=now-divider]")).toBeNull();
      // without history the 3 slots are spread over the plot: the first is left of the middle of the plot, the third right of it
      expect(handleBox(0).cx).toBeLessThan(VIEW_W / 2);
      expect(handleBox(6).cx).toBeGreaterThan(VIEW_W / 2 - 40);
      expect(container.querySelector("[data-testid=history-note]")?.textContent).toMatch(/price history unavailable/i);
      expect(container.querySelector("text.axis.p0")?.textContent).toBe("0.00%");
    }
  });

  it("says it is loading while the context is requested", () => {
    render({ history: { status: "loading" } });
    expect(container.querySelector("[data-testid=history-note]")?.textContent).toMatch(/loading price history/i);
    expect(histBodies()).toHaveLength(0);
  });

  it("with history: solid real candles on the left, a now / P0 divider and the 3 slots to its right", () => {
    render({ history: ready(hist(23)) });
    expect(histBodies()).toHaveLength(12); // the newest 12 of 23
    expect(container.querySelector("[data-testid=history-note]")).toBeNull();
    const divider = container.querySelector("[data-testid=now-divider]") as Element;
    const dx = num(divider.querySelector("line"), "x1");
    expect(divider.textContent).toMatch(/now/i);
    for (const b of histBodies()) {
      expect(num(b, "x") + num(b, "width")).toBeLessThan(dx);
      expect(b.getAttribute("class")).toMatch(/\b(up|down)\b/); // the same solid green/red as the drawn candles
      expect(b.getAttribute("fill")).toBeNull();
    }
    for (const b of allBoxes()) expect(b.x).toBeGreaterThan(dx); // every hit area right of the divider
    // the P0 baseline crosses both areas
    const base = container.querySelector("line.baseline") as Element;
    expect(num(base, "x1")).toBeLessThan(num(histBodies()[0] ?? null, "x"));
    expect(num(base, "x2")).toBeGreaterThan(handleBox(7).cx + handleBox(7).w / 2);
    expect(container.textContent).toMatch(/real data/i);
    expect(container.textContent).not.toMatch(/\$|USD/);
  });

  it("shows fewer candles on a narrow screen", () => {
    render({ history: ready(hist(23)), narrow: true });
    expect(histBodies()).toHaveLength(6);
  });

  it("fits the visible range to the history, but the handles keep their drawing bounds", () => {
    render({ T: 9, history: ready([{ close: 120, high: 150, low: -40 }, { close: 0, high: 5, low: -300 }]) });
    const axis = [...container.querySelectorAll("text.axis.price")].map((t) => t.textContent ?? "");
    expect(axis).toContain("-3.00%"); // 300 bp = 3.00%; shown as percent, never bp
    expect(axis.some((t) => /\dbp\b|\bbp\b/.test(t))).toBe(false);
    // everything drawn stays inside the plot
    for (const b of histBodies()) expect(num(b, "y")).toBeGreaterThanOrEqual(PLOT_TOP);
    for (const l of container.querySelectorAll("line.hist-wick")) {
      for (const a of ["y1", "y2"]) expect(num(l, a)).toBeGreaterThanOrEqual(PLOT_TOP), expect(num(l, a)).toBeLessThanOrEqual(PLOT_BOTTOM);
    }
    // the dotted limit lines at +-45 bp are inside the shown range
    expect([...container.querySelectorAll("line.limit")].map((l) => l.getAttribute("data-limit"))).toEqual(["45", "-45"]);
    // the sliders still stop at +-45 (5 * T)
    const slider = container.querySelector('[data-handle="0"]') as Element;
    expect(slider.getAttribute("aria-valuemax")).toBe("45");
    expect(slider.getAttribute("aria-valuemin")).toBe("-45");
    for (let i = 0; i < 20; i++) act(() => void slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true })));
    expect(container.querySelector('[data-field="c1-close"]')?.getAttribute("data-bp")).toBe("45");
    expect(slider.getAttribute("aria-valuenow")).toBe("45");
  });

  it("a calm history leaves the shown range at the minimum around P0 (not the 5 * T drawing bound), so the candles fill the chart", () => {
    render({ T: 100, history: ready(hist(12, 1)) });
    const axis = [...container.querySelectorAll("text.axis.price")].map((t) => t.textContent ?? "");
    expect(axis).not.toContain("+5.00%"); // the old fixed bound
    expect(Math.max(...axis.map((t) => Number(t.replace("%", ""))))).toBeLessThanOrEqual(1.5);
    expect(container.querySelectorAll("line.limit")).toHaveLength(0); // +-5% is off the shown scale
    expect(container.querySelector("details.how")?.textContent).toMatch(/Handles stop at ±5\.00%/);
  });

  describe("pointer drags: the finger maps to the committed value through the shown range", () => {
    const ROW_TOP = PLOT_TOP;
    const rect = { top: 0, left: 0, right: VIEW_W, bottom: VIEW_H, width: VIEW_W, height: VIEW_H, x: 0, y: 0, toJSON: () => ({}) };
    const handle = (index = 0) => {
      const svg = container.querySelector("svg.chart") as SVGSVGElement;
      svg.getBoundingClientRect = () => rect;
      const h = container.querySelector(`[data-handle="${index}"]`) as SVGElement;
      (h as unknown as { setPointerCapture: () => void }).setPointerCapture = () => undefined;
      return h;
    };
    const fire = (h: Element, type: string, clientY: number) => act(() => void h.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY })));
    const committed = () => container.querySelector('[data-field="c1-close"]')?.getAttribute("data-bp");
    /** The y (svg units) of `bp` on a range lo..hi over the plot, the inverse of what the chart does. */
    const yOf = (bp: number, lo: number, hi: number) => ROW_TOP + ((hi - bp) / (hi - lo)) * PLOT_H;
    /** Grab the close handle of candle 1 at its center (as a finger on the dot), move to `clientY` and let go. */
    const dragTo = (clientY: number) => {
      const h = handle();
      fire(h, "pointerdown", handleBox(0).cy);
      fire(h, "pointermove", clientY);
      fire(h, "pointerup", clientY);
      return committed();
    };

    // T = 9: drawing bound 45. This history needs -300..150, so the shown range is the non-default -345..195.
    const tall = ready([{ close: 120, high: 150, low: -40 }, { close: 0, high: 5, low: -300 }]);
    const RANGE = { lo: -345, hi: 195 };

    it("non-default range: a finger at the y of any value inside the bounds commits exactly that value", () => {
      for (const v of [45, 30, 1, 0, -17, -45]) {
        renderFresh({ T: 9, history: tall });
        expect(dragTo(yOf(v, RANGE.lo, RANGE.hi)), `value ${v}`).toBe(String(v));
      }
    });
    it("the displayed handle is where the committed value says: the handle's center y is the y of its value on the shown range", () => {
      renderFresh({ T: 9, history: tall });
      dragTo(yOf(30, RANGE.lo, RANGE.hi));
      // after the release the range refits to the new data; the table value and the slider agree
      expect(container.querySelector('[data-handle="0"]')?.getAttribute("aria-valuenow")).toBe("30");
      expect(container.querySelector('[data-field="c1-close"]')?.getAttribute("data-bp")).toBe("30");
    });
    it("a mapping through the old +-45 bp axis would give a different value (the test would catch it)", () => {
      renderFresh({ T: 9, history: tall });
      expect(Number(dragTo(yOf(20, -45, 45)))).not.toBe(20);
    });
    it("a finger above or below the chart is clamped to the drawing bound +-45, not to the shown range", () => {
      renderFresh({ T: 9, history: tall });
      expect(dragTo(0)).toBe("45");
      renderFresh({ T: 9, history: tall });
      expect(dragTo(370)).toBe("-45");
    });
    it("default range (no history, the minimum +-T around P0): the finger maps to the value too", () => {
      for (const v of [9, 5, 0, -3, -9]) {
        renderFresh({ T: 9 }); // fitted range is -9..9 (the minimum +-T), the bound is +-45
        expect(dragTo(yOf(v, -9, 9)), `value ${v}`).toBe(String(v));
      }
    });
    it("past the edge of the plot the value keeps following the finger up to the bound", () => {
      renderFresh({ T: 9 }); // range -9..9: the finger can leave the plot at the top and still move the handle
      expect(dragTo(yOf(30, -9, 9))).toBe("30");
      renderFresh({ T: 9 });
      expect(dragTo(yOf(-44, -9, 9))).toBe("-44");
    });
    it("no jump on grab: the finger keeps its offset from the handle, so the value only changes by what the finger moved", () => {
      renderFresh({ T: 9 }); // range -9..9: 18 bp over 316 units
      const h = handle();
      const center = handleBox(0).cy;
      fire(h, "pointerdown", center + 12); // grabbed 12 units below the handle's center, inside the hit area
      fire(h, "pointermove", center + 12); // not moved yet
      expect(committed()).toBe("0");
      fire(h, "pointermove", center + 12 - 79); // up by a quarter of the plot: +4.5 bp
      expect(Math.abs(Number(committed()) - 4.5)).toBeLessThanOrEqual(0.5);
      fire(h, "pointerup", 0);
    });
    it("the range stays put while a handle is held: a second move maps through the same scale; it refits on release", () => {
      renderFresh({ T: 9 });
      const h = handle();
      fire(h, "pointerdown", handleBox(0).cy);
      fire(h, "pointermove", yOf(40, -9, 9)); // far beyond the shown range
      expect(committed()).toBe("40");
      // with a refitted range (-9..44) this y would not be +5; with the frozen one it is
      fire(h, "pointermove", yOf(5, -9, 9));
      expect(committed()).toBe("5");
      expect([...container.querySelectorAll("text.axis.price")].map((t) => t.textContent)).not.toContain("+0.40%");
      fire(h, "pointerup", 0);
      fire(h, "pointermove", 0); // no longer dragging: nothing moves
      expect(committed()).toBe("5");
    });
    it("losing the pointer capture ends the drag like a pointer up (the range refits, later moves do nothing)", () => {
      renderFresh({ T: 9 });
      const h = handle();
      fire(h, "pointerdown", handleBox(0).cy);
      fire(h, "pointermove", yOf(7, -9, 9));
      expect(committed()).toBe("7");
      expect(h.getAttribute("class")).toContain("active");
      fire(h, "lostpointercapture", 0);
      expect(h.getAttribute("class")).not.toContain("active");
      fire(h, "pointermove", yOf(-5, -9, 9));
      expect(committed()).toBe("7");
      expect(container.querySelector("[data-testid=crosshair]")).toBeNull();
    });
    it("a pointer cancel (the browser took the gesture) ends the drag too", () => {
      renderFresh({ T: 9 });
      const h = handle();
      fire(h, "pointerdown", handleBox(0).cy);
      fire(h, "pointermove", yOf(7, -9, 9));
      fire(h, "pointercancel", 0);
      expect(h.getAttribute("class")).not.toContain("active");
    });
    it("while dragging, the crosshair shows the handle's value", () => {
      renderFresh({ T: 9 });
      const h = handle();
      fire(h, "pointerdown", handleBox(0).cy);
      fire(h, "pointermove", yOf(7, -9, 9));
      expect(container.querySelector("[data-testid=crosshair-value]")?.textContent).toBe("+0.07%");
      fire(h, "pointerup", 0);
    });
  });

  it("the stale 'history is not shown yet' hint is gone", () => {
    render({ history: ready(hist(5)) });
    expect(container.textContent).not.toMatch(/not shown yet/i);
    render({});
    expect(container.textContent).not.toMatch(/not shown yet/i);
  });

  it("keeps one slider per handle with history, 9 in all", () => {
    render({ history: ready(hist(14)) });
    expect(container.querySelectorAll('[role="slider"]')).toHaveLength(9);
  });
});

describe("DrawChart layout", () => {
  it("the chart is in the main column; the clock, buttons, values and the slots passed in are in the side column", () => {
    render({ countdownSec: 90, asideTop: <p data-testid="top">round facts</p>, asideBottom: <p data-testid="bottom">entry</p> });
    const main = container.querySelector(".split-main") as Element;
    const side = container.querySelector(".split-side") as Element;
    expect(main.querySelector("svg.chart")).not.toBeNull();
    expect(side.querySelector("svg.chart")).toBeNull();
    expect(side.querySelector("[data-testid=phase-clock]")).not.toBeNull();
    expect(side.querySelector("table.values")).not.toBeNull();
    expect(side.querySelectorAll("button.primary")).toHaveLength(1); // one filled button
    expect(side.firstElementChild?.getAttribute("data-testid")).toBe("top");
    expect(side.lastElementChild?.getAttribute("data-testid")).toBe("bottom");
  });
});

describe("DrawChart commit countdown", () => {
  const clock = () => container.querySelector("[data-testid=phase-clock]");
  it("shows 'Commit closes in' with the shared mm:ss format next to the Commit button", () => {
    render({ countdownSec: 125 });
    expect(clock()?.textContent).toMatch(/Commit closes in\s+2:05/);
    expect(clock()?.getAttribute("data-warn")).toBe("false");
    const row = commitButton().closest(".row") as Element;
    expect(clock()?.nextElementSibling).toBe(row); // directly before the button row
  });
  it("turns to the warning style under 20 seconds only", () => {
    render({ countdownSec: 20 });
    expect(clock()?.getAttribute("data-warn")).toBe("false");
    render({ countdownSec: 19 });
    expect(clock()?.getAttribute("data-warn")).toBe("true");
    expect(clock()?.className).toContain("warn");
    render({ countdownSec: 0 });
    expect(clock()?.textContent).toMatch(/0:00/);
  });
  it("says 'Reveal closes in' during the reveal phase and shows no clock in other phases, practice or without a reading", () => {
    render({ phase: "reveal", countdownSec: 61 });
    expect(clock()?.textContent).toMatch(/Reveal closes in\s+1:01/);
    render({ phase: "market", countdownSec: 61 });
    expect(clock()).toBeNull();
    render({ simulated: true, countdownSec: 61 });
    expect(clock()).toBeNull();
    render({});
    expect(clock()).toBeNull();
  });
  it("has no animation of its own (reduced-motion safe)", () => {
    const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8");
    const rules = [...css.matchAll(/([^{}]*phase-clock[^{}]*)\{([^{}]*)\}/g)].map((m) => m[2]).join(" ");
    expect(rules.length).toBeGreaterThan(0);
    expect(rules).not.toMatch(/animation|transition/);
  });
});

describe("DrawChart caption and time axis", () => {
  const END = Date.UTC(2026, 10, 30, 14, 5, 0) / 1000;
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ close: (i % 5) * 3 - 4, high: (i % 5) * 3 + 3, low: (i % 5) * 3 - 9 }));
  const hist = (extra: Record<string, unknown> = {}, n = 23) => ({ status: "ready", history: rows(n), ...extra }) as DrawChartProps["history"];
  const text = (id: string) => container.querySelector(`[data-testid=${id}]`)?.textContent;
  const ticks = (kind: string) => [...container.querySelectorAll(`[data-tick=${kind}]`)].map((t) => t.textContent);

  it("states ticker, candle length and the UTC range, and the one-line instruction", () => {
    render({ ticker: "AAPL", history: hist({ candleSec: 300, historyEndTs: END, mode: "live" }) });
    expect(text("caption-title")).toBe("AAPL · 5-minute candles · last 12 candles up to now (13:05–14:05 UTC)");
    expect(text("caption-instruction")).toBe("Draw where you think the next three 5-minute candles will go.");
    expect(container.querySelector("[data-testid=caption-replay]")).toBeNull();
  });
  it("a replay says so, with the exact note and a visible label", () => {
    render({ ticker: "AAPL", history: hist({ candleSec: 300, historyEndTs: END, mode: "replay" }) });
    expect(text("caption-replay")).toContain("Replay of a past session, shifted to now — a mechanism demo, not a live prediction.");
    expect(container.querySelector("[data-testid=caption-replay] .tag")?.textContent).toBe("replay");
  });
  it("counts the candles actually shown (6 on a narrow screen)", () => {
    render({ ticker: "AAPL", narrow: true, history: hist({ candleSec: 300, historyEndTs: END }) });
    expect(text("caption-title")).toContain("last 6 candles up to now (13:35–14:05 UTC)");
  });
  it("without the keeper's timing fields: no times, no replay note, no ticks", () => {
    render({ ticker: "AAPL", history: hist() });
    expect(text("caption-title")).toBe("AAPL · last 12 candles up to now");
    expect(container.querySelector("[data-testid=caption-replay]")).toBeNull();
    expect(container.querySelectorAll("[data-tick]")).toHaveLength(0);
    expect(text("caption-instruction")).toBe("Draw where you think the next three candles will go.");
  });
  it("time ticks: close times under the history (stride keeps them apart) and +5m/+10m/+15m under the drawable candles", () => {
    render({ history: hist({ candleSec: 300, historyEndTs: END }) });
    expect(ticks("history")).toEqual(["13:35", "14:05"]); // 12 candles are 10 units apart: every 6th, so the labels do not touch
    expect(ticks("future")).toEqual(["+5m", "+10m", "+15m"]);
    render({ narrow: true, history: hist({ candleSec: 300, historyEndTs: END }) });
    expect(ticks("history")).toEqual(["13:50", "14:05"]); // 6 candles: every 3rd
    // the future ticks sit under the 3 slots, the history ticks left of the divider
    const dx = Number(container.querySelector("[data-testid=now-divider] line")?.getAttribute("x1"));
    for (const t of container.querySelectorAll("[data-tick=history]")) expect(Number(t.getAttribute("x"))).toBeLessThan(dx);
    const slotX = [...container.querySelectorAll("[data-tick=future]")].map((t) => Number(t.getAttribute("x")));
    expect(slotX.every((x) => x > dx)).toBe(true);
  });
  it("an unavailable history (practice board) has the instruction only: no caption title, no ticks", () => {
    render({ history: { status: "unavailable" } });
    expect(container.querySelector("[data-testid=caption-title]")).toBeNull();
    expect(text("caption-instruction")).toMatch(/^Draw where you think the next three candles will go\.$/);
    expect(container.querySelectorAll("[data-tick]")).toHaveLength(0);
  });
  it("a ready context with an empty history and candleSec 300 still gives the future ticks, at the plain slots", () => {
    render({ history: { status: "ready", history: [], candleSec: 300 } });
    expect(container.querySelector("[data-testid=caption-title]")).toBeNull();
    expect(ticks("history")).toEqual([]);
    expect(ticks("future")).toEqual(["+5m", "+10m", "+15m"]);
    expect([...container.querySelectorAll("[data-tick=future]")].map((t) => Number(t.getAttribute("x")))).toEqual([handleBox(0).cx, handleBox(3).cx, handleBox(6).cx]);
  });
  it("the tick row stays inside the svg viewBox", () => {
    render({ history: hist({ candleSec: 300, historyEndTs: END }) });
    const vb = (container.querySelector("svg.chart")?.getAttribute("viewBox") ?? "").split(" ").map(Number);
    for (const t of container.querySelectorAll("[data-tick]")) expect(Number(t.getAttribute("y"))).toBeLessThan(vb[3] as number);
  });
});

describe("DrawChart percent units", () => {
  it("shows the table, the slider text and the axis in percent; the stored values stay int bp", () => {
    render({ T: 9 });
    const slider = container.querySelector('[data-handle="0"]') as Element;
    for (let i = 0; i < 3; i++) act(() => void slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true })));
    const cell = container.querySelector('[data-field="c1-close"]') as Element;
    expect(cell.getAttribute("data-bp")).toBe("30");
    expect(cell.textContent).toBe("+0.30%");
    expect(container.querySelector('[data-field="c1-low"]')?.textContent).toBe("0.00%");
    expect(slider.getAttribute("aria-valuetext")).toBe("+0.30%");
    expect(slider.getAttribute("aria-valuenow")).toBe("30");
    const axis = [...container.querySelectorAll("text.axis.price")].map((t) => t.textContent);
    expect(axis).toContain("+0.30%");
    expect(axis).toContain("0.00%");
  });
  it("no visible text says bp except the one unit note", () => {
    render({ T: 9, history: { status: "ready", history: [{ close: 120, high: 150, low: -40 }, { close: 0, high: 5, low: -300 }] } });
    const visible = (container.textContent ?? "").replace("1% = 100 bp", "");
    expect(visible).not.toMatch(/\dbp\b|\bbp\b|basis point/i);
    expect(container.querySelector(".hint")?.textContent).toContain("1% = 100 bp");
    expect(container.textContent).toMatch(/Handles stop at ±0\.45%/);
  });
});
