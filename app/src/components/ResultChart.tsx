import type { ReactNode } from "react";
import type { Candle, Path } from "../../../shared/score";
import { fitRange, makeScale, niceTicks } from "@/lib/chartScale";
import { historyTicks, hmLabelWidth, tickStride } from "@/lib/drawCaption";
import {
  AXIS_FONT,
  NOTE_Y,
  PLOT_H,
  PLOT_LEFT,
  PLOT_TOP,
  VIEW_H,
  VIEW_W,
  chartFrame,
  historyColumns,
  maxLabelChars,
  visibleShapes,
} from "@/lib/historyChart";
import type { LiveCandle } from "@/lib/live";
import type { OwnPath, RealCandles } from "@/lib/liveResult";
import type { HistoryState } from "@/lib/roundContext";
import { CandleMark, HistoryLayer, PriceScale, TimeAxis } from "./ChartParts";
import { SERIES_COLOR } from "./PathChart";

const BODY_W = 14;
/** Horizontal offsets inside a slot: your path, Human consensus, Agent consensus, real. */
const OFFSET = { own: -30, human: -10, agent: 10, real: 30 } as const;
/** Room for the 4 series of a slot side by side and the full "Candle 1" name. */
const SLOT_PITCH = 100;

export type SeriesId = "own" | "human" | "agent" | "real";

export type ResultChartProps = {
  T: number;
  history: HistoryState;
  /** Phone-width screen: fewer history candles. */
  narrow?: boolean;
  own: OwnPath | null;
  human: Path | null;
  agent: Path | null;
  real: RealCandles;
  /** Series switched off (not drawn). The axis still fits all of them, so toggling does not move anything. */
  hidden?: readonly SeriesId[];
  /** When given, the legend entries are toggle buttons that call it with the series id. */
  onToggle?: (id: SeriesId) => void;
};

type Drawn = { id: "own" | "human" | "agent"; label: string; color: string; dashed: boolean; candles: readonly Candle[] };

/**
 * One chart: the recent real candles (history, left of the now line), then for each of the 3 candles side by side your
 * path (dashed chalk outline), the Human (blue) and Agent (yellow) consensus paths (outlined, when frozen) and the real
 * candle (solid green or red; dashed outline while it is still forming). The price scale is on the right in percent.
 * Display only: it draws what it is given, in bp relative to P0, never a price.
 */
