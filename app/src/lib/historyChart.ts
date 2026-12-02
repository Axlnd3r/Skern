// Pure geometry for the price history shown left of the drawable candles. Display only: nothing here touches a
// handle value, a path or a score. Everything is an integer in bp relative to P0.
//
// The drawable handle bounds stay `boundsForT(T)` (in `@/lib/path`); the DISPLAYED y range is fitted to the data
// (`fitRange` in `@/lib/chartScale`), so the two are independent.

import { formatPercent } from "./percent";
import type { HistoryCandle } from "./roundContext";

/** History candles shown: fewer on a narrow phone, where each candle gets about twice the width. */
export function historyCount(narrow: boolean): number {
  return narrow ? 6 : 12;
}

export type HistoryShape = {
  open: number;
  close: number;
  /** Wick top/bottom, widened to cover the open when the feed's rounding left a wick short of it. */
  high: number;
  low: number;
  /** Close at or above the open (a candle without an open counts as up, drawn as a thin line). */
  up: boolean;
  /** False for the oldest candle: the keeper sends no open for it, so it is drawn from its own close. */
  hasOpen: boolean;
};

/** Opens come from the previous close (`open_i = close_(i-1)`); the first candle has none. */
export function historyShapes(history: readonly HistoryCandle[]): HistoryShape[] {
  return history.map((c, i) => {
    const hasOpen = i > 0;
    const open = hasOpen ? (history[i - 1] as HistoryCandle).close : c.close;
    return {
      open,
      close: c.close,
      high: Math.max(c.high, open, c.close),
      low: Math.min(c.low, open, c.close),
      up: c.close >= open,
      hasOpen,
    };
  });
}

/**
 * Geometry of the draw and result charts, in svg units (the svg scales to its box; a 360 px phone shows it at about
 * 0.6). The plot is the area inside PLOT_LEFT..plotRight and PLOT_TOP..PLOT_BOTTOM; the price scale sits to the right of
 * it, in a gutter wide enough for the longest label (see `chartFrame`); the time axis is under it.
 */
export const VIEW_W = 520;
export const VIEW_H = 380;
export const PLOT_LEFT = 8;
export const PLOT_TOP = 14;
export const PLOT_BOTTOM = 330;
export const PLOT_H = PLOT_BOTTOM - PLOT_TOP;
/** Baselines of the two text rows under the plot: the time ticks, then the "Candle n" / "now" row. */
export const TIME_Y = PLOT_BOTTOM + 18;
export const NOTE_Y = PLOT_BOTTOM + 40;
/** The axis font in svg units (globals.css `.chart .axis`): 20 units is about 11.8 px on a 360 px phone. */
export const AXIS_FONT = 20;
/** Average glyph width of the body face in em, for sizing the price-label gutter. */
const GLYPH_EM = 0.6;
/** The tightest spacing of two neighbouring handles, in svg units (they never sit closer, whatever the screen). */
export const MIN_HIT = 22;
const MAX_PITCH = 26;
const GUTTER_PAD = 6;

/** The price labels are `formatPercent` strings; their width in svg units for the longest one (`maxChars` characters). */
export function labelWidth(maxChars: number): number {
  return Math.ceil(Math.max(1, maxChars) * GLYPH_EM * AXIS_FONT);
}

/**
 * The number of characters of the longest price label: every tick, the ends of the shown range, and any extra values the
 * crosshair can show (the drag bounds), so the gutter always holds them.
 */
export function maxLabelChars(range: { lo: number; hi: number }, ticks: readonly number[], extra: readonly number[] = []): number {
  let n = 0;
  for (const v of [range.lo, range.hi, ...ticks, ...extra]) n = Math.max(n, formatPercent(v).length);
  return n;
}

export type Frame = {
  /** Right edge of the plot; the price scale gutter is to its right. */
  plotRight: number;
  /** Right edge of the price labels (text-anchor end). */
  priceLabelX: number;
  /** Centers of the 3 candle slots. */
  slots: readonly [number, number, number];
  /** Distance between the centers of two slots. */
  pitch: number;
  /** Width of one handle column: the spacing of the 3 handles of a candle, and the width of each hit area. */
  hit: number;
  /** The "now" divider and the history zone to its left. */
  dividerX: number;
  histLeft: number;
  histRight: number;
};

/**
 * The horizontal layout of a chart: where the plot ends (the price gutter fits `maxChars`), the 3 candle slots and,
 * with history, the "now" divider and the history zone. `hit` is the width every handle column needs (the draw chart);
 * a slot is 3 columns wide, so no two handles' columns overlap. `minPitch` widens the slots for charts that put several
 * series side by side. Without history the slots are spread over the whole plot (and are never narrower than a slot).
 */
export function chartFrame(i: { maxChars: number; withHistory: boolean; hit?: number; minPitch?: number }): Frame {
  const gutter = labelWidth(i.maxChars);
  const priceLabelX = VIEW_W - GUTTER_PAD;
  const plotRight = priceLabelX - gutter - GUTTER_PAD;
  // 3 slots of 3 columns must fit in the plot; a chart too narrow for the wanted `hit` keeps the widest columns that fit
  const widest = Math.floor((plotRight - 4 - PLOT_LEFT) / 9);
  const hit = Math.max(MIN_HIT, Math.min(Math.ceil(i.hit ?? 0), widest));
  const pitch = Math.max(3 * hit, Math.ceil(i.minPitch ?? 0));
  const evenly = (plotRight - PLOT_LEFT) / 3;
  const spread = !i.withHistory && evenly >= pitch;
  const step = spread ? evenly : pitch;
  const last = spread ? plotRight - evenly / 2 : plotRight - 4 - pitch / 2;
  const slots = [last - 2 * step, last - step, last] as const;
  const dividerX = slots[0] - pitch / 2 - 4;
  return { plotRight, priceLabelX, slots, pitch: step, hit, dividerX, histLeft: PLOT_LEFT + 4, histRight: dividerX - 8 };
}

export type HistoryColumns = { xs: number[]; pitch: number; bodyW: number; left: number; dividerX: number };

/** Evenly spaced candle centers, oldest first, the newest just left of the divider (inside the frame's history zone). */
export function historyColumns(count: number, frame: Pick<Frame, "histLeft" | "histRight" | "dividerX">): HistoryColumns {
  const n = Math.max(0, Math.floor(count));
  const pitch = Math.max(2, Math.min(MAX_PITCH, Math.floor((frame.histRight - frame.histLeft) / Math.max(1, n))));
  const bodyW = Math.max(3, Math.min(18, Math.floor(pitch * 0.62)));
  const xs = Array.from({ length: n }, (_, k) => frame.histRight - Math.floor(pitch / 2) - (n - 1 - k) * pitch);
  return { xs, pitch, bodyW, left: frame.histLeft, dividerX: frame.dividerX };
}

/** The shapes of the newest candles that fit. Opens are taken from the whole history, so only the oldest candle of it lacks one. */
export function visibleShapes(history: readonly HistoryCandle[], narrow: boolean): HistoryShape[] {
  return historyShapes(history).slice(-historyCount(narrow));
}
