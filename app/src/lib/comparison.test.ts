import { describe, expect, it } from "vitest";
import { score, type Path } from "../../../shared/score";
import type { MarketData } from "./market";
import type { EntryRead } from "./near";
import {
  SCORE_HOW,
  bestCandleLine,
  buildInsights,
  buildScoreboard,
  candleInsights,
  closerLines,
  deriveOwn,
  marketOutcome,
  ownReason,
  realFromPath,
  rewardLine,
  type OwnState,
} from "./comparison";

const T = 100;
const REAL: Path = [
  { close: 40, high: 70, low: -5 },
  { close: 10, high: 50, low: 0 },
  { close: 60, high: 85, low: 5 },
];
// candle 1: close 50 (10 off, up like the real one); candle 2 goes down while the real one went down too; candle 3: flat
const MINE: Path = [
  { close: 50, high: 80, low: -10 },
  { close: 5, high: 50, low: 0 },
  { close: 5, high: 20, low: 5 },
];
const ENTRY: EntryRead = { kind: 1, revealed: true, path: MINE };
const SCORES = { human: 85, agent: 90, humanPresent: true, agentPresent: true };

const own = (): OwnState => deriveOwn({ connected: true, entry: ENTRY, real: REAL, T });

describe("deriveOwn: the on-chain entry only", () => {
  it("scores a revealed human entry with the shared score() and keeps its path", () => {
    const o = own();
    expect(o.state).toBe("ready");
    if (o.state === "ready") {
      expect(o.score).toBe(score(MINE, REAL, T));
      expect(o.path).toBe(MINE);
    }
  });
  it("gives no score without a wallet, entry, reveal, or for an agent entry", () => {
    expect(deriveOwn({ connected: false, entry: ENTRY, real: REAL, T }).state).toBe("no-wallet");
    expect(deriveOwn({ connected: true, entry: undefined, real: REAL, T }).state).toBe("loading");
    expect(deriveOwn({ connected: true, entry: null, real: REAL, T }).state).toBe("error");
    expect(deriveOwn({ connected: true, entry: { ...ENTRY, kind: 0 }, real: REAL, T }).state).toBe("no-entry");
    expect(deriveOwn({ connected: true, entry: { ...ENTRY, revealed: false }, real: REAL, T }).state).toBe("unrevealed");
    expect(deriveOwn({ connected: true, entry: { ...ENTRY, kind: 2 }, real: REAL, T }).state).toBe("agent-entry");
  });
  it("every non-ready state has a short reason", () => {
    for (const s of ["no-wallet", "loading", "error", "no-entry", "unrevealed", "agent-entry"] as const) expect(ownReason(s).length).toBeGreaterThan(3);
  });
});

describe("realFromPath", () => {
  it("chains the opens: open_1 = 0, open_i = close_(i-1), all complete", () => {
    const r = realFromPath(REAL);
    expect(r.candles.map((c) => c.open)).toEqual([0, 40, 10]);
    expect(r.candles.map((c) => c.close)).toEqual([40, 10, 60]);
    expect(r.candles.every((c) => c.complete)).toBe(true);
  });
});

const mkt = (over: Partial<MarketData> = {}): MarketData => ({
  status: 2,
  pools: { human: 10n, agent: 10n },
  stake: { human: 0n, agent: 0n },
  claimed: false,
  reveals: { human: 3n, agent: 3n },
  consensus: { human: { path: null, ready: true }, agent: { path: null, ready: true } },
  balance: 0n,
  cap: 200n,
  minReveals: 3n,
  scores: SCORES,
  ...over,
});

describe("marketOutcome comes from GapMarket's own status, never from the scores alone", () => {
  const S = { human: 70, agent: 60, humanPresent: true, agentPresent: true };
  it("resolved: the higher stored consensus score is the winner", () => {
    const w = marketOutcome({ market: mkt({ scores: S }), scores: S });
    expect(w.kind).toBe("human");
    expect(w.text).toBe("Market winner: Human consensus (70 to 60).");
    expect(marketOutcome({ market: mkt({ scores: { ...S, human: 50 } }), scores: S }).kind).toBe("agent");
  });
  it("human 70 / agent 60 with both sides present but only 2 human reveals: the contract cancels, the app says refund (not human)", () => {
    const w = marketOutcome({ market: mkt({ status: 1, reveals: { human: 2n, agent: 3n }, scores: S }), scores: S });
    expect(w.kind).toBe("cancelled");
    expect(w.text).toMatch(/Market cancelled: refund/);
    expect(w.text).toMatch(/Quorum missing: each side needs at least 3 reveals/);
    expect(w.text).not.toMatch(/winner|Human consensus/i);
  });
  it("an empty Agent pool cancels the market too, with the one-sided reason", () => {
    const w = marketOutcome({ market: mkt({ status: 1, pools: { human: 10n, agent: 0n }, scores: S }), scores: S });
    expect(w.kind).toBe("cancelled");
    expect(w.text).toMatch(/One side received no bets/);
    expect(w.text).toMatch(/refunded in full/);
  });
  it("a tie refunds; an unreadable market and an open status say so instead of naming a winner", () => {
    expect(marketOutcome({ market: mkt({ status: 3, scores: { ...S, agent: 70 } }), scores: S })).toMatchObject({ kind: "tie" });
    expect(marketOutcome({ market: undefined, scores: S }).kind).toBe("none");
    expect(marketOutcome({ market: mkt({ status: 0 }), scores: S }).kind).toBe("none");
  });
  it("a resolved market without readable scores names no winner; it falls back to the consensus scores read elsewhere", () => {
    const noScores = mkt();
    delete noScores.scores;
    expect(marketOutcome({ market: noScores, scores: undefined }).kind).toBe("none");
    expect(marketOutcome({ market: noScores, scores: S }).kind).toBe("human");
  });
});

