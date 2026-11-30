// Pure derivations for the settled result comparison (Task 26): the player's own on-chain score, the scoreboard,
// the market winner, the reward and the plain-word insights.
//
// Scoring is NOT implemented here. Every score is either a value the contract stored (the consensus scores and the
// baseline) or `score` from shared/score.ts applied to the player's REVEALED on-chain path and the on-chain real
// candles (via `deriveMyResult`); a path saved only in this browser is never used. Insights are comparisons of facts
// (which score is higher, which close was nearer, which way a candle moved); they invent no score of their own.

import type { Path } from "../../../shared/score";
import type { ConsensusScores } from "./chainData";
import type { LiveCandle } from "./live";
import { deriveMyResult, type EntryRead } from "./near";
import { viewOfData, winnerOf, type MarketData } from "./market";
import { formatPercent } from "./percent";
import { rewardFor } from "./player";
import type { RealCandles } from "./liveResult";

// ---- The player's own result (on chain only) ----

export type OwnState =
  | { state: "ready"; score: number; path: Path }
  | { state: "no-wallet" | "loading" | "error" | "no-entry" | "unrevealed" | "agent-entry" };

/** Own score and path from the wallet's on-chain entry: a revealed Human entry only. */
export function deriveOwn(i: { connected: boolean; entry: EntryRead | null | undefined; real: Path; T: number }): OwnState {
  const r = deriveMyResult(i);
  if (r.state !== "ready") return { state: r.state };
  if (!i.entry) return { state: "error" };
  return { state: "ready", score: r.score, path: i.entry.path };
}

/** Short cell text for a player without a score. */
export function ownReason(state: Exclude<OwnState["state"], "ready">): string {
  switch (state) {
    case "no-wallet":
      return "connect your wallet";
    case "loading":
      return "reading your entry...";
    case "error":
      return "could not read your entry";
    case "no-entry":
      return "no entry in this round";
    case "unrevealed":
      return "not revealed, no score";
    case "agent-entry":
      return "agent entry";
  }
}

/** The 3 real candles from the chain as chart candles (all complete): open_1 = 0, open_i = close_(i-1). */
export function realFromPath(real: Path): RealCandles {
  const candles: LiveCandle[] = real.map((c, i) => ({
    open: i === 0 ? 0 : (real[i - 1] as { close: number }).close,
    close: c.close,
    high: c.high,
    low: c.low,
    complete: true,
  }));
  return { source: "live", candles };
}

// ---- Scoreboard ----

export type ScoreRow = {
  id: "you" | "human" | "agent" | "baseline";
  label: string;
  /** Integer 0..100, or null when there is none (see `note`). */
  value: number | null;
  note: string;
};

export type Winner = { kind: "human" | "agent" | "tie" | "cancelled" | "none"; text: string };

/**
 * What the market did, taken from GapMarket's own status (`status(id)` via `viewOfData`), never re-derived from the
 * consensus scores: the contract cancels a market whose side had too few reveals or an empty pool even when both
 * scores exist. Only a `resolved` market has a winner (the higher stored consensus score); `tie` and `cancelled`
 * refund every stake, and the cancel reason text comes from `deriveMarket`.
 */
export function marketOutcome(i: { market: MarketData | undefined; scores: ConsensusScores | undefined }): Winner {
  if (i.market === undefined) return { kind: "none", text: "The market result could not be read from the chain." };
  const view = viewOfData("settled", i.market);
  if (view.state === "cancelled") return { kind: "cancelled", text: `${view.headline}. ${view.detail}` };
  if (view.state === "tie") return { kind: "tie", text: `${view.headline}. ${view.detail}` };
  if (view.state === "resolved") {
    const scores = i.market.scores ?? i.scores;
    const side = winnerOf(scores);
    if (side === undefined || scores === undefined) return { kind: "none", text: "The market is resolved, but its scores could not be read here." };
    return side === "human"
      ? { kind: "human", text: `Market winner: Human consensus (${scores.human} to ${scores.agent}).` }
      : { kind: "agent", text: `Market winner: Agent consensus (${scores.agent} to ${scores.human}).` };
  }
  return { kind: "none", text: `${view.headline}. ${view.detail}` };
}

