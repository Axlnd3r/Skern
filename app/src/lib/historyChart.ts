// Pure geometry and range logic for the price history shown left of the drawable candles. Display only:
// nothing here touches a handle value, a path or a score. Everything is an integer in bp relative to P0.
//
// The drawable handle bounds stay `boundsForT(T)` (in `@/lib/path`); only the DISPLAYED y range grows so that a
// history move larger than the tolerance is not clipped.

import { boundsForT } from "./path";
import type { HistoryCandle } from "./roundContext";

const INT32_MAX = 2147483647;

/** History candles shown: fewer on a narrow phone, where each candle gets about twice the width. */
export function historyCount(narrow: boolean): number {
  return narrow ? 6 : 12;
}

/**
 * Half-range of the displayed y axis in bp (the axis is symmetric around P0): at least the drawing bound, and
 * big enough for every close/high/low of the history plus a 10% margin so nothing touches the frame.
 */
export function displayBound(T: number, history: readonly HistoryCandle[]): number {
  const draw = boundsForT(T);
  let needed = 0;
  for (const c of history) {
    for (const v of [c.close, c.high, c.low]) {
      if (Number.isFinite(v)) needed = Math.max(needed, Math.abs(v));
    }
  }
  if (needed <= draw) return draw;
  const padded = needed + Math.floor(needed / 10) + 1;
  return Math.min(INT32_MAX, Math.max(draw, padded));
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

/** The chart svg is VIEW_W x VIEW_H units; PAD keeps handles and candles at the range limits fully inside it. Shared by the draw and result charts. */
export const VIEW_W = 520;
export const VIEW_H = 320;
export const PAD = 16;
/** Left edge of the axis labels and the baseline. */
export const LEFT_X = 20;
/** Slot centers (the 3 candles to draw or compare) when the history is shown on the left. */
export const SLOT_X_HISTORY = [312, 394, 476] as const;

/** x geometry (svg units) of the history zone, which ends at the "now" divider. */
export const HISTORY_LEFT = 86;
export const HISTORY_RIGHT = 216;
export const DIVIDER_X = 224;
const MAX_PITCH = 26;

export type HistoryColumns = { xs: number[]; pitch: number; bodyW: number; left: number; dividerX: number };

/** Evenly spaced candle centers, oldest first, the newest just left of the divider. */
export function historyColumns(count: number): HistoryColumns {
  const n = Math.max(0, Math.floor(count));
  const pitch = Math.min(MAX_PITCH, Math.floor((HISTORY_RIGHT - HISTORY_LEFT) / Math.max(1, n)));
  const bodyW = Math.max(3, Math.min(14, Math.floor(pitch * 0.6)));
  const xs = Array.from({ length: n }, (_, k) => HISTORY_RIGHT - Math.floor(pitch / 2) - (n - 1 - k) * pitch);
  return { xs, pitch, bodyW, left: HISTORY_LEFT, dividerX: DIVIDER_X };
}

/** The shapes of the newest candles that fit. Opens are taken from the whole history, so only the oldest candle of it lacks one. */
export function visibleShapes(history: readonly HistoryCandle[], narrow: boolean): HistoryShape[] {
  return historyShapes(history).slice(-historyCount(narrow));
}
