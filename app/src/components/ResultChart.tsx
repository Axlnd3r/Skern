import type { ReactNode } from "react";
import type { Candle, Path } from "../../../shared/score";
import { DIVIDER_X, LEFT_X, PAD, SLOT_X_HISTORY, VIEW_H, VIEW_W, displayBound, historyColumns, visibleShapes } from "@/lib/historyChart";
import type { LiveCandle } from "@/lib/live";
import type { OwnPath, RealCandles } from "@/lib/liveResult";
import { bpToY } from "@/lib/path";
import { formatPercent } from "@/lib/percent";
import type { HistoryState } from "@/lib/roundContext";
import { bodyFill, HatchDefs, hatchIds } from "./ChartHatch";
import { SERIES_COLOR } from "./PathChart";

const PLOT_H = VIEW_H - 2 * PAD;
const BODY_W = 10;
/** Slot centers with the history on the left (shared with the draw chart) and without it. */
const SLOTS_HISTORY = SLOT_X_HISTORY;
const SLOTS_PLAIN = [150, 290, 430] as const;
/** Horizontal offsets inside a slot: your path, Human consensus, Agent consensus, real. */
const OFFSET = { own: -27, human: -9, agent: 9, real: 27 } as const;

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
 * path, the Human and Agent consensus paths (when frozen) and the real candle (hatched; dashed outline while it is
 * still forming). Display only: it draws what it is given, in bp relative to P0, never a price.
 */
