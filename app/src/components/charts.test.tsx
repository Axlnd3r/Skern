import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Path } from "../../../shared/score";
import { VIEW_W } from "@/lib/historyChart";

/** Right edge of the price labels (the svg width less the gutter padding). */
const PRICE_LABEL_X = VIEW_W - 6;
import { PathChart, SERIES_COLOR, type ChartSeries } from "./PathChart";
import { ResultChart } from "./ResultChart";

const REAL: Path = [
  { close: 20, high: 30, low: -5 },
  { close: 10, high: 25, low: 0 },
  { close: 60, high: 80, low: 5 },
];
const HUMAN: Path = [
  { close: 12, high: 18, low: 0 },
  { close: 20, high: 24, low: 8 },
  { close: 40, high: 45, low: 30 },
];

const labelsOf = (html: string) => [...html.matchAll(/<text class="axis price[^"]*"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1] as string);

describe("PathChart (reveal and market)", () => {
  const series: ChartSeries[] = [
    { id: "human", label: "Human consensus", color: SERIES_COLOR.human, filled: false, offset: -34, candles: HUMAN },
    { id: "real", label: "Real candles", color: SERIES_COLOR.real, filled: true, offset: 0, candles: REAL },
  ];
  const html = renderToStaticMarkup(<PathChart minHalf={20} series={series} title="t" />);

  it("real candles are solid (green up, red down) with thin wicks of the same direction class, no hatching", () => {
    expect(html).not.toContain("<pattern");
    expect(html).not.toContain("url(#");
    expect(html.match(/<rect class="body up"/g)).toHaveLength(2); // 0 -> 20 up, 10 -> 60 up
    expect(html.match(/<rect class="body down"/g)).toHaveLength(1); // 20 -> 10 down
    expect(html.match(/<line class="wick up"/g)).toHaveLength(2);
    expect(html.match(/<line class="wick down"/g)).toHaveLength(1);
  });
  it("the consensus series stays outlined in its token color (blue Human) and is listed in the legend", () => {
    expect(html.match(/class="series-body"/g)).toHaveLength(3);
    expect(html).toContain("stroke:var(--c-human)");
    expect(html).toContain("Human consensus");
    expect(html).toContain("P0");
  });
  it("the price scale is on the right in percent and fitted to the data (60 bp here), not to a fixed bound", () => {
    expect(html).toContain(`x="${PRICE_LABEL_X}"`);
    const labels = labelsOf(html);
    expect(labels).toContain("0.00%");
    expect(labels).toContain("+0.40%");
    expect(labels.every((l) => /^[+-]?\d+\.\d{2}%$/.test(l))).toBe(true);
    expect(Math.max(...labels.map((l) => Number(l.replace("%", ""))))).toBeLessThan(1);
    expect(html).not.toMatch(/\dbp\b|\bbp\b/);
  });
  it("a calm round still gets the minimum range around P0", () => {
    const flat = renderToStaticMarkup(<PathChart minHalf={50} series={[{ ...series[1], candles: [{ close: 1, high: 1, low: 0 }, { close: 1, high: 1, low: 1 }, { close: 1, high: 1, low: 1 }] } as ChartSeries]} title="t" />);
    expect(labelsOf(flat)).toContain("+0.40%");
    expect(labelsOf(flat)).toContain("-0.40%");
  });
});

describe("ResultChart (live and settled comparison)", () => {
  const history = {
    status: "ready" as const,
    history: Array.from({ length: 14 }, (_, i) => ({ close: i * 2, high: i * 2 + 3, low: i * 2 - 3 })),
    candleSec: 300,
    historyEndTs: Date.UTC(2026, 11, 1, 14, 5, 0) / 1000,
  };
  const real = { source: "live" as const, candles: REAL.map((c, i) => ({ ...c, open: i === 0 ? 0 : (REAL[i - 1] as { close: number }).close, complete: i < 2 })) };
  const draw = (over: Partial<Parameters<typeof ResultChart>[0]> = {}) =>
    renderToStaticMarkup(<ResultChart T={20} history={history} own={{ path: HUMAN, source: "chain" }} human={HUMAN} agent={null} real={real} {...over} />);

  it("history and real candles are solid; a forming real candle is unfilled and dashed; the consensus is outlined in blue", () => {
    const html = draw();
    expect(html).not.toContain("<pattern");
    expect(html.match(/class="body hist-body (up|down)"/g)).toHaveLength(12);
    expect(html).toMatch(/data-series="real" data-candle="3"[^>]*data-forming="true"/);
    expect(html).toContain('class="body up forming"');
    expect(html).toContain("stroke:var(--c-human)");
    expect(html).toContain("time-ticks");
    expect(html).toContain("+5m");
  });
  it("the price scale is on the right; hiding a series never moves it (the scale is fitted to all of them)", () => {
    const all = labelsOf(draw());
    expect(all).toContain("0.00%");
    expect(labelsOf(draw({ hidden: ["real", "own", "human"] }))).toEqual(all);
    expect(draw()).toContain(`x="${PRICE_LABEL_X}"`);
  });
  it("legend: your path, Human consensus and real candles, plus the P0 line", () => {
    const html = draw();
    expect(html).toContain("Your path (revealed)");
    expect(html).toContain("Human consensus");
    expect(html).toContain("Real candles (green up, red down)");
    expect(html).toContain("P0");
  });
  it("the slots keep room for the full Candle names, and the price gutter fits the longest label (here 8 characters)", () => {
    expect(draw()).toMatch(/>Candle 1</);
    const wide = draw({ own: null, human: null, real: { source: "none", candles: [] }, history: { status: "unavailable" } });
    expect(wide).toMatch(/>Candle 3</);
    const big = renderToStaticMarkup(
      <ResultChart T={20} history={{ status: "unavailable" }} own={null} human={null} agent={null} real={{ source: "live", candles: [{ open: 0, close: 10000, high: 10050, low: -20, complete: true }] }} />,
    );
    const labels = labelsOf(big);
    expect(Math.max(...labels.map((l) => l.length))).toBeGreaterThanOrEqual(8); // "+100.00%"
    // the plot (grid lines) ends left of where the widest label starts: 514 - 8 * 0.6 * 20 = 418
    const gridEnds = [...big.matchAll(/<line class="grid" x1="[^"]*" x2="([^"]*)"/g)].map((m) => Number(m[1]));
    expect(gridEnds.length).toBeGreaterThan(0);
    for (const x of gridEnds) expect(x).toBeLessThanOrEqual(PRICE_LABEL_X - 8 * 0.6 * 20);
  });
});
