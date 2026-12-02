"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { score, type Path } from "../../../shared/score";
import { fitRange, makeScale, niceTicks, type Range } from "@/lib/chartScale";
import {
  FLAT_HANDLES,
  boundsForT,
  commitGuard,
  flatBaseline,
  handleIndex,
  handlesToPath,
  moveHandle,
  type Field,
  type Handles,
} from "@/lib/path";
import {
  AXIS_FONT,
  NOTE_Y,
  PLOT_BOTTOM,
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
import { drawCaption, historyTicks, hmLabelWidth, tickStride } from "@/lib/drawCaption";
import { BP_NOTE, formatPercent } from "@/lib/percent";
import { phaseClock } from "@/lib/phaseClock";
import type { HistoryState } from "@/lib/roundContext";
import type { Phase } from "@/lib/round";
import { CandleMark, Crosshair, HistoryLayer, PriceScale, TimeAxis } from "./ChartParts";

export { VIEW_H, VIEW_W };
/** The width the chart is assumed to have before it is measured (server render, tests): a desktop column, in px. */
export const DEFAULT_CHART_PX = 760;
/** The smallest width the chart is shown at (a 360 px phone), in px, and the touch target size it must keep there. */
export const MIN_CHART_PX = 308;
export const MIN_TARGET_PX = 24;
/** The narrowest a slot (3 handle columns) is drawn, in svg units; keeps the candle names apart. */
const MIN_SLOT_PITCH = 90;
/** A slot at least this wide has room for the full "Candle 1" name; narrower ones use "C1". */
const FULL_NAME_PITCH = 100;
/** Hit rectangles are this much taller than wide (they are centered on the handle). */
const HIT_ASPECT = 1.3;
const FIELDS: readonly Field[] = ["high", "close", "low"];
/** Field of a handle index modulo 3 (close, high, low), the order of `handleIndex`. */
const OFFSET_FIELD: readonly Field[] = ["close", "high", "low"];
/** Handle column of each field inside its slot: high left, close middle, low right, one column (`hit`) apart. */
const COLUMN: Record<Field, -1 | 0 | 1> = { high: -1, close: 0, low: 1 };
const BODY_W = 26;
const CLIP_ID = "draw-plot-clip";

export type DrawChartProps = {
  /** Round tolerance in bp (scales the baseline comparison, the drag bounds and the smallest visible range). */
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
  /** The round facts (countdown, phase tracker, stake): the top of the side column. */
  asideTop?: ReactNode;
  /** More for the side column, under the buttons (the entry panel). */
  asideBottom?: ReactNode;
  /** The rendered width of the chart in px, when known (otherwise it is measured, or assumed to be a desktop column). */
  widthPx?: number;
};

/** Triangle outline for a high (points up) or low (points down) handle, inside the handle's hit circle. */
function markPoints(field: "high" | "low", cx: number, cy: number): string {
  const up = field === "high";
  const tip = cy + (up ? -9 : 9);
  const base = cy + (up ? 5 : -5);
  return `${cx},${tip} ${cx - 8},${base} ${cx + 8},${base}`;
}

type Hover = { x: number; y: number };

/**
 * The rendered width of an element in px (re-read when it resizes). `override` wins (tests); before the first
 * measurement, and without ResizeObserver, `DEFAULT_CHART_PX` stands in.
 */
function useElementWidth(ref: RefObject<Element | null>, override?: number): number {
  const [measured, setMeasured] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setMeasured(w);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return override ?? measured ?? DEFAULT_CHART_PX;
}

/**
 * Draggable close/high/low handles for 3 future candles, on a trading-style chart. All value rules live in
 * `@/lib/path`; the visible range is fitted to the data (`@/lib/chartScale`) and is frozen while a handle is being
 * dragged, so a finger maps to one value for the whole drag. The drag clamp still uses the round's bounds.
 */
export function DrawChart({
  T,
  phase,
  closing,
  simulated,
  connected,
  blocked,
  busy = false,
  onCommit,
  history,
  narrow = false,
  ticker,
  countdownSec,
  asideTop,
  asideBottom,
  widthPx,
}: DrawChartProps) {
  const [handles, setHandles] = useState<Handles>(FLAT_HANDLES);
  const [active, setActive] = useState<number | null>(null);
  const [frozen, setFrozen] = useState<Range | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // The offset between the pointer and the handle it grabbed, in svg units (so the handle does not jump under the finger).
  const grab = useRef(0);
  const px = useElementWidth(svgRef, widthPx);

  // `bound` is what the handles may reach (5 * T); the shown range is fitted to the data and is not tied to it.
  const bound = boundsForT(T);
  const wanted = history?.status === "ready" ? visibleShapes(history.history, narrow) : [];
  const path = handlesToPath(handles);
  const baseline = flatBaseline();
  const guard = commitGuard({ path, phase, closing, simulated, connected, ...(blocked !== undefined ? { blocked } : {}) });

  // The visible range is fitted to the data and frozen while a handle is held.
  const dataValues = [...wanted.flatMap((s) => [s.high, s.low, s.close, s.open]), ...path.flatMap((c) => [c.close, c.high, c.low])];
  const range = frozen ?? fitRange(dataValues, T);
  const scale = makeScale(range, PLOT_TOP, PLOT_H);
  const ticks = niceTicks(range);
  // Each handle owns a column `hit` units wide whose rendered width is at least MIN_TARGET_PX (24 px) at the width the
  // chart really has; the 3 handles of a candle sit one column apart, so no two hit areas overlap.
  const hit = Math.ceil((MIN_TARGET_PX * VIEW_W) / Math.max(1, px - 4));
  const frameArgs = { maxChars: maxLabelChars(range, ticks, [bound, -bound]), hit, minPitch: MIN_SLOT_PITCH };
  let frame = chartFrame({ ...frameArgs, withHistory: wanted.length > 0 });
  // On a phone the handle columns leave little room for history: show the newest candles that fit (about 7 units each).
  const fit = Math.floor((frame.histRight - frame.histLeft) / 7);
  const shapes = fit >= 2 ? wanted.slice(-fit) : [];
  const withHistory = shapes.length > 0;
  if (wanted.length > 0 && !withHistory) frame = chartFrame({ ...frameArgs, withHistory: false });
  const slots = frame.slots;
  const cols = historyColumns(shapes.length, frame);
  const hitH = Math.round(frame.hit * HIT_ASPECT);
  const clampY = (y: number) => Math.max(PLOT_TOP, Math.min(PLOT_BOTTOM, y));
  const handleX = (candle: number, field: Field) => (slots[candle] as number) + COLUMN[field] * frame.hit;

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
  const fullNames = frame.pitch >= FULL_NAME_PITCH;

  let preview: number | null = null;
  try {
    preview = score(path, baseline, T);
  } catch {
    preview = null;
  }

  const setValue = (index: number, value: number) => setHandles((h) => moveHandle(h, index, { value, min: -bound, max: bound }));

  /** Pointer position in svg units, or null before layout. */
  const toSvg = (e: PointerEvent): Hover | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!(rect.height > 0) || !(rect.width > 0)) return null;
    return { x: ((e.clientX - rect.left) / rect.width) * VIEW_W, y: ((e.clientY - rect.top) / rect.height) * VIEW_H };
  };

  const onKey = (index: number, e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const current = handles[index] as number;
    if (e.key === "ArrowUp") setValue(index, current + step);
    else if (e.key === "ArrowDown") setValue(index, current - step);
    else return;
    e.preventDefault();
  };

  const endDrag = () => {
    setActive(null);
    setFrozen(null);
  };

  const onHover = (e: PointerEvent) => {
    if (active !== null) return;
    const p = toSvg(e);
    const inside = p !== null && p.x >= PLOT_LEFT && p.x <= frame.plotRight && p.y >= PLOT_TOP && p.y <= PLOT_BOTTOM;
    setHover(inside ? p : null);
  };

  // The crosshair follows the dragged handle (at its true value), otherwise the pointer.
  let cross: { x: number | null; y: number; value: number } | null = null;
  if (active !== null) {
    const v = handles[active] as number;
    const field = OFFSET_FIELD[active % 3] as Field;
    cross = { x: handleX(Math.floor(active / 3), field), y: clampY(scale.y(v)), value: v };
  } else if (hover !== null) {
    cross = { x: hover.x, y: hover.y, value: scale.value(hover.y) };
  }

  return (
    <div className="draw split">
      <section className="card split-main" aria-label="Draw chart">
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
          className="chart drawable"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          role="group"
          aria-label={
            withHistory
              ? "Draw the next 3 candles, to the right of the recent real candles. Drag the handles, or focus one and use the arrow keys."
              : "Draw the next 3 candles. Drag the handles, or focus one and use the arrow keys."
          }
          onPointerMove={onHover}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <clipPath id={CLIP_ID}>
              <rect x={PLOT_LEFT} y={PLOT_TOP} width={frame.plotRight - PLOT_LEFT} height={PLOT_H} />
            </clipPath>
          </defs>
          <PriceScale scale={scale} ticks={ticks} x0={PLOT_LEFT} x1={frame.plotRight} labelX={frame.priceLabelX} />

          {/* how far the handles can go, when that is inside the shown range (dotted) */}
          {[bound, -bound]
            .filter((v) => v >= range.lo && v <= range.hi)
            .map((v) => (
              <line key={v} className="leader limit" data-limit={v} x1={PLOT_LEFT} x2={frame.plotRight} y1={scale.y(v)} y2={scale.y(v)} />
            ))}

          {/* time axis (UTC close time of the candle) under the history, and +5m/+10m/+15m under the drawable candles */}
          <TimeAxis pastTicks={pastTicks} cols={cols} slots={slots} candleSec={meta?.candleSec} />

          {withHistory ? <HistoryLayer shapes={shapes} cols={cols} scale={scale} /> : null}

          <g clipPath={`url(#${CLIP_ID})`}>

            {path.map((c, i) => {
              const open = i === 0 ? 0 : (path[i - 1] as { close: number }).close;
              return (
                <g key={i} data-testid={`candle-${i + 1}`}>
                  <CandleMark scale={scale} cx={slots[i] as number} w={Math.min(BODY_W, frame.hit)} open={open} close={c.close} high={c.high} low={c.low} variant="mine" />
                </g>
              );
            })}
          </g>
          {[0, 1, 2].map((i) => (
            <text key={i} className="axis" x={slots[i] as number} y={NOTE_Y} textAnchor="middle">
              {fullNames ? `Candle ${i + 1}` : `C${i + 1}`}
            </text>
          ))}

          {cross !== null ? <Crosshair x={cross.x} y={cross.y} value={cross.value} plotRight={frame.plotRight} priceLabelX={frame.priceLabelX} /> : null}

          {[0, 1, 2].flatMap((candle) =>
            FIELDS.map((field) => {
              const index = handleIndex(candle, field);
              const value = handles[index] as number;
              const cx = handleX(candle, field);
              const cy = clampY(scale.y(value));
              return (
                <g key={index}>
                  {/* the visible mark: circle = close, up triangle = high, down triangle = low */}
                  {field === "close" ? (
                    <circle className="mark h-close" cx={cx} cy={cy} r={6.5} />
                  ) : (
                    <polygon className={`mark h-${field}`} points={markPoints(field, cx, cy)} />
                  )}
                  {/* the draggable, focusable target: a column `hit` wide (at least 24 px at the rendered width) that
                      no sibling handle's column overlaps */}
                  <rect
                    className={`handle h-${field}${active === index ? " active" : ""}`}
                    data-handle={index}
                    x={cx - frame.hit / 2}
                    y={cy - hitH / 2}
                    width={frame.hit}
                    height={hitH}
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
                      const p = toSvg(e);
                      // keep the distance between the finger and the handle: the value does not jump on the first move
                      grab.current = p === null ? 0 : cy - p.y;
                      setActive(index);
                      setHover(null);
                      // The range stays put for the whole drag: one finger position is one value.
                      setFrozen(range);
                    }}
                    onPointerMove={(e) => {
                      if (active !== index) return;
                      const p = toSvg(e);
                      if (p !== null) setValue(index, scale.valueFree(p.y + grab.current));
                    }}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    onKeyDown={(e) => onKey(index, e)}
                  />
                </g>
              );
            }),
          )}
        </svg>

        <ul className="legend handle-legend" aria-label="Handles">
          <li>
            <span className="glyph" aria-hidden="true">
              ●
            </span>{" "}
            close
          </li>
          <li>
            <span className="glyph" aria-hidden="true">
              ▲
            </span>{" "}
            high
          </li>
          <li>
            <span className="glyph" aria-hidden="true">
              ▼
            </span>{" "}
            low
          </li>
          <li>dashed line: flat baseline (P0)</li>
        </ul>

        <details className="how">
          <summary>How this works</summary>
          <p className="hint">
            Values are percent moves relative to P0 ({BP_NOTE}; a keyboard step is 0.01%); the dashed line is the flat baseline, where the price stays at P0. A high can not go below the candle&apos;s open or close, a low can not
            go above them; moving a close widens the wicks that depend on it. The scale on the right is fitted to the candles shown and
            stays put while you drag; drag past the edge of the chart to go further.
            {withHistory ? " The candles on the left are the recent real ones (percent moves relative to P0, no prices); your 3 candles continue to the right of the now line." : ""}
            {` Handles stop at ±${formatPercent(bound, { showPlus: false })}${[bound, -bound].some((v) => v >= range.lo && v <= range.hi) ? " (the dotted lines)" : ""}.`}
          </p>
        </details>
        {!withHistory ? (
          <p className="muted" data-testid="history-note">
            {history?.status === "loading" ? "Loading price history..." : "Price history unavailable for this round."}
          </p>
        ) : null}
      </section>

      <div className="card split-side">
        {asideTop}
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
        {preview !== null ? (
          <p className="muted" data-testid="baseline-score">
            Match with the flat baseline: {preview} / 100. This only compares your drawing with a flat line; it is not your
            result.
          </p>
        ) : null}
        {asideBottom}
      </div>
    </div>
  );
}