export function ResultChart({ T, history, narrow = false, own, human, agent, real, hidden = [], onToggle }: ResultChartProps) {
  const shapes = history.status === "ready" ? visibleShapes(history.history, narrow) : [];
  const withHistory = shapes.length > 0;
  const slots = withHistory ? SLOTS_HISTORY : SLOTS_PLAIN;
  const cols = historyColumns(shapes.length);
  const hatch = hatchIds("result-chart");

  const drawn: Drawn[] = [
    ...(own ? [{ id: "own" as const, label: own.source === "chain" ? "Your path (revealed)" : "Your path (saved in this browser, not revealed)", color: "var(--ink)", dashed: true, candles: own.path }] : []),
    ...(human ? [{ id: "human" as const, label: "Human consensus", color: SERIES_COLOR.human, dashed: false, candles: human }] : []),
    ...(agent ? [{ id: "agent" as const, label: "Agent consensus", color: SERIES_COLOR.agent, dashed: false, candles: agent }] : []),
  ];
  const off = (id: SeriesId) => hidden.includes(id);
  const range = displayBound(T, [...shapes, ...drawn.flatMap((d) => d.candles), ...real.candles]);
  const y = (bp: number) => PAD + bpToY(bp, PLOT_H, range);

  const body = (cx: number, open: number, close: number) => ({
    x: cx - BODY_W / 2,
    y: Math.min(y(open), y(close)),
    h: Math.max(2, Math.abs(y(open) - y(close))),
  });
  const forming = real.candles.findIndex((c) => !c.complete);

  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-label="Your path, the consensus paths and the real candles so far, as percent moves relative to P0">
        <HatchDefs ids={hatch} />
        <line className="baseline" x1={LEFT_X} x2={VIEW_W - 10} y1={y(0)} y2={y(0)} />
        <text className="axis" x={LEFT_X} y={y(0) - 6}>
          P0
        </text>
        <text className="axis" x={LEFT_X} y={17}>
          {formatPercent(range)}
        </text>
        <text className="axis" x={LEFT_X} y={VIEW_H - 4}>
          {formatPercent(-range)}
        </text>

        {withHistory ? (
          <>
            <g data-testid="history" aria-hidden="true">
              {shapes.map((c, i) => {
                const cx = cols.xs[i] as number;
                const top = Math.min(y(c.open), y(c.close));
                const bodyH = Math.max(1, Math.abs(y(c.open) - y(c.close)));
                return (
                  <g key={i}>
                    <line className="hist-wick" x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} />
                    {c.hasOpen ? (
                      <rect className="hist-body" fill={bodyFill(hatch, c.up)} x={cx - cols.bodyW / 2} y={top} width={cols.bodyW} height={bodyH} />
                    ) : (
                      <line className="hist-wick" x1={cx - cols.bodyW / 2} x2={cx + cols.bodyW / 2} y1={y(c.close)} y2={y(c.close)} />
                    )}
                  </g>
                );
              })}
            </g>
            <text className="axis" x={DIVIDER_X - 6} y={VIEW_H - 4} textAnchor="end">
              real data
            </text>
            <g data-testid="now-divider">
              <line className="now-line" x1={DIVIDER_X} x2={DIVIDER_X} y1={PAD} y2={VIEW_H - PAD} />
              <text className="axis" x={DIVIDER_X + 6} y={VIEW_H - 4}>
                now
              </text>
            </g>
          </>
        ) : null}

        {drawn.filter((s) => !off(s.id)).map((s) =>
          s.candles.map((c, i) => {
            const open = i === 0 ? 0 : (s.candles[i - 1] as Candle).close;
            const cx = (slots[i] as number) + OFFSET[s.id];
            const b = body(cx, open, c.close);
            return (
              <g key={`${s.id}-${i}`} data-series={s.id} data-candle={i + 1} data-close={c.close}>
                <line className="series-wick" x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} style={{ stroke: s.color }} />
                <rect className={s.dashed ? "series-body own" : "series-body"} x={b.x} y={b.y} width={BODY_W} height={b.h} style={{ stroke: s.color }} />
              </g>
            );
          }),
        )}

        {(off("real") ? [] : real.candles).map((c: LiveCandle, i) => {
          const cx = (slots[i] as number) + OFFSET.real;
          const b = body(cx, c.open, c.close);
          return (
            <g key={`real-${i}`} data-series="real" data-candle={i + 1} data-close={c.close} data-forming={c.complete ? undefined : "true"}>
              <line className="wick" x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} />
              <rect
                className={c.complete ? "body" : "body forming"}
                {...(c.complete ? { fill: bodyFill(hatch, c.close >= c.open) } : {})}
                x={b.x}
                y={b.y}
                width={BODY_W}
                height={b.h}
              />
            </g>
          );
        })}
        {forming >= 0 && !off("real") ? (
          <text className="axis" x={slots[forming] as number} y={17} textAnchor="middle" data-testid="forming-label">
            forming
          </text>
        ) : null}

        {[1, 2, 3].map((n, i) => (
          <text key={n} className="axis" x={slots[i] as number} y={VIEW_H - 4} textAnchor="middle">
            Candle {n}
          </text>
        ))}
      </svg>
      <ul className="legend" aria-label="Legend">
        {drawn.map((s) => (
          <li key={s.id} data-legend={s.id} data-off={off(s.id) ? "true" : undefined}>
            <Entry id={s.id} off={off(s.id)} onToggle={onToggle}>
              <span className="swatch" style={{ background: s.dashed ? "var(--card)" : s.color, borderStyle: s.dashed ? "dashed" : "solid" }} /> {s.label}
            </Entry>
          </li>
        ))}
        {real.candles.length > 0 ? (
          <li data-legend="real" data-off={off("real") ? "true" : undefined}>
            <Entry id="real" off={off("real")} onToggle={onToggle}>
              <svg className="swatch-hatch" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <rect x="1" y="1" width="12" height="12" fill={bodyFill(hatch, true)} />
              </svg>
              <svg className="swatch-hatch" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                <rect x="1" y="1" width="12" height="12" fill={bodyFill(hatch, false)} />
              </svg>{" "}
              Real candles{forming >= 0 ? " (dashed outline: still forming)" : ""}
            </Entry>
          </li>
        ) : null}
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
