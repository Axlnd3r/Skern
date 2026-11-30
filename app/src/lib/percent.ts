// Display format for moves relative to P0. Everything the app stores, drags and scores is an int32 in basis points
// (bp); a PLAYER sees percent (100 bp = 1%). This is the one formatter: integer math only (BigInt), no float ever
// touches the number, and nothing here is used by the scoring path.

/**
 * int bp -> a percent string with two decimals: 45 -> "+0.45%", -22 -> "-0.22%", 0 -> "0.00%", 12345 -> "+123.45%".
 * `showPlus: false` drops the "+" of a positive value ("0.45%"), for ranges and limits. Zero never has a sign.
 * Anything that is not a safe integer (untrusted data) gives "n/a".
 */
export function formatPercent(bp: number, opts: { showPlus?: boolean } = {}): string {
  if (!Number.isSafeInteger(bp)) return "n/a";
  const n = BigInt(bp);
  if (n === 0n) return "0.00%";
  const neg = n < 0n;
  const a = neg ? -n : n;
  const body = `${a / 100n}.${(a % 100n).toString().padStart(2, "0")}%`;
  if (neg) return `-${body}`;
  return (opts.showPlus ?? true) ? `+${body}` : body;
}

/** The one-line unit note, for places where the 0.01% precision matters. */
export const BP_NOTE = "1% = 100 bp";
