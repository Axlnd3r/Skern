// Pure derivations for the dashboard visuals (Task 28): stat tiles, per-round card state and chips, the mini chart
// geometry, the leaderboard row view and the round id of the result link.
//
// Nothing here scores anything. Consensus scores and the baseline are the values the contract stored; every score of
// an entry was computed in `history.ts` with the shared `score` over the revealed on-chain path and the on-chain real
// candles. The averages below are display statistics over those integers (integer math: tenths are floored, no float).
// Pixel geometry (the only rounding, display only) uses `makeScale` (chartScale.ts) like the other charts.

import type { Candle, Path } from "../../../shared/score";
import { QUORUM_MIN_REVEALS, hasQuorum, outcomeOf, tally, type LeaderRow, type RoundSummary } from "./history";
import { HOUSE_AGENTS } from "./disclaimer";
import { formatPercent } from "./percent";
import { fitRange, makeScale, niceTicks, type Range } from "./chartScale";

// ---- Text helpers ----

/** 625 -> "62.5" (an average times 10, integer math only). */
export function avgText(avg10: number): string {
  return `${Math.floor(avg10 / 10)}.${avg10 % 10}`;
}

/** A wallet address as `0x1234...abcd`; anything that is not an address is returned as it is (a "sample-..." label). */
export function shortWho(who: string): string {
  return /^0x[0-9a-fA-F]{40}$/.test(who) ? `${who.slice(0, 6)}...${who.slice(-4)}` : who;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---- Stat tiles ----

export type SideAverage = { /** Rounds the average is taken over. */ rounds: number; /** Average score times 10, floored. */ avg10: number };

export type DashStats = {
  /** Rounds opened in the loaded range. */
  opened: number;
  settled: number;
  /** Reveals counted by the contract (`revealCount`) over the settled rounds. */
  humanReveals: number;
  agentReveals: number;
  /** `total` is the rounds with a winner (Human or Agent); ties are listed apart and are not wins. */
  decided: { total: number; human: number; agent: number; tie: number };
  /** Average consensus score of a side, over the settled rounds in which that side had at least the quorum of reveals. Null when there is none. */
  humanAvg: SideAverage | null;
  agentAvg: SideAverage | null;
};

function average(values: readonly number[]): SideAverage | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return { rounds: values.length, avg10: Math.floor((sum * 10) / values.length) };
}

export function dashboardStats(rounds: readonly RoundSummary[]): DashStats {
  const t = tally(rounds);
  let settled = 0;
  let humanReveals = 0;
  let agentReveals = 0;
  const human: number[] = [];
  const agent: number[] = [];
  for (const r of rounds) {
    if (r.state !== "settled") continue;
    settled += 1;
    if (r.reveals === null) continue;
    humanReveals += r.reveals.human;
    agentReveals += r.reveals.agent;
    if (r.humanScore !== null && r.reveals.human >= QUORUM_MIN_REVEALS) human.push(r.humanScore);
    if (r.agentScore !== null && r.reveals.agent >= QUORUM_MIN_REVEALS) agent.push(r.agentScore);
  }
  return {
    opened: rounds.length,
    settled,
    humanReveals,
    agentReveals,
    decided: { total: t.human + t.agent, human: t.human, agent: t.agent, tie: t.tie },
    humanAvg: average(human),
    agentAvg: average(agent),
  };
}

export type StatTile = { id: string; label: string; value: string; note: string };

/** The tiles in display order. A missing value says what is needed instead of showing a bare dash. */
export function statTiles(s: DashStats): StatTile[] {
  const avgTile = (id: string, label: string, side: "Human" | "Agent", a: SideAverage | null): StatTile =>
    a === null
      ? { id, label, value: "none yet", note: `Needs a round with ${QUORUM_MIN_REVEALS} ${side.toLowerCase()} reveals.` }
      : { id, label, value: avgText(a.avg10), note: `Over ${plural(a.rounds, "round", "rounds")}, each with ${QUORUM_MIN_REVEALS}+ ${side.toLowerCase()} reveals.` };
  return [
    { id: "opened", label: "Rounds opened", value: String(s.opened), note: "Read from Base Sepolia." },
    { id: "settled", label: "Settled", value: String(s.settled), note: s.opened === s.settled ? "All opened rounds are settled." : `${s.opened - s.settled} not settled (open or void).` },
    {
      id: "humanReveals",
      label: "Human reveals",
      value: String(s.humanReveals),
      note: s.humanReveals === 0 ? `No human has revealed in a settled round yet; a round needs ${QUORUM_MIN_REVEALS} per round to count.` : `Revealed entries in settled rounds only; ${QUORUM_MIN_REVEALS} per round are needed to count.`,
    },
    { id: "agentReveals", label: "Agent reveals", value: String(s.agentReveals), note: "House agents and any other agents, in settled rounds only." },
    {
      id: "decided",
      label: "Decided rounds",
      value: String(s.decided.total),
      note:
        s.decided.total === 0
          ? `None yet: a round counts with ${QUORUM_MIN_REVEALS} reveals per side.`
          : `Human won ${s.decided.human}, Agent won ${s.decided.agent}${s.decided.tie > 0 ? `, ${plural(s.decided.tie, "tie", "ties")}` : ""}.`,
    },
    avgTile("humanAvg", "Avg Human consensus", "Human", s.humanAvg),
    avgTile("agentAvg", "Avg Agent consensus", "Agent", s.agentAvg),
  ];
}

