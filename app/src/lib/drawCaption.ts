// Pure text and tick derivation for the draw chart's caption and time axis. Display only: nothing here touches a
// handle, a path or a score. Times are UTC and use integer math on unix seconds (no Date, so nothing depends on the
// browser's time zone). Without the keeper's optional timing fields the caption simply has no times.

export const REPLAY_NOTE = "Replay of a past session, shifted to now — a mechanism demo, not a live prediction.";

/** "HH:MM" (UTC) from unix seconds; null for anything that is not a non-negative safe integer. */
export function formatUtcHm(sec: number): string | null {
  if (!Number.isSafeInteger(sec) || sec < 0) return null;
  const inDay = sec % 86_400;
  const h = Math.floor(inDay / 3600);
  const m = Math.floor((inDay % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "5-minute" for whole minutes, "30-second" otherwise; null when the length is unknown or invalid. */
export function candleLength(candleSec: number | undefined): string | null {
  if (candleSec === undefined || !Number.isSafeInteger(candleSec) || candleSec <= 0) return null;
  return candleSec % 60 === 0 ? `${candleSec / 60}-minute` : `${candleSec}-second`;
}

/** "+5m", "+10m" (or "+30s") for the end of the n-th drawable candle (n = 1..3); null when the length is unknown. */
export function futureTickLabel(n: number, candleSec: number | undefined): string | null {
  if (candleSec === undefined || !Number.isSafeInteger(candleSec) || candleSec <= 0 || !Number.isSafeInteger(n) || n < 1) return null;
  const total = n * candleSec;
  return total % 60 === 0 ? `+${total / 60}m` : `+${total}s`;
}

export type CaptionInput = {
  /** Ticker from the chain (already sanitized by tickerLabel). */
  ticker?: string;
  candleSec?: number;
  /** Unix seconds: the end of the newest complete history candle (on the candle grid; not the P0 time). */
  historyEndTs?: number;
  /** How many history candles are drawn. */
  shown: number;
  mode?: "live" | "replay";
};

export type Caption = {
  /** "AAPL · 5-minute candles · last 12 candles up to now (13:05–14:05 UTC)", with the parts that are known. */
  title: string;
  /** Shown only for a replay. */
  replayNote: string | null;
  /** "Draw where you think the next three 5-minute candles will go." */
  instruction: string;
};

export function drawCaption(i: CaptionInput): Caption {
  const len = candleLength(i.candleSec);
  const parts: string[] = [];
  if (i.ticker) parts.push(i.ticker);
  if (len !== null) parts.push(`${len} candles`);
  const n = Math.max(0, Math.floor(i.shown));
  let last = `last ${n} candle${n === 1 ? "" : "s"} up to now`;
  if (i.candleSec !== undefined && len !== null && i.historyEndTs !== undefined) {
    const from = formatUtcHm(i.historyEndTs - n * i.candleSec);
    const to = formatUtcHm(i.historyEndTs);
    if (from !== null && to !== null) last += ` (${from}–${to} UTC)`;
  }
  parts.push(last);
  return {
    title: parts.join(" · "),
    replayNote: i.mode === "replay" ? REPLAY_NOTE : null,
    instruction: `Draw where you think the next three ${len !== null ? `${len} ` : ""}candles will go.`,
  };
}

/** Rough width of a tick label "HH:MM" in svg units: 5 characters at 0.6em, plus a gap. */
export function hmLabelWidth(fontSize: number): number {
  return Math.ceil(5 * 0.6 * fontSize) + 6;
}

/**
 * Every 3rd history candle gets a time label; when the candles are so tight that those labels would touch, the stride
 * grows in steps of 3 until they fit. `pitch` is the distance between candle centers, `labelWidth` the label's width.
 */
export function tickStride(pitch: number, labelWidth: number): number {
  const p = Math.max(1, pitch);
  let stride = 3;
  while (stride * p < labelWidth && stride < 60) stride += 3;
  return stride;
}

export type HistoryTick = { index: number; label: string };

/**
 * Time labels (close time of the candle, UTC) for the history candles, oldest first (`index` into that order). The
 * newest candle is always labeled, then every `stride`-th one going back. Empty without a valid length and end time.
 */
export function historyTicks(i: { historyEndTs?: number; candleSec?: number; count: number; stride: number }): HistoryTick[] {
  const { historyEndTs, candleSec, count, stride } = i;
  if (historyEndTs === undefined || candleSec === undefined || !Number.isSafeInteger(candleSec) || candleSec <= 0) return [];
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(stride) || stride < 1) return [];
  const out: HistoryTick[] = [];
  for (let k = 0; k < count; k++) {
    const back = count - 1 - k;
    if (back % stride !== 0) continue;
    const label = formatUtcHm(historyEndTs - back * candleSec);
    if (label !== null) out.push({ index: k, label });
  }
  return out;
}
