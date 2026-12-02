import type { Scale } from "@/lib/chartScale";
import { futureTickLabel, type HistoryTick } from "@/lib/drawCaption";
import { AXIS_FONT, PLOT_BOTTOM, PLOT_LEFT, PLOT_TOP, TIME_Y, VIEW_W, labelWidth, type HistoryColumns, type HistoryShape } from "@/lib/historyChart";
import { formatPercent } from "@/lib/percent";

// Shared pieces of the trading-style candle charts. Pure SVG, no state. The look follows the conventions of a
// professional price chart (solid green/red bodies, thin wicks, a faint grid, the price scale on the right in percent
// at round ticks, a crosshair with its value on that scale); the colors come from the stylesheet (globals.css).

/**
 * The right-hand price scale: a faint horizontal grid line and a percent label at every tick, and the dashed P0 line
 * (the 0 tick, its label in bold chalk). `ticks` come from `niceTicks`; labels are formatted from integer bp.
 */
export function PriceScale(props: {
  scale: Scale;
  ticks: readonly number[];
  x0: number;
  x1: number;
  labelX: number;
  /** Baseline of the label text relative to its tick line. */
  dy?: number;
}) {
  const { scale, ticks, x0, x1, labelX, dy = Math.round(AXIS_FONT * 0.35) } = props;
  return (
    <g className="price-scale" data-testid="price-scale">
      {ticks
        .filter((t) => t !== 0)
        .map((t) => (
          <g key={t} data-tick-value={t}>
            <line className="grid" x1={x0} x2={x1} y1={scale.y(t)} y2={scale.y(t)} />
            <text className="axis price" x={labelX} y={scale.y(t) + dy} textAnchor="end">
              {formatPercent(t)}
            </text>
          </g>
        ))}
      <line className="baseline" x1={x0} x2={x1} y1={scale.y(0)} y2={scale.y(0)} />
      <text className="axis price p0" data-tick-value={0} x={labelX} y={scale.y(0) + dy} textAnchor="end">
        {formatPercent(0)}
      </text>
    </g>
  );
}

/** A solid candle: wick and body in the direction color (green at or above the open, red below). */
export function CandleMark(props: {
  scale: Scale;
  cx: number;
  w: number;
  open: number;
  close: number;
  high: number;
  low: number;
  /** "mine" adds a chalk outline (your drawing), "forming" a dashed outline without fill (a real candle still in progress). */
  variant?: "plain" | "mine" | "forming";
  className?: string;
}) {
  const { scale, cx, w, open, close, high, low, variant = "plain" } = props;
  const up = close >= open;
  const dir = up ? "up" : "down";
  const yo = scale.y(open);
  const yc = scale.y(close);
  return (
    <>
      <line className={`wick ${dir}`} x1={cx} x2={cx} y1={scale.y(high)} y2={scale.y(low)} />
      <rect
        className={`body ${dir}${variant === "plain" ? "" : ` ${variant}`}${props.className ? ` ${props.className}` : ""}`}
        x={cx - w / 2}
        y={Math.min(yo, yc)}
        width={w}
        height={Math.max(2, Math.abs(yo - yc))}
      />
    </>
  );
}

/** The recent real candles left of the "now" line, the "real data" and "now" labels and the divider. */
export function HistoryLayer(props: { shapes: readonly HistoryShape[]; cols: HistoryColumns; scale: Scale }) {
  const { shapes, cols, scale } = props;
  return (
    <>
      <g data-testid="history" aria-hidden="true">
        {shapes.map((c, i) => {
          const cx = cols.xs[i] as number;
          const dir = c.up ? "up" : "down";
          return (
            <g key={i}>
              <line className={`wick hist-wick ${dir}`} x1={cx} x2={cx} y1={scale.y(c.high)} y2={scale.y(c.low)} />
              {c.hasOpen ? (
                <rect
                  className={`body hist-body ${dir}`}
                  x={cx - cols.bodyW / 2}
                  y={Math.min(scale.y(c.open), scale.y(c.close))}
                  width={cols.bodyW}
                  height={Math.max(1.5, Math.abs(scale.y(c.open) - scale.y(c.close)))}
                />
              ) : (
                <line className={`wick hist-wick ${dir}`} x1={cx - cols.bodyW / 2} x2={cx + cols.bodyW / 2} y1={scale.y(c.close)} y2={scale.y(c.close)} />
              )}
            </g>
          );
        })}
      </g>
      <g data-testid="now-divider">
        <line className="now-line" x1={cols.dividerX} x2={cols.dividerX} y1={PLOT_TOP} y2={PLOT_BOTTOM} />
        {/* the labels sit on the top edge of the plot, clear of the time axis and the candle names below it */}
        {cols.dividerX - 6 - labelWidth("real data".length) >= PLOT_LEFT ? (
          <text className="axis halo" x={cols.dividerX - 6} y={PLOT_TOP + AXIS_FONT} textAnchor="end">
            real data
          </text>
        ) : null}
        <text className="axis halo" x={cols.dividerX + 6} y={PLOT_TOP + AXIS_FONT}>
          now
        </text>
      </g>
    </>
  );
}

/**
 * The crosshair: a dashed horizontal line across the plot (and a vertical one when `x` is given) with the value on
 * the right scale in an inverted label. `value` is the integer bp at `y`.
 */
export function Crosshair(props: { x: number | null; y: number; value: number; plotRight: number; priceLabelX: number }) {
  const { x, y, value, plotRight, priceLabelX } = props;
  const labelH = AXIS_FONT + 8;
  const top = Math.max(2, Math.min(PLOT_BOTTOM + 6 - labelH / 2, y - labelH / 2));
  return (
    <g className="crosshair" data-testid="crosshair" aria-hidden="true">
      <line className="cross-line" x1={PLOT_LEFT} x2={plotRight} y1={y} y2={y} />
      {x !== null ? <line className="cross-line" x1={x} x2={x} y1={PLOT_TOP} y2={PLOT_BOTTOM} /> : null}
      <rect className="cross-label-bg" x={plotRight} y={top} width={VIEW_W - plotRight - 2} height={labelH} />
      <text className="cross-label" data-testid="crosshair-value" x={priceLabelX - 2} y={top + labelH / 2 + AXIS_FONT * 0.35} textAnchor="end">
        {formatPercent(value)}
      </text>
    </g>
  );
}

/** The time axis under the plot: the close time (UTC) of some history candles, and "+5m", "+10m", "+15m" under the 3 drawable slots. */
export function TimeAxis(props: {
  pastTicks: readonly HistoryTick[];
  cols: HistoryColumns;
  slots: readonly number[];
  candleSec: number | undefined;
}) {
  const { pastTicks, cols, slots, candleSec } = props;
  return (
    <g data-testid="time-ticks" aria-hidden="true">
      {pastTicks.map((t) => (
        <text key={`h${t.index}`} className="axis tick-time" data-tick="history" x={cols.xs[t.index] as number} y={TIME_Y} textAnchor="middle">
          {t.label}
        </text>
      ))}
      {[1, 2, 3].map((n) => {
        const label = futureTickLabel(n, candleSec);
        return label === null ? null : (
          <text key={`f${n}`} className="axis tick-time" data-tick="future" x={slots[n - 1] as number} y={TIME_Y} textAnchor="middle">
            {label}
          </text>
        );
      })}
    </g>
  );
}
