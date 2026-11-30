"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { score, type Path } from "../../../shared/score";
import {
  FLAT_HANDLES,
  boundsForT,
  bpToY,
  commitGuard,
  flatBaseline,
  handleIndex,
  handlesToPath,
  moveHandle,
  yToBp,
  type Field,
  type Handles,
} from "@/lib/path";
import { handleLabel, TEXT_DROP } from "@/lib/chartLabels";
import { DIVIDER_X, LEFT_X, PAD, SLOT_X_HISTORY, VIEW_H, VIEW_W, displayBound, historyColumns, visibleShapes } from "@/lib/historyChart";
import { drawCaption, futureTickLabel, historyTicks, hmLabelWidth, tickStride } from "@/lib/drawCaption";
import { BP_NOTE, formatPercent } from "@/lib/percent";
import { phaseClock } from "@/lib/phaseClock";
import type { HistoryState } from "@/lib/roundContext";
import type { Phase } from "@/lib/round";
import { bodyFill, HatchDefs, hatchIds } from "./ChartHatch";

export { LEFT_X, SLOT_X_HISTORY, VIEW_H, VIEW_W };
/** Horizontal center of each candle's slot, in svg units. */
export const SLOT_X = [200, 330, 460] as const;
export const HANDLE_R = 8;
/** Short axis text for the baseline; the longer explanation is in the note under the chart. */
export const P0_LABEL = "P0 (0%)";
const PLOT_H = VIEW_H - 2 * PAD;
/** Extra svg height under the plot for the time-tick row (the plot itself keeps VIEW_H geometry). */
const TICK_H = 22;
const CHART_H = VIEW_H + TICK_H;
const TICK_Y = VIEW_H + 15;
/** The axis font in svg units (globals.css `.chart .axis`), used to space the time labels. */
const AXIS_FONT = 17;
/** Horizontal offset of each handle inside its candle slot. */
export const DX: Record<Field, number> = { high: -18, close: 0, low: 18 };
const FIELDS: readonly Field[] = ["high", "close", "low"];

export type DrawChartProps = {
  /** Round tolerance in bp (scales the chart range and the baseline comparison). */
  T: number;
  phase: Phase;
  closing: boolean;
  /** True for the practice round: labeled, drawable, never committable. */
  simulated: boolean;
  connected: boolean;
  /** Why a commit is not possible for reasons outside the drawing (not registered, not enough points). */
  blocked?: string;
  /** True while a commit transaction is in progress: the button is disabled. */
  busy?: boolean;
  onCommit: (path: Path) => void;
  /** Recent real candles from the keeper (display only). Missing counts as unavailable. */
  history?: HistoryState;
  /** Phone-width screen: fewer history candles. */
  narrow?: boolean;
  /** Ticker for the caption (from the chain). */
  ticker?: string;
  /** Seconds until the current phase ends (from `useRound`); the clock next to the button shows for commit and reveal. */
  countdownSec?: number;
};

/** Triangle outline for a high (points up) or low (points down) handle, inside the handle's hit circle. */
function markPoints(field: "high" | "low", cx: number, cy: number): string {
  const up = field === "high";
  const tip = cy + (up ? -7.5 : 7.5);
  const base = cy + (up ? 5 : -5);
  return `${cx},${tip} ${cx - 7},${base} ${cx + 7},${base}`;
}

