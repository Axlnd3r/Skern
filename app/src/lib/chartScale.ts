// Pure value <-> pixel scale for the candle charts, in the manner of a trading chart: the visible range is fitted to
// the data (not to a fixed +-bound), the price scale sits on the right at round percent ticks, and a pointer maps back
// to an integer bp value. Display only: nothing here touches a handle clamp, a path or a score. Values are int32 bp
// relative to P0; the only floating point is the pixel mapping (like `bpToY` in `path.ts`), and every value that
// leaves this module is an integer.

const INT32_MAX = 2147483647;
const INT32_MIN = -2147483648;

/** The visible value range, inclusive, in int bp. Always lo < 0 < hi (P0 is always in view). */
export type Range = { lo: number; hi: number };

function clampInt(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(INT32_MIN, Math.min(INT32_MAX, Math.round(v))) + 0;
}

/**
 * The range that shows `values` (every close, high and low of what is on the chart) and P0, with a margin of 10% of the
 * data span on both sides, never smaller than +-`minHalf` around P0 (so a calm chart still has room to draw in and a flat
 * one still has an axis). Non-finite values are ignored. Integers in, integers out, within int32.
 */
export function fitRange(values: readonly number[], minHalf: number): Range {
  const half = Math.max(1, clampInt(Number.isFinite(minHalf) ? minHalf : 1));
  let lo = 0;
  let hi = 0;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const pad = Math.max(1, Math.ceil((hi - lo) / 10));
  return {
    lo: clampInt(Math.min(-half, lo - pad)),
    hi: clampInt(Math.max(half, hi + pad)),
  };
}

/** Round steps in bp: 1, 2, 5, 10, 20, 50, ... that is 0.01%, 0.02%, 0.05%, 0.10%, 0.20%, 0.50%, ... */
export function niceStep(span: number, target = 5): number {
  const s = Math.max(1, Number.isFinite(span) ? span : 1);
  const t = Math.max(1, Math.floor(target));
  let mag = 1;
  for (;;) {
    for (const m of [1, 2, 5]) {
      const step = m * mag;
      if (s / step <= t) return step;
    }
    mag *= 10;
    if (mag > INT32_MAX) return INT32_MAX;
  }
}

/** Tick values (int bp) at round steps inside the range, ascending, at most about `target` of them. */
export function niceTicks(range: Range, target = 6): number[] {
  const step = niceStep(range.hi - range.lo, target);
  const out: number[] = [];
  for (let v = Math.ceil(range.lo / step) * step; v <= range.hi; v += step) out.push(v + 0);
  return out;
}

export type Scale = {
  range: Range;
  top: number;
  height: number;
  /** y (svg units, 0 = top of the svg) of a value. */
  y: (value: number) => number;
  /** The integer value at a y, clamped to the visible range. A non-finite y gives P0 (0). */
  value: (y: number) => number;
  /**
   * The integer value at a y on the same line, NOT clamped to the visible range (a drag that continues past the edge of
   * the plot keeps changing the value). Saturates at int32; a non-finite y gives P0 (0).
   */
  valueFree: (y: number) => number;
};

/** The vertical scale of a plot `height` tall whose top edge is at `top`, showing `range`. */
export function makeScale(range: Range, top: number, height: number): Scale {
  const span = range.hi - range.lo;
  const free = (y: number): number => {
    if (!Number.isFinite(y) || !(height > 0)) return 0;
    return clampInt(range.hi - ((y - top) / height) * span);
  };
  return {
    range,
    top,
    height,
    y: (value) => top + ((range.hi - value) / span) * height,
    value: (y) => {
      const v = free(y);
      return Math.max(range.lo, Math.min(range.hi, v)) + 0;
    },
    valueFree: free,
  };
}