describe("rewardLine uses the contract rule (score - baseline) * REWARD_PER_POINT above the baseline", () => {
  const ready = (s: number): OwnState => ({ state: "ready", score: s, path: MINE });
  it("pays above the baseline", () => {
    const r = rewardLine({ own: ready(80), baseline: 60, rewardPerPoint: 5n });
    expect(r.kind).toBe("amount");
    expect(r.points).toBe(100n);
    expect(r.text).toContain("100 points");
  });
  it("says whether the reward was already claimed, and stays neutral when that is not known", () => {
    expect(rewardLine({ own: ready(80), baseline: 60, rewardPerPoint: 5n, claimed: true }).text).toMatch(/already claimed/);
    expect(rewardLine({ own: ready(80), baseline: 60, rewardPerPoint: 5n, claimed: false }).text).toMatch(/when you claim/);
    const neutral = rewardLine({ own: ready(80), baseline: 60, rewardPerPoint: 5n }).text;
    expect(neutral).not.toMatch(/already claimed/);
    expect(neutral).toMatch(/on claim/);
  });
  it("pays nothing at or below the baseline", () => {
    expect(rewardLine({ own: ready(60), baseline: 60, rewardPerPoint: 5n })).toMatchObject({ kind: "none", points: 0n });
    expect(rewardLine({ own: ready(10), baseline: 60, rewardPerPoint: 5n })).toMatchObject({ kind: "none", points: 0n });
  });
  it("is unknown without the contract numbers and none without a scored entry", () => {
    expect(rewardLine({ own: ready(80), baseline: undefined, rewardPerPoint: 5n }).kind).toBe("unknown");
    expect(rewardLine({ own: ready(80), baseline: 60, rewardPerPoint: undefined }).kind).toBe("unknown");
    expect(rewardLine({ own: { state: "unrevealed" }, baseline: 60, rewardPerPoint: 5n }).kind).toBe("none");
  });
});

describe("buildScoreboard", () => {
  it("lists you, both consensus scores and the baseline, taken from the stored values", () => {
    const o = own() as Extract<OwnState, { state: "ready" }>;
    const b = buildScoreboard({ own: o, scores: SCORES, baseline: 60, rewardPerPoint: 2n, market: mkt() });
    expect(b.rows.map((r) => [r.id, r.value])).toEqual([
      ["you", o.score],
      ["human", 85],
      ["agent", 90],
      ["baseline", 60],
    ]);
    expect(b.winner.kind).toBe("agent"); // SCORES: agent 90 over human 85
    expect(b.reward.points).toBe(o.score > 60 ? BigInt(o.score - 60) * 2n : 0n);
  });
  it("a side without reveals, a missing baseline or an unscored player show no number", () => {
    const b = buildScoreboard({ own: { state: "unrevealed" }, scores: { ...SCORES, humanPresent: false }, baseline: undefined, rewardPerPoint: undefined, market: mkt() });
    expect(b.rows.map((r) => r.value)).toEqual([null, null, 90, null]);
    expect(b.rows[0]?.note).toBe(ownReason("unrevealed"));
    expect(b.rows[1]?.note).toMatch(/no human reveals/);
    const none = buildScoreboard({ own: { state: "no-wallet" }, scores: undefined, baseline: 50, rewardPerPoint: undefined, market: undefined });
    expect(none.rows[1]?.note).toBe("not readable");
    expect(none.winner.kind).toBe("none");
  });
});