export type Reward = { kind: "amount" | "none" | "unknown"; points?: bigint; text: string };

/**
 * The reward the contract pays above the baseline: `(score - baseline) * REWARD_PER_POINT` (see `rewardFor`).
 * `claimed` is the entry's on-chain claim flag: true says it was paid, false that it is waiting, undefined (not read) stays neutral.
 */
export function rewardLine(i: {
  own: OwnState;
  baseline: number | undefined;
  rewardPerPoint: bigint | undefined;
  claimed?: boolean | undefined;
}): Reward {
  if (i.own.state !== "ready") return { kind: "none", text: "No reward: you have no scored entry in this round." };
  if (i.baseline === undefined || i.rewardPerPoint === undefined) {
    return { kind: "unknown", text: "Your reward could not be worked out here: see the claim section." };
  }
  const points = rewardFor(i.own.score, i.baseline, i.rewardPerPoint);
  if (points === 0n) return { kind: "none", points, text: "No reward: your score is not above the flat-path baseline. Your stake comes back." };
  const above = `${i.own.score - i.baseline} above the baseline`;
  const tail = i.claimed === true ? "already claimed with your stake." : i.claimed === false ? "paid with your stake when you claim." : "paid with your stake on claim.";
  return { kind: "amount", points, text: `Your reward: ${points.toString()} points (${above}), ${tail}` };
}

export type Scoreboard = { rows: ScoreRow[]; winner: Winner; reward: Reward };

export function buildScoreboard(i: {
  own: OwnState;
  scores: ConsensusScores | undefined;
  baseline: number | undefined;
  rewardPerPoint: bigint | undefined;
  claimed?: boolean | undefined;
  /** GapMarket's validated reads; undefined when not readable. */
  market: MarketData | undefined;
}): Scoreboard {
  const { own, scores } = i;
  const rows: ScoreRow[] = [
    own.state === "ready"
      ? { id: "you", label: "You", value: own.score, note: "your revealed path against the real candles" }
      : { id: "you", label: "You", value: null, note: ownReason(own.state) },
    scores?.humanPresent
      ? { id: "human", label: "Human consensus", value: scores.human, note: "the crowd's median path" }
      : { id: "human", label: "Human consensus", value: null, note: scores === undefined ? "not readable" : "no human reveals" },
    scores?.agentPresent
      ? { id: "agent", label: "Agent consensus", value: scores.agent, note: "median of the agents' paths" }
      : { id: "agent", label: "Agent consensus", value: null, note: scores === undefined ? "not readable" : "no agent reveals" },
    i.baseline !== undefined
      ? { id: "baseline", label: "Flat baseline", value: i.baseline, note: "a path that stays at P0; rewards need a score above it" }
      : { id: "baseline", label: "Flat baseline", value: null, note: "not readable" },
  ];
  return { rows, winner: marketOutcome({ market: i.market, scores }), reward: rewardLine({ own, baseline: i.baseline, rewardPerPoint: i.rewardPerPoint, claimed: i.claimed }) };
}

// ---- Insights, in plain words ----

export const SCORE_HOW =
  "How the score is made: each candle is scored on its close (50%), its high and low range (20%) and its direction (30%); the three candles are combined into a score from 0 to 100.";

const sign = (x: number): number => (x > 0 ? 1 : x < 0 ? -1 : 0);

export type CandleInsight = {
  n: number;
  /** "right": same direction (both flat counts); "partly": exactly one of the two candles was flat; "wrong": opposite directions. */
  direction: "right" | "partly" | "wrong";
  /** |your close - real close|, int bp (display it with formatPercent). */
  closeOff: number;
  text: string;
};

