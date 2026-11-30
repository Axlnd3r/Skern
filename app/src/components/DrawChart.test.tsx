// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrawChart, type DrawChartProps } from "./DrawChart";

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
    const before = container.querySelector('[data-field="c1-close"]')?.textContent;
    expect(before).not.toBe("0");
    render({ simulated: false });
    expect(container.querySelector('[data-field="c1-close"]')?.textContent).toBe(before);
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

  it("marks the three handle kinds with different shapes: circle, up triangle, down triangle", () => {
    render();
    const marks = [...container.querySelectorAll(".mark")].slice(0, 3);
    expect(marks.map((m) => m.tagName.toLowerCase())).toEqual(["polygon", "circle", "polygon"]); // drawn in the order high, close, low
    const apex = (m: Element) => {
      const pts = (m.getAttribute("points") ?? "").split(" ").map((p) => p.split(",").map(Number) as [number, number]);
      const cy = Number(container.querySelector('[data-handle="1"]')?.getAttribute("cy"));
      return (pts[0] as [number, number])[1] < cy; // first point is the tip
    };
    expect(apex(marks[0] as Element)).toBe(true); // high points up
    expect(apex(marks[2] as Element)).toBe(false); // low points down
    // the visible marks take no pointer events: the invisible handle circles stay the drag targets
    for (const m of container.querySelectorAll(".mark")) expect(m.getAttribute("data-handle")).toBeNull();
    expect(container.querySelectorAll(".mark").length).toBeGreaterThan(0);
  });

  it("the stylesheet gives the visible marks and the hand-written notes pointer-events: none", () => {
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
    // the classes the rules name are really on the rendered elements (and the notes sit in the chart svg)
    expect(container.querySelector("svg.chart .mark")).not.toBeNull();
    expect(container.querySelector("svg.chart .chart-note")).not.toBeNull();
    expect(declsOf(".chart .mark").get("pointer-events")).toBe("none");
    expect(declsOf(".chart .chart-note").get("pointer-events")).toBe("none");
    // the draggable handle is the only element that takes them
    expect(declsOf(".chart .handle").get("pointer-events")).not.toBe("none");
  });

  it("labels candle 1's handles with hidden hand-written notes, tracking the handle", () => {
    render();
    const labels = container.querySelector(".annotations") as SVGElement;
    expect(labels.getAttribute("aria-hidden")).toBe("true");
    expect([...labels.querySelectorAll("text")].map((t) => t.textContent)).toEqual(["high", "close", "low"]);
    const before = labels.querySelector('[data-label="close"] text')?.getAttribute("y");
    act(() => {
      (container.querySelector('[data-handle="0"]') as SVGElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true }),
      );
    });
    expect(labels.querySelector('[data-label="close"] text')?.getAttribute("y")).not.toBe(before);
  });

  it("fills the candle bodies from a hatch pattern defined in the same svg, opposite angles for up and down", () => {
    render();
    const patterns = [...container.querySelectorAll("defs pattern")];
    expect(patterns).toHaveLength(2);
    expect(patterns.map((p) => p.getAttribute("patternTransform"))).toEqual(["rotate(45)", "rotate(-45)"]);
    const ids = patterns.map((p) => p.getAttribute("id"));
    const fill = container.querySelector(".body")?.getAttribute("fill");
    expect(fill).toBe(`url(#${ids[0]})`); // the flat default candle counts as up
    // an up and a down candle never share a fill
    act(() => {
      (container.querySelector('[data-handle="0"]') as SVGElement).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }));
    });
    expect(container.querySelector(".body")?.getAttribute("fill")).toBe(`url(#${ids[1]})`);
  });

  it("the axis text says P0 only; the long wording is in the note below", () => {
    render();
    const axis = [...container.querySelectorAll("text.axis")].map((t) => t.textContent);
    expect(axis).toContain("P0 (0 bp)");
    expect(axis.join(" ")).not.toMatch(/flat baseline/);
    expect(container.querySelector(".hint")?.textContent).toMatch(/flat baseline/);
  });
});