describe("candle insights (facts only)", () => {
  const c = candleInsights(MINE, REAL);
  it("close error and direction per candle, opens chained", () => {
    expect(c.map((x) => x.closeOff)).toEqual([10, 5, 55]);
    // candle 1: up vs up (right); candle 2: down (5-50) vs down (10-40): right; candle 3: mine 5 vs open 5 flat, real 60 vs 10 up: half right
    expect(c.map((x) => x.direction)).toEqual(["right", "right", "partly"]);
    expect(c[0]?.text).toBe("Candle 1: direction right, close off by 0.10%.");
    expect(c[2]?.text).toContain("half right");
    expect(c[2]?.text).toContain("close off by 0.55%");
  });
  it("opposite directions are wrong; two flat candles are right", () => {
    const real: Path = [{ close: 20, high: 30, low: 0 }, { close: 20, high: 20, low: 20 }, { close: 20, high: 20, low: 20 }];
    const mine: Path = [{ close: -20, high: 0, low: -30 }, { close: -20, high: -20, low: -20 }, { close: -20, high: -20, low: -20 }];
    const r = candleInsights(mine, real);
    expect(r.map((x) => x.direction)).toEqual(["wrong", "right", "right"]);
    expect(r[0]?.closeOff).toBe(40);
  });
  it("does not overflow on int32 extremes", () => {
    const hi: Path = [{ close: 2147483647, high: 2147483647, low: 0 }, { close: 2147483647, high: 2147483647, low: 2147483647 }, { close: 2147483647, high: 2147483647, low: 2147483647 }];
    const lo: Path = [{ close: -2147483648, high: 0, low: -2147483648 }, { close: -2147483648, high: -2147483648, low: -2147483648 }, { close: -2147483648, high: -2147483648, low: -2147483648 }];
    expect(candleInsights(hi, lo)[0]?.closeOff).toBe(4294967295);
  });
  it("names the best candle(s), or says all are equal", () => {
    expect(bestCandleLine(c)).toBe("Your best candle: candle 2 (close off by 0.05%).");
    const tie = candleInsights(
      [{ close: 10, high: 10, low: 0 }, { close: 10, high: 10, low: 10 }, { close: 50, high: 50, low: 10 }],
      [{ close: 15, high: 15, low: 0 }, { close: 15, high: 15, low: 15 }, { close: 0, high: 15, low: 0 }],
    );
    expect(bestCandleLine(tie)).toBe("Your best candle: candles 1 and 2 (close off by 0.05%).");
    const equal = candleInsights(REAL, REAL);
    expect(bestCandleLine(equal)).toContain("equally close");
    expect(bestCandleLine([])).toBeNull();
  });
});

describe("closerLines", () => {
  it("says who was closest and by how many points, and how you did against each consensus", () => {
    const lines = closerLines({ own: { state: "ready", score: 80, path: MINE }, scores: SCORES });
    expect(lines).toEqual([
      "The Agent consensus was closest to the real candles (90), 5 points ahead of the Human consensus (85).",
      "You were 5 points behind the Human consensus.",
      "You were 10 points behind the Agent consensus.",
    ]);
  });
  it("a win for you, singular points, and a tie at the top", () => {
    const win = closerLines({ own: { state: "ready", score: 91, path: MINE }, scores: SCORES });
    expect(win[0]).toBe("You were closest to the real candles (91), 1 point ahead of the Agent consensus (90).");
    expect(win).toContain("You beat the Agent consensus by 1 point.");
    const tie = closerLines({ own: { state: "ready", score: 90, path: MINE }, scores: SCORES });
    expect(tie[0]).toBe("You and Agent consensus tied for closest to the real candles at 90.");
    expect(tie).toContain("You matched the Agent consensus exactly (90).");
  });
  it("without you it compares the consensus paths; with one participant it says nothing about rank", () => {
    expect(closerLines({ own: { state: "no-wallet" }, scores: SCORES })).toEqual([
      "The Agent consensus was closest to the real candles (90), 5 points ahead of the Human consensus (85).",
    ]);
    expect(closerLines({ own: { state: "no-wallet" }, scores: { ...SCORES, humanPresent: false } })).toEqual([]);
    expect(closerLines({ own: { state: "no-wallet" }, scores: undefined })).toEqual([]);
  });
});

describe("buildInsights", () => {
  it("has per-candle lines only for a scored path and always the one-line score explanation", () => {
    const withOwn = buildInsights({ own: own(), real: REAL, scores: SCORES });
    expect(withOwn.candles).toHaveLength(3);
    expect(withOwn.best).not.toBeNull();
    const without = buildInsights({ own: { state: "unrevealed" }, real: REAL, scores: SCORES });
    expect(without.candles).toEqual([]);
    expect(without.best).toBeNull();
    for (const i of [withOwn, without]) expect(i.how).toBe(SCORE_HOW);
    expect(SCORE_HOW).toMatch(/close \(50%\).*range \(20%\).*direction \(30%\)/);
  });
  it("adds no scoring formula: the module only calls shared score through deriveMyResult", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "comparison.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(src).not.toMatch(/\*\s*10000|\*\s*100\b|5\s*\*\s*C|\bscore\(/);
  });
});