// ---- Per-round card ----

export type CardKind = "human" | "agent" | "tie" | "below-quorum" | "no-result" | "void" | "open" | "unreadable";

export type CardState = {
  kind: CardKind;
  /** True only for a round that enters the Human versus Agent result. */
  counted: boolean;
  label: string;
  detail: string;
};

/** What a round card says about the round. A round below the reveal quorum, void or unsettled is never given a winner. */
export function cardState(r: RoundSummary): CardState {
  if (r.state === "void") return { kind: "void", counted: false, label: "Not counted", detail: "Void: the round did not settle, so entries are refundable." };
  if (r.state === "open") return { kind: "open", counted: false, label: "Not settled yet", detail: "The real candles have not been posted yet." };
  if (r.state === "unreadable") return { kind: "unreadable", counted: false, label: "Data unreadable", detail: "Settled on chain, but the posted data did not validate, so no score is shown." };
  if (r.reveals !== null && !hasQuorum(r)) {
    return {
      kind: "below-quorum",
      counted: false,
      label: "Not counted",
      detail: `Below quorum: ${r.reveals.human} human, ${r.reveals.agent} agent reveals; ${QUORUM_MIN_REVEALS} needed per side.`,
    };
  }
  if (r.reveals === null) return { kind: "no-result", counted: false, label: "Not counted", detail: "Reveal counts could not be read, so there is no result." };
  const o = outcomeOf(r);
  if (o === "human") return { kind: "human", counted: true, label: "Human ahead", detail: "The Human consensus scored higher." };
  if (o === "agent") return { kind: "agent", counted: true, label: "Agent ahead", detail: "The Agent consensus scored higher." };
  if (o === "tie") return { kind: "tie", counted: true, label: "Tie, refund", detail: "Equal consensus scores: stakes are refunded." };
  return { kind: "no-result", counted: false, label: "Not counted", detail: "A side has no consensus score, so there is no result." };
}

export type Chip = { id: "human" | "agent" | "baseline"; text: string };

/** Score chips of a settled round: the stored consensus scores and the flat baseline. */
export function cardChips(r: RoundSummary): Chip[] {
  if (r.state !== "settled") return [];
  const chips: Chip[] = [
    { id: "human", text: `Human ${r.humanScore ?? "none"}` },
    { id: "agent", text: `Agent ${r.agentScore ?? "none"}` },
  ];
  if (r.baseline !== null) chips.push({ id: "baseline", text: `Flat baseline ${r.baseline}` });
  return chips;
}

/** The result page of a chain round. A simulated round has none. */
export function revealHref(r: RoundSummary): string | null {
  return r.simulated ? null : `/reveal?round=${r.id}`;
}

// ---- The `?round=` parameter of the result page ----

export type RoundChoice = { id: bigint | undefined; /** A valid earlier or latest round was asked for. */ requested: boolean; /** A parameter was given but is not the id of an opened round. */ invalid: boolean };

/**
 * The round the result page shows: the `round` query value when it is a plain positive integer of an opened round,
 * else the latest. The value comes from the URL (untrusted): anything but digits without a leading zero is refused,
 * and an id above the latest round does not exist. Before the latest id is known nothing is requested.
 */
export function resolveRoundParam(raw: string | null | undefined, latest: bigint | undefined): RoundChoice {
  if (raw === null || raw === undefined) return { id: latest, requested: false, invalid: false };
  if (!/^[1-9][0-9]{0,17}$/.test(raw)) return { id: latest, requested: false, invalid: true };
  if (latest === undefined) return { id: undefined, requested: false, invalid: false };
  const id = BigInt(raw);
  if (id > latest) return { id: latest, requested: false, invalid: true };
  return { id, requested: true, invalid: false };
}

// ---- Mini chart ----

export type MiniModel = { T: number; real: Path; human: Path | null; agent: Path | null };

/** The paths a card draws; null unless the round is settled and its reads validated. */
export function miniModel(r: RoundSummary): MiniModel | null {
  if (r.state !== "settled" || r.reads === null) return null;
  return { T: r.T, real: r.reads.real, human: r.reads.human, agent: r.reads.agent };
}

export const MINI_W = 300;
export const MINI_H = 176;
const MINI_TOP = 12;
const MINI_BOTTOM = 148;
/** The plot starts here; the price labels (percent) end at MINI_LABEL_X, the plot ends left of the widest of them. */
export const MINI_PLOT_LEFT = 6;
export const MINI_LABEL_X = MINI_W - 6;
/** The mini chart text size in svg units (globals.css `.chart.mini .axis`) and its average glyph width in em. */
const MINI_FONT = 13;
const MINI_OFFSET = { real: -22, agent: 0, human: 22 } as const;
export const MINI_BODY_W = 16;

export type MiniSeriesId = "real" | "agent" | "human";