export function ResultChart({ T, history, narrow = false, own, human, agent, real, hidden = [], onToggle }: ResultChartProps) {
  const shapes = history.status === "ready" ? visibleShapes(history.history, narrow) : [];
  const withHistory = shapes.length > 0;

  const drawn: Drawn[] = [
    ...(own ? [{ id: "own" as const, label: own.source === "chain" ? "Your path (revealed)" : "Your path (saved in this browser, not revealed)", color: "var(--ink)", dashed: true, candles: own.path }] : []),
    ...(human ? [{ id: "human" as const, label: "Human consensus", color: SERIES_COLOR.human, dashed: false, candles: human }] : []),
    ...(agent ? [{ id: "agent" as const, label: "Agent consensus", color: SERIES_COLOR.agent, dashed: false, candles: agent }] : []),
  ];
  const off = (id: SeriesId) => hidden.includes(id);
  // Fitted to everything, shown or hidden, so toggling a series never moves the scale.
  const values = [
    ...shapes.flatMap((s) => [s.high, s.low, s.close, s.open]),
    ...drawn.flatMap((d) => d.candles.flatMap((c) => [c.close, c.high, c.low])),
    ...real.candles.flatMap((c) => [c.close, c.high, c.low, c.open]),
  ];
  const range = fitRange(values, T);
  const scale = makeScale(range, PLOT_TOP, PLOT_H);
  const ticks = niceTicks(range);
  const frame = chartFrame({ maxChars: maxLabelChars(range, ticks), withHistory, minPitch: SLOT_PITCH });
  const slots = frame.slots;
  const cols = historyColumns(shapes.length, frame);
  const forming = real.candles.findIndex((c) => !c.complete);

  const meta = history.status === "ready" ? history : undefined;
  const stride = tickStride(cols.pitch, hmLabelWidth(AXIS_FONT));
  const pastTicks = withHistory
    ? historyTicks({ ...(meta?.historyEndTs !== undefined ? { historyEndTs: meta.historyEndTs } : {}), ...(meta?.candleSec !== undefined ? { candleSec: meta.candleSec } : {}), count: shapes.length, stride })
    : [];

  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-label="Your path, the consensus paths and the real candles so far, as percent moves relative to P0">
        <PriceScale scale={scale} ticks={ticks} x0={PLOT_LEFT} x1={frame.plotRight} labelX={frame.priceLabelX} />
        <TimeAxis pastTicks={pastTicks} cols={cols} slots={slots} candleSec={meta?.candleSec} />
        {withHistory ? <HistoryLayer shapes={shapes} cols={cols} scale={scale} /> : null}

        {drawn.filter((s) => !off(s.id)).map((s) =>
          s.candles.map((c, i) => {
            const open = i === 0 ? 0 : (s.candles[i - 1] as Candle).close;
            const cx = (slots[i] as number) + OFFSET[s.id];
            const yo = scale.y(open);
            const yc = scale.y(c.close);
            return (
              <g key={`${s.id}-${i}`} data-series={s.id} data-candle={i + 1} data-close={c.close}>
                <line className="series-wick" x1={cx} x2={cx} y1={scale.y(c.high)} y2={scale.y(c.low)} style={{ stroke: s.color }} />
                <rect
                  className={s.dashed ? "series-body own" : "series-body"}
                  x={cx - BODY_W / 2}
                  y={Math.min(yo, yc)}
                  width={BODY_W}
                  height={Math.max(2, Math.abs(yo - yc))}
                  style={{ stroke: s.color }}
                />
              </g>
            );
          }),
        )}

        {(off("real") ? [] : real.candles).map((c: LiveCandle, i) => (
          <g key={`real-${i}`} data-series="real" data-candle={i + 1} data-close={c.close} data-forming={c.complete ? undefined : "true"}>
            <CandleMark scale={scale} cx={(slots[i] as number) + OFFSET.real} w={BODY_W} open={c.open} close={c.close} high={c.high} low={c.low} variant={c.complete ? "plain" : "forming"} />
          </g>
        ))}
        {forming >= 0 && !off("real") ? (
          <text className="axis" x={slots[forming] as number} y={PLOT_TOP + 16} textAnchor="middle" data-testid="forming-label">
            forming
          </text>
        ) : null}

        {[1, 2, 3].map((n, i) => (
          <text key={n} className="axis" x={slots[i] as number} y={NOTE_Y} textAnchor="middle">
            Candle {n}
          </text>
        ))}
      </svg>
      <ul className="legend" aria-label="Legend">
        {drawn.map((s) => (
          <li key={s.id} data-legend={s.id} data-off={off(s.id) ? "true" : undefined}>
            <Entry id={s.id} off={off(s.id)} onToggle={onToggle}>
              <span className="swatch" style={{ background: "var(--card)", borderColor: s.color, borderStyle: s.dashed ? "dashed" : "solid" }} /> {s.label}
            </Entry>
          </li>
        ))}
        {real.candles.length > 0 ? (
          <li data-legend="real" data-off={off("real") ? "true" : undefined}>
            <Entry id="real" off={off("real")} onToggle={onToggle}>
              <span className="swatch swatch-up" aria-hidden="true" />
              <span className="swatch swatch-down" aria-hidden="true" /> Real candles (green up, red down){forming >= 0 ? " (dashed outline: still forming)" : ""}
            </Entry>
          </li>
        ) : null}
        <li>dashed line: P0 (no move)</li>
      </ul>
    </div>
  );
}

/** A legend entry: plain text, or a toggle button (aria-pressed) when the chart can switch series. */
function Entry(props: { id: SeriesId; off: boolean; onToggle: ((id: SeriesId) => void) | undefined; children: ReactNode }) {
  if (props.onToggle === undefined) return <>{props.children}</>;
  const toggle = props.onToggle;
  return (
    <button type="button" className="legend-toggle" aria-pressed={!props.off} data-toggle={props.id} onClick={() => toggle(props.id)}>
      {props.children}
    </button>
  );
}
