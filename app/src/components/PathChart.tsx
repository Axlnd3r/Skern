import type { Candle } from "../../../shared/score";
import { fitRange, makeScale, niceTicks } from "@/lib/chartScale";
import { PLOT_LEFT, VIEW_W, chartFrame, maxLabelChars } from "@/lib/historyChart";
import { CandleMark, PriceScale } from "./ChartParts";

/** A shorter svg than the draw chart: three candles and no history. Same width, plot edges and price scale. */
const VIEW_H = 300;
const TOP = 14;
const BOTTOM = 252;
const NOTE_Y = BOTTOM + 24;
const BODY_W = 22;

/** Series colors are tokens from globals.css: human chalk blue, agent chalk yellow (ink variant: raw ochre is too faint for a line). */
export const SERIES_COLOR = { human: "var(--c-human)", agent: "var(--c-agent-ink)", real: "var(--ink)" } as const;

export type ChartSeries = {
  /** Machine id, also written to `data-series` (for example "real", "human", "agent"). */
  id: string;
  label: string;
  /** A CSS color token such as `var(--c-human)`; never a hex literal (a test enforces it). Used for outlined series. */
  color: string;
  /** Real candles are solid by direction (green up, red down); consensus paths are outlined in `color`. */
  filled: boolean;
  /** Horizontal offset inside a candle slot, so series sit side by side. */
  offset: number;
  /** The candles to draw. Only these are drawn: a series with fewer than 3 shows only those. */
  candles: readonly Candle[];
};

/**
 * Candles of one or more series over the same bp axis, on a trading-style chart: the price scale on the right in
 * percent at round ticks, a faint grid, a time-less candle axis at the bottom. Opens are implicit (open_1 = 0 bp,
 * open_i = close_(i-1)). The visible range is fitted to the candles it is given (at least +-`minHalf` bp around P0).
 * Purely presentational: it draws exactly the candles it is given, nothing else.
 */
export function PathChart({ minHalf, series, title }: { minHalf: number; series: readonly ChartSeries[]; title: string }) {
  const range = fitRange(
    series.flatMap((s) => s.candles.flatMap((c) => [c.close, c.high, c.low])),
    minHalf,
  );
  const scale = makeScale(range, TOP, BOTTOM - TOP);
  const ticks = niceTicks(range);
  const frame = chartFrame({ maxChars: maxLabelChars(range, ticks), withHistory: false, minPitch: 120 });
  const slots = frame.slots;
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-label={title}>
        <title>{title}</title>
        <PriceScale scale={scale} ticks={ticks} x0={PLOT_LEFT} x1={frame.plotRight} labelX={frame.priceLabelX} />
        {series.map((s) =>
          s.candles.map((c, i) => {
            const open = i === 0 ? 0 : (s.candles[i - 1] as Candle).close;
            const cx = (slots[i] ?? slots[2]) + s.offset;
            if (s.filled) {
              return (
                <g key={`${s.id}-${i}`} data-series={s.id} data-candle={i + 1} data-close={c.close}>
                  <CandleMark scale={scale} cx={cx} w={BODY_W} open={open} close={c.close} high={c.high} low={c.low} />
                </g>
              );
            }
            const yo = scale.y(open);
            const yc = scale.y(c.close);
            return (
              <g key={`${s.id}-${i}`} data-series={s.id} data-candle={i + 1} data-close={c.close}>
                <line className="series-wick" x1={cx} x2={cx} y1={scale.y(c.high)} y2={scale.y(c.low)} style={{ stroke: s.color }} />
                <rect className="series-body" x={cx - BODY_W / 2} y={Math.min(yo, yc)} width={BODY_W} height={Math.max(2, Math.abs(yo - yc))} style={{ stroke: s.color }} />
              </g>
            );
          }),
        )}
        {[1, 2, 3].map((n, i) => (
          <text key={n} className="axis" x={slots[i] as number} y={NOTE_Y} textAnchor="middle">
            candle {n}
          </text>
        ))}
      </svg>
      <ul className="legend" aria-label="Legend">
        {series.map((s) => (
          <li key={s.id}>
            {s.filled ? (
              <>
                <span className="swatch swatch-up" aria-hidden="true" />
                <span className="swatch swatch-down" aria-hidden="true" />
              </>
            ) : (
              <span className="swatch" style={{ background: "var(--card)", borderColor: s.color }} />
            )}{" "}
            {s.label}
          </li>
        ))}
        <li>dashed line: P0 (no move)</li>
      </ul>
    </div>
  );
}