/** Draggable close/high/low handles for 3 future candles. All value rules live in `@/lib/path`. */
export function DrawChart({ T, phase, closing, simulated, connected, blocked, busy = false, onCommit, history, narrow = false, ticker, countdownSec }: DrawChartProps) {
  const [handles, setHandles] = useState<Handles>(FLAT_HANDLES);
  const [active, setActive] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const hatch = hatchIds("draw-chart");

  // `bound` is what the handles may reach; `range` is what the y axis shows (larger when the history moved more).
  const bound = boundsForT(T);
  const shapes = history?.status === "ready" ? visibleShapes(history.history, narrow) : [];
  const withHistory = shapes.length > 0;
  const range = displayBound(T, shapes);
  const slots = withHistory ? SLOT_X_HISTORY : SLOT_X;
  const cols = historyColumns(shapes.length);
  const ctxFor = (value: number) => ({ value, min: -bound, max: bound });
  const path = handlesToPath(handles);
  const baseline = flatBaseline();
  const guard = commitGuard({ path, phase, closing, simulated, connected, ...(blocked !== undefined ? { blocked } : {}) });
  const y = (bp: number) => PAD + bpToY(bp, PLOT_H, range);

  // Caption and time ticks come from the keeper's optional timing fields; without them there are no times.
  const meta = history?.status === "ready" ? history : undefined;
  const caption = withHistory
    ? drawCaption({
        ...(ticker ? { ticker } : {}),
        ...(meta?.candleSec !== undefined ? { candleSec: meta.candleSec } : {}),
        ...(meta?.historyEndTs !== undefined ? { historyEndTs: meta.historyEndTs } : {}),
        ...(meta?.mode !== undefined ? { mode: meta.mode } : {}),
        shown: shapes.length,
      })
    : drawCaption({ ...(ticker ? { ticker } : {}), shown: 0 });
  const stride = tickStride(cols.pitch, hmLabelWidth(AXIS_FONT));
  const pastTicks = withHistory
    ? historyTicks({ ...(meta?.historyEndTs !== undefined ? { historyEndTs: meta.historyEndTs } : {}), ...(meta?.candleSec !== undefined ? { candleSec: meta.candleSec } : {}), count: shapes.length, stride })
    : [];
  const clock = simulated ? null : phaseClock(phase, countdownSec);

  let preview: number | null = null;
  try {
    preview = score(path, baseline, T);
  } catch {
    preview = null;
  }

  const setValue = (index: number, value: number) => setHandles((h) => moveHandle(h, index, ctxFor(value)));

  const pointerToBp = (e: PointerEvent): number | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.height <= 0) return null;
    return yToBp(((e.clientY - rect.top) / rect.height) * CHART_H - PAD, PLOT_H, range);
  };

  const onKey = (index: number, e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const current = handles[index] as number;
    if (e.key === "ArrowUp") setValue(index, current + step);
    else if (e.key === "ArrowDown") setValue(index, current - step);
    else return;
    e.preventDefault();
  };

  return (
    <div className="draw">
      <div className="chart-caption" data-testid="chart-caption">
        {withHistory ? (
          <p className="caption-title" data-testid="caption-title">
            {caption.title}
          </p>
        ) : null}
        {caption.replayNote !== null ? (
          <p className="sim-label" role="note" data-testid="caption-replay">
            <span className="tag">replay</span> {caption.replayNote}
          </p>
        ) : null}
        <p className="caption-how" data-testid="caption-instruction">
          {caption.instruction}
        </p>
      </div>
      <svg
        ref={svgRef}
        className="chart"
        viewBox={`0 0 ${VIEW_W} ${CHART_H}`}
        role="group"
        aria-label={
          withHistory
            ? "Draw the next 3 candles, to the right of the recent real candles. Drag the handles, or focus one and use the arrow keys."
            : "Draw the next 3 candles. Drag the handles, or focus one and use the arrow keys."
        }
      >
        <HatchDefs ids={hatch} />
        {/* dashed pencil baseline: price stays at P0 */}
        <line className="baseline" x1={LEFT_X} x2={VIEW_W - 10} y1={y(0)} y2={y(0)} />
        <text className="axis" x={LEFT_X} y={y(0) - 6}>
          {withHistory ? "P0" : P0_LABEL}
        </text>
        <text className="axis" x={LEFT_X} y={17}>
          {formatPercent(range)}
        </text>
        <text className="axis" x={LEFT_X} y={VIEW_H - 4}>
          {formatPercent(-range)}
        </text>

        {/* time ticks (UTC close time of the candle) under the history, and +5m/+10m/+15m under the drawable candles */}
        <g data-testid="time-ticks" aria-hidden="true">
          {pastTicks.map((t) => (
            <text key={`h${t.index}`} className="axis tick-time" data-tick="history" x={cols.xs[t.index] as number} y={TICK_Y} textAnchor="middle">
              {t.label}
            </text>
          ))}
          {[1, 2, 3].map((n) => {
            const label = futureTickLabel(n, meta?.candleSec);
            return label === null ? null : (
              <text key={`f${n}`} className="axis tick-time" data-tick="future" x={slots[n - 1] as number} y={TICK_Y} textAnchor="middle">
                {label}
              </text>
            );
          })}
        </g>

        {withHistory ? (
          <>
            {/* how far the handles can go, when the history needed a taller chart than the drawing */}
            {range > bound
              ? [bound, -bound].map((v) => (
                  <line key={v} className="leader limit" data-limit={v} x1={DIVIDER_X} x2={VIEW_W - 10} y1={y(v)} y2={y(v)} />
                ))
              : null}
            {/* recent real candles: same hatching as the drawn ones, thinner and in the muted ink */}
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
              {/* bottom row: clear of the hand-written handle labels, which are clamped above it */}
              <text className="axis" x={DIVIDER_X + 6} y={VIEW_H - 4}>
                now
              </text>
            </g>
          </>
        ) : null}

        {path.map((c, i) => {
          const open = i === 0 ? 0 : (path[i - 1] as { close: number }).close;
          const cx = slots[i] as number;
          const top = Math.min(y(open), y(c.close));
          const bodyH = Math.max(1, Math.abs(y(open) - y(c.close)));
          return (
            <g key={i} data-testid={`candle-${i + 1}`}>
              <text className="axis" x={cx} y={VIEW_H - 4} textAnchor="middle">
                Candle {i + 1}
              </text>
              <line className="wick" x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} />
              <rect
                className={c.close >= open ? "body up" : "body down"}
                fill={bodyFill(hatch, c.close >= open)}
                x={cx - 10}
                y={top}
                width={20}
                height={bodyH}
              />
            </g>
          );
        })}

        {/* hand-written labels for candle 1, joined to their handle by a dashed leader (decorative: the handles carry the names) */}
        <g className="annotations" aria-hidden="true">
          {FIELDS.map((field) => {
            const l = handleLabel(field, (slots[0] as number) + DX[field], y(handles[handleIndex(0, field)] as number), HANDLE_R, VIEW_H);
            return (
              <g key={field} data-label={field}>
                <line className="leader" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
                <text className="chart-note" x={l.tx} y={l.ty + TEXT_DROP} textAnchor={l.anchor}>
                  {l.text}
                </text>
              </g>
            );
          })}
        </g>

        {[0, 1, 2].flatMap((candle) =>
          FIELDS.map((field) => {
            const index = handleIndex(candle, field);
            const value = handles[index] as number;
            const cx = (slots[candle] as number) + DX[field];
            const cy = y(value);
            return (
              <g key={index}>
                {/* the visible mark: circle = close, up triangle = high, down triangle = low */}
                {field === "close" ? (
                  <circle className="mark h-close" cx={cx} cy={cy} r={5.5} />
                ) : (
                  <polygon className={`mark h-${field}`} points={markPoints(field, cx, cy)} />
                )}
                {/* the draggable, focusable target (same circle as before the restyle) */}
                <circle
                  className={`handle h-${field}${active === index ? " active" : ""}`}
                  data-handle={index}
                  cx={cx}
                  cy={cy}
                  r={HANDLE_R}
                  tabIndex={0}
                  role="slider"
                  aria-label={`Candle ${candle + 1} ${field}`}
                  aria-orientation="vertical"
                  aria-valuemin={-bound}
                  aria-valuemax={bound}
                  aria-valuenow={value}
                  aria-valuetext={formatPercent(value)}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setActive(index);
                  }}
                  onPointerMove={(e) => {
                    if (active !== index) return;
                    const bp = pointerToBp(e);
                    if (bp !== null) setValue(index, bp);
                  }}
                  onPointerUp={() => setActive(null)}
                  onPointerCancel={() => setActive(null)}
                  onKeyDown={(e) => onKey(index, e)}
                />
              </g>
            );
          }),
        )}
      </svg>

      <table className="values" aria-label="Path values as percent moves relative to P0">
        <thead>
          <tr>
            <th>Candle</th>
            <th>Close</th>
            <th>High</th>
            <th>Low</th>
          </tr>
        </thead>
        <tbody>
          {path.map((c, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td data-field={`c${i + 1}-close`} data-bp={c.close}>
                {formatPercent(c.close)}
              </td>
              <td data-field={`c${i + 1}-high`} data-bp={c.high}>
                {formatPercent(c.high)}
              </td>
              <td data-field={`c${i + 1}-low`} data-bp={c.low}>
                {formatPercent(c.low)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        Values are percent moves relative to P0 ({BP_NOTE}; a keyboard step is 0.01%); the dashed line is the flat baseline, where the price stays at P0. A high can not go below the candle&apos;s open or close, a low can not
        go above them; moving a close widens the wicks that depend on it.
        {withHistory
          ? " The thin candles on the left are the recent real ones (percent moves relative to P0, no prices); your 3 candles continue to the right of the now line."
          : ""}
        {withHistory && range > bound ? " Handles stop at ±" + formatPercent(bound, { showPlus: false }) + " (the dotted lines); the real candles moved more." : ""}
      </p>
      {!withHistory ? (
        <p className="muted" data-testid="history-note">
          {history?.status === "loading" ? "Loading price history..." : "Price history unavailable for this round."}
        </p>
      ) : null}
      {preview !== null ? (
        <p className="muted" data-testid="baseline-score">
          Match with the flat baseline: {preview} / 100. This only compares your drawing with a flat line; it is not your
          result.
        </p>
      ) : null}

      {clock !== null ? (
        <p className={clock.warn ? "phase-clock warn" : "phase-clock"} role="timer" data-testid="phase-clock" data-warn={clock.warn ? "true" : "false"}>
          <span className="phase-clock-label">{clock.label}</span> <span className="phase-clock-time">{clock.text}</span>
        </p>
      ) : null}
      <div className="row">
        <button type="button" className="btn ghost" onClick={() => setHandles(FLAT_HANDLES)}>
          Reset to flat
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!guard.ok || busy}
          title={guard.ok ? undefined : guard.reason}
          onClick={() => {
            // Re-check at click time on the exact path being committed.
            const p = handlesToPath(handles);
            if (commitGuard({ path: p, phase, closing, simulated, connected, ...(blocked !== undefined ? { blocked } : {}) }).ok) onCommit(p);
          }}
        >
          {busy ? "Working..." : "Commit path"}
        </button>
      </div>
      {!guard.ok ? (
        <p className="muted" data-testid="commit-blocked">
          {guard.reason}
        </p>
      ) : null}
    </div>
  );
}
