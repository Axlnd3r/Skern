// What the draw screen's countdown next to the chart says. The seconds come from `useRound` (`countdownSec`, derived
// from the latest block time) and are formatted with `formatCountdown`: there is no second clock here.

import { formatCountdown, type Phase } from "./round";

/** Below this many seconds the countdown turns to the warning style. */
export const WARN_BELOW_SEC = 20;

export type PhaseClockView = {
  /** "Commit closes in" / "Reveal closes in". */
  label: string;
  /** "0:42" (H:MM:SS from an hour up). */
  text: string;
  warn: boolean;
};

/** Only the commit and reveal phases have a clock next to the chart; anything else (or no reading) has none. */
export function phaseClock(phase: Phase | undefined, countdownSec: number | undefined): PhaseClockView | null {
  if (phase !== "commit" && phase !== "reveal") return null;
  if (countdownSec === undefined || !Number.isFinite(countdownSec)) return null;
  return {
    label: phase === "commit" ? "Commit closes in" : "Reveal closes in",
    text: formatCountdown(countdownSec),
    warn: countdownSec < WARN_BELOW_SEC,
  };
}