/** Per candle facts of the player's path against the real candles. Opens are implicit: open_1 = 0, open_i = close_(i-1). */
export function candleInsights(own: Path, real: Path): CandleInsight[] {
  return [0, 1, 2].map((i) => {
    const mine = own[i as 0 | 1 | 2];
    const theirs = real[i as 0 | 1 | 2];
    const myMove = sign(mine.close - (i === 0 ? 0 : own[(i - 1) as 0 | 1].close));
    const realMove = sign(theirs.close - (i === 0 ? 0 : real[(i - 1) as 0 | 1].close));
    const direction = myMove === realMove ? "right" : myMove === 0 || realMove === 0 ? "partly" : "wrong";
    const closeOff = Math.abs(mine.close - theirs.close);
    const dirText = direction === "right" ? "direction right" : direction === "partly" ? "direction half right (one of the two candles was flat)" : "direction wrong";
    return { n: i + 1, direction, closeOff, text: `Candle ${i + 1}: ${dirText}, close off by ${formatPercent(closeOff, { showPlus: false })}.` };
  });
}

/** The candle(s) with the smallest close error, as a sentence; null when the candles are all equally close. */
export function bestCandleLine(candles: readonly CandleInsight[]): string | null {
  if (candles.length === 0) return null;
  const min = Math.min(...candles.map((c) => c.closeOff));
  const best = candles.filter((c) => c.closeOff === min);
  if (best.length === candles.length) return `All ${candles.length} of your candles were equally close (close off by ${formatPercent(min, { showPlus: false })}).`;
  const names = best.map((c) => c.n).join(" and ");
  return `Your best candle: ${best.length === 1 ? "candle" : "candles"} ${names} (close off by ${formatPercent(min, { showPlus: false })}).`;
}

type Ranked = { name: string; value: number };

const pts = (n: number): string => (n === 1 ? "1 point" : `${n} points`);

/** Who was closest to the real candles and by how many points, from the scores that exist. */
export function closerLines(i: { own: OwnState; scores: ConsensusScores | undefined }): string[] {
  const ranked: Ranked[] = [];
  if (i.own.state === "ready") ranked.push({ name: "You", value: i.own.score });
  if (i.scores?.humanPresent) ranked.push({ name: "The Human consensus", value: i.scores.human });
  if (i.scores?.agentPresent) ranked.push({ name: "The Agent consensus", value: i.scores.agent });
  const lines: string[] = [];
  if (ranked.length >= 2) {
    const sorted = [...ranked].sort((a, b) => b.value - a.value);
    const [first, second] = sorted as [Ranked, Ranked];
    if (first.value === second.value) {
      const tied = sorted.filter((r) => r.value === first.value).map((r) => r.name.replace(/^The /, ""));
      lines.push(`${tied.join(" and ")} tied for closest to the real candles at ${first.value}.`);
    } else {
      lines.push(`${first.name} ${first.name === "You" ? "were" : "was"} closest to the real candles (${first.value}), ${pts(first.value - second.value)} ahead of ${second.name === "You" ? "you" : second.name.replace(/^The /, "the ")} (${second.value}).`);
    }
  }
  if (i.own.state === "ready") {
    for (const [key, name] of [["human", "Human"], ["agent", "Agent"]] as const) {
      if (!i.scores || !(key === "human" ? i.scores.humanPresent : i.scores.agentPresent)) continue;
      const other = key === "human" ? i.scores.human : i.scores.agent;
      const d = i.own.score - other;
      lines.push(d > 0 ? `You beat the ${name} consensus by ${pts(d)}.` : d < 0 ? `You were ${pts(-d)} behind the ${name} consensus.` : `You matched the ${name} consensus exactly (${other}).`);
    }
  }
  return lines;
}

export type Insights = {
  /** Who was closer, by how many points. */
  closer: string[];
  /** Per candle direction and close error; empty without a scored path of yours. */
  candles: CandleInsight[];
  best: string | null;
  how: string;
};

export function buildInsights(i: { own: OwnState; real: Path; scores: ConsensusScores | undefined }): Insights {
  const candles = i.own.state === "ready" ? candleInsights(i.own.path, i.real) : [];
  return { closer: closerLines({ own: i.own, scores: i.scores }), candles, best: bestCandleLine(candles), how: SCORE_HOW };
}