describe("DrawChart price history", () => {
  const hist = (n: number, scale = 3) => Array.from({ length: n }, (_, i) => ({ close: (i % 5) * scale - 4, high: (i % 5) * scale + 3, low: (i % 5) * scale - 9 }));
  const ready = (history: { close: number; high: number; low: number }[]) => ({ status: "ready", history }) as const;
  const histBodies = () => [...container.querySelectorAll(".hist-body")];
  const num = (e: Element | null, a: string) => Number(e?.getAttribute(a));

  it("without history it looks as before and says the history is unavailable", () => {
    for (const history of [undefined, { status: "unavailable" } as const]) {
      render({ history });
      expect(histBodies()).toHaveLength(0);
      expect(container.querySelector("[data-testid=now-divider]")).toBeNull();
      expect(container.querySelector('[data-handle="0"]')?.getAttribute("cx")).toBe("200"); // SLOT_X[0] + DX.close
      expect(container.querySelector("[data-testid=history-note]")?.textContent).toMatch(/price history unavailable/i);
      expect([...container.querySelectorAll("text.axis")].map((t) => t.textContent)).toContain("P0 (0 bp)");
    }
  });

  it("says it is loading while the context is requested", () => {
    render({ history: { status: "loading" } });
    expect(container.querySelector("[data-testid=history-note]")?.textContent).toMatch(/loading price history/i);
    expect(histBodies()).toHaveLength(0);
  });

  it("with history: hatched real candles on the left, a now / P0 divider and the 3 slots to its right", () => {
    render({ history: ready(hist(23)) });
    expect(histBodies()).toHaveLength(12); // the newest 12 of 23
    expect(container.querySelector("[data-testid=history-note]")).toBeNull();
    const divider = container.querySelector("[data-testid=now-divider]") as Element;
    const dx = num(divider.querySelector("line"), "x1");
    expect(divider.textContent).toMatch(/now/i);
    for (const b of histBodies()) {
      expect(num(b, "x") + num(b, "width")).toBeLessThan(dx);
      expect(b.getAttribute("fill")).toMatch(/^url\(#hatch-(up|down)-/); // same hatch family as the drawn candles
    }
    for (const h of container.querySelectorAll("[data-handle]")) expect(num(h, "cx") - 8).toBeGreaterThan(dx); // every handle right of the divider
    // the P0 baseline crosses both areas
    const base = container.querySelector("line.baseline") as Element;
    expect(num(base, "x1")).toBeLessThan(num(histBodies()[0] ?? null, "x"));
    expect(num(base, "x2")).toBeGreaterThan(num(container.querySelector('[data-handle="7"]'), "cx"));
    expect(container.textContent).toMatch(/real data/i);
    expect(container.textContent).not.toMatch(/\$|USD/);
  });

  it("shows fewer candles on a narrow screen", () => {
    render({ history: ready(hist(23)), narrow: true });
    expect(histBodies()).toHaveLength(6);
  });

  it("expands the y range to the history but the handles keep their drawing bounds", () => {
    render({ T: 9, history: ready([{ close: 120, high: 150, low: -40 }, { close: 0, high: 5, low: -300 }]) });
    const axis = [...container.querySelectorAll("text.axis")].map((t) => t.textContent ?? "");
    const top = axis.find((t) => /^\+\d+ bp$/.test(t)) as string;
    expect(Number(top.slice(1, -3))).toBeGreaterThanOrEqual(300);
    // everything drawn stays inside the svg
    for (const b of histBodies()) expect(num(b, "y")).toBeGreaterThanOrEqual(0);
    for (const l of container.querySelectorAll("line.hist-wick")) {
      for (const a of ["y1", "y2"]) expect(num(l, a)).toBeGreaterThanOrEqual(0), expect(num(l, a)).toBeLessThanOrEqual(320);
    }
    // the sliders still stop at +-45 (5 * T)
    const slider = container.querySelector('[data-handle="0"]') as Element;
    expect(slider.getAttribute("aria-valuemax")).toBe("45");
    expect(slider.getAttribute("aria-valuemin")).toBe("-45");
    for (let i = 0; i < 20; i++) act(() => void slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", shiftKey: true, bubbles: true })));
    expect(container.querySelector('[data-field="c1-close"]')?.textContent).toBe("45");
    expect(slider.getAttribute("aria-valuenow")).toBe("45");
  });

  describe("pointer drags map through the displayed range and clamp to the drawing bound", () => {
    const drag = (clientY: number) => {
      const svg = container.querySelector("svg.chart") as SVGSVGElement;
      svg.getBoundingClientRect = () => ({ top: 0, left: 0, right: 520, bottom: 320, width: 520, height: 320, x: 0, y: 0, toJSON: () => ({}) });
      const handle = container.querySelector('[data-handle="0"]') as SVGElement;
      (handle as unknown as { setPointerCapture: () => void }).setPointerCapture = () => undefined;
      const fire = (type: string) => act(() => void handle.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY })));
      fire("pointerdown");
      fire("pointermove");
      fire("pointerup");
      return container.querySelector('[data-field="c1-close"]')?.textContent;
    };
    // T = 9: drawing bound 45; this history needs 300 bp, so the displayed range is 331 (300 + 10% + 1).
    const tall = ready([{ close: 120, high: 150, low: -40 }, { close: 0, high: 5, low: -300 }]);

    it("a pointer at the y of +45 bp on the 331 bp axis gives 45 (a mapping through the 45 bp axis would give about 6)", () => {
      render({ T: 9, history: tall });
      expect(drag(140.4)).toBe("45");
    });
    it("a pointer far above the chart is clamped to the drawing bound 45, not to the displayed range 331", () => {
      render({ T: 9, history: tall });
      expect(drag(0)).toBe("45");
    });
    it("a pointer below the chart is clamped to -45", () => {
      render({ T: 9, history: tall });
      expect(drag(320)).toBe("-45");
    });
    it("without history the mapping is the old one: the y of +20 bp on the 45 bp axis gives 20", () => {
      render({ T: 9 });
      expect(drag(16 + (25 / 90) * 288)).toBe("20");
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