export type MiniCandle = {
  /** Center x. */
  x: number;
  bodyTop: number;
  bodyBottom: number;
  wickTop: number;
  wickBottom: number;
  /** Close at or above the open (a flat candle counts as up). */
  up: boolean;
  /** int bp, relative to P0 (shown with `formatPercent`). */
  close: number;
};

/** Smallest half-range of the mini chart in bp (0.10%), so a flat round still has an axis. */
const MINI_MIN_RANGE = 10;

export type MiniGeometry = {
  top: number;
  bottom: number;
  zeroY: number;
  /** Right edge of the plot: the price labels sit to its right, in a gutter that fits the longest of them. */
  plotRight: number;
  /** The visible range in bp (fitted to the drawn data, P0 always inside). */
  range: Range;
  /** Round price-scale ticks: value in bp and its y pixel (an integer). */
  ticks: { value: number; y: number }[];
  slots: readonly number[];
  series: { id: MiniSeriesId; candles: MiniCandle[] }[];
};

/**
 * Pixel geometry for the three candles of the real path and of each consensus path that exists, in bp relative to P0
 * (`open_1 = 0`, `open_i = close_(i-1)`). The range is fitted to the drawn data with a 10 bp minimum around P0 (the
 * trading-chart way, not the round's drawing bound), so small moves stay readable on a small card. Display only.
 */
export function miniGeometry(m: MiniModel): MiniGeometry {
  const all: Candle[] = [...m.real, ...(m.agent ?? []), ...(m.human ?? [])];
  const range = fitRange(
    all.flatMap((c) => [c.close, c.high, c.low]),
    MINI_MIN_RANGE,
  );
  const scale = makeScale(range, MINI_TOP, MINI_BOTTOM - MINI_TOP);
  const y = (bp: number): number => Math.round(scale.y(bp));
  const ticks = niceTicks(range, 4);
  const chars = Math.max(...[range.lo, range.hi, ...ticks].map((v) => formatPercent(v).length));
  const plotRight = Math.floor(MINI_LABEL_X - Math.ceil(chars * 0.6 * MINI_FONT) - 6);
  // the 3 slots are spread over the plot
  const third = (plotRight - MINI_PLOT_LEFT) / 3;
  const slots = [0, 1, 2].map((i) => Math.round(MINI_PLOT_LEFT + third * (i + 0.5)));
  const draw = (id: MiniSeriesId, path: Path) => ({
    id,
    candles: path.map((c, i): MiniCandle => {
      const open = i === 0 ? 0 : (path[i - 1] as Candle).close;
      const yo = y(open);
      const yc = y(c.close);
      const bodyTop = Math.min(yo, yc);
      const hi = Math.max(c.high, open, c.close);
      const lo = Math.min(c.low, open, c.close);
      return {
        x: (slots[i] as number) + MINI_OFFSET[id],
        bodyTop,
        bodyBottom: Math.max(bodyTop + 2, Math.max(yo, yc)),
        wickTop: y(hi),
        wickBottom: y(lo),
        up: c.close >= open,
        close: c.close,
      };
    }),
  });
  return {
    top: MINI_TOP,
    bottom: MINI_BOTTOM,
    zeroY: y(0),
    plotRight,
    range,
    ticks: ticks.map((value) => ({ value, y: y(value) })),
    slots,
    series: [draw("real", m.real), ...(m.agent ? [draw("agent", m.agent)] : []), ...(m.human ? [draw("human", m.human)] : [])],
  };
}

// ---- Leaderboard row ----

export type LeaderRowView = {
  who: string;
  side: "human" | "agent";
  house: boolean;
  /** The house agent's name (Momentum, ...), only for an agent row on the published house list. */
  name: string | null;
  rounds: number;
  best: number;
  avg: string;
  /** Width of the score bar in whole percent, 0..100 (a score is 0..100, so it is the score itself). */
  fillPct: number;
};

/**
 * The house agents by address (lower case), in the order of `houseAgents` in shared/addresses.json (confirmed by the
 * house runner's logs). A test pins this to that file so the two cannot drift. A name is shown only for an address
 * the published house list contains (`LeaderRow.house`).
 */
export const HOUSE_AGENT_NAMES: Readonly<Record<string, (typeof HOUSE_AGENTS)[number]>> = {
  "0x06351e74b334e1052b241ed33d9042ab00e8850a": "Momentum",
  "0xd22e62945c21a12037c5890b6998ab0d35267862": "Mean Reversion",
  "0x92881ced4e598ee1b476a6066b41f7ac7213346e": "News LLM",
};

export function leaderRowView(row: LeaderRow): LeaderRowView {
  const pct = Math.floor(row.avg10 / 10);
  return {
    who: shortWho(row.who),
    side: row.kind === 1 ? "human" : "agent",
    house: row.house,
    name: row.house && row.kind === 2 ? (HOUSE_AGENT_NAMES[row.who.toLowerCase()] ?? null) : null,
    rounds: row.rounds,
    best: row.best,
    avg: avgText(row.avg10),
    fillPct: Math.max(0, Math.min(100, pct)),
  };
}
