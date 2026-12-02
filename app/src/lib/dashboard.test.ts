import { describe, expect, it } from "vitest";
import deployed from "../../../shared/addresses.json";
import type { Path } from "../../../shared/score";
import {
  avgText,
  cardChips,
  cardState,
  HOUSE_AGENT_NAMES,
  dashboardStats,
  leaderRowView,
  MINI_LABEL_X,
  MINI_PLOT_LEFT,
  miniGeometry,
  miniModel,
  resolveRoundParam,
  revealHref,
  statTiles,
} from "./dashboard";
import { HOUSE_AGENTS } from "./disclaimer";
import { formatPercent } from "./percent";
import { simulatedRounds, type RoundSummary } from "./history";

const REAL: Path = [
  { close: 20, high: 30, low: -5 },
  { close: 40, high: 50, low: 10 },
  { close: 30, high: 45, low: 20 },
];
const AGENT: Path = [
  { close: 15, high: 25, low: 0 },
  { close: 35, high: 45, low: 10 },
  { close: 25, high: 40, low: 15 },
];
const HUMAN: Path = [
  { close: 10, high: 20, low: -10 },
  { close: 30, high: 40, low: 5 },
  { close: 20, high: 35, low: 10 },
];

function round(over: Partial<RoundSummary> & { id: bigint }): RoundSummary {
  return {
    ticker: "AAPL",
    T: 100,
    commitEnd: 1000n,
    revealEnd: 1100n,
    state: "settled",
    humanScore: 70,
    agentScore: 60,
    baseline: 20,
    reads: null,
    entries: [],
    reveals: { human: 3, agent: 3 },
    simulated: false,
    ...over,
  };
}

/** The shape of the chain today: settled, 3 house-agent reveals, no human reveal, so below quorum. */
const belowQuorum = (id: bigint, agentScore: number): RoundSummary =>
  round({
    id,
    humanScore: null,
    agentScore,
    reveals: { human: 0, agent: 3 },
    reads: { real: REAL, sourceHash: "0x00", human: null, agent: AGENT, scores: { human: 0, agent: agentScore, humanPresent: false, agentPresent: true }, baseline: 20 },
  });

describe("avgText", () => {
  it("formats an integer tenth-average without a float", () => {
    expect(avgText(625)).toBe("62.5");
    expect(avgText(0)).toBe("0.0");
    expect(avgText(1000)).toBe("100.0");
    expect(avgText(9)).toBe("0.9");
  });
});

describe("dashboardStats", () => {
  it("handles the on-chain state today: 2 settled rounds, 3 agent reveals each, no human reveal", () => {
    const s = dashboardStats([belowQuorum(1n, 62), belowQuorum(2n, 63)]);
    expect(s.opened).toBe(2);
    expect(s.settled).toBe(2);
    expect(s.humanReveals).toBe(0);
    expect(s.agentReveals).toBe(6);
    expect(s.decided).toEqual({ total: 0, human: 0, agent: 0, tie: 0 });
    expect(s.humanAvg).toBeNull();
    expect(s.agentAvg).toEqual({ rounds: 2, avg10: 625 });
  });

  it("averages a side only over rounds where that side reached the quorum", () => {
    const s = dashboardStats([
      round({ id: 1n, humanScore: 80, agentScore: 50, reveals: { human: 3, agent: 3 } }),
      round({ id: 2n, humanScore: 90, agentScore: 100, reveals: { human: 2, agent: 4 } }),
      round({ id: 3n, humanScore: 61, agentScore: 41, reveals: { human: 5, agent: 3 } }),
    ]);
    expect(s.humanAvg).toEqual({ rounds: 2, avg10: 705 }); // (80 + 61) / 2 = 70.5, round 2 has 2 human reveals
    expect(s.agentAvg).toEqual({ rounds: 3, avg10: 636 }); // (50 + 100 + 41) / 3 = 63.67 floors to 63.6
  });

  it("counts decided rounds, ties, and leaves void, open and below-quorum rounds out", () => {
    const s = dashboardStats([
      round({ id: 1n, humanScore: 80, agentScore: 60 }),
      round({ id: 2n, humanScore: 40, agentScore: 60 }),
      round({ id: 3n, humanScore: 50, agentScore: 50 }),
      round({ id: 4n, state: "void", humanScore: null, agentScore: null, reveals: null }),
      round({ id: 5n, state: "open", humanScore: null, agentScore: null, reveals: null }),
      round({ id: 6n, humanScore: 99, agentScore: 1, reveals: { human: 1, agent: 3 } }),
    ]);
    expect(s.opened).toBe(6);
    expect(s.settled).toBe(4);
    expect(s.decided).toEqual({ total: 2, human: 1, agent: 1, tie: 1 });
    expect(s.humanReveals).toBe(3 + 3 + 3 + 1);
  });

  it("is all zeros for no rounds", () => {
    const s = dashboardStats([]);
    expect([s.opened, s.settled, s.humanReveals, s.agentReveals, s.decided.total]).toEqual([0, 0, 0, 0, 0]);
    expect(s.humanAvg).toBeNull();
    expect(s.agentAvg).toBeNull();
  });
});

describe("statTiles", () => {
  it("says what is missing instead of showing a bare zero or a dash", () => {
    const tiles = Object.fromEntries(statTiles(dashboardStats([belowQuorum(1n, 62), belowQuorum(2n, 63)])).map((t) => [t.id, t]));
    expect(Object.keys(tiles)).toEqual(["opened", "settled", "humanReveals", "agentReveals", "decided", "humanAvg", "agentAvg"]);
    expect(tiles.opened?.value).toBe("2");
    expect(tiles.settled?.value).toBe("2");
    expect(tiles.humanReveals?.value).toBe("0");
    expect(tiles.humanReveals?.note).toMatch(/3 per round/);
    expect(tiles.agentReveals?.value).toBe("6");
    // both reveal tiles count settled rounds only, and say so
    expect(tiles.humanReveals?.note).toMatch(/settled/i);
    expect(tiles.agentReveals?.note).toMatch(/settled rounds only/i);
    expect(tiles.decided?.value).toBe("0");
    expect(tiles.decided?.note).toMatch(/3 reveals per side/);
    expect(tiles.humanAvg?.value).toBe("none yet");
    expect(tiles.humanAvg?.note).toMatch(/3 human reveals/);
    expect(tiles.agentAvg?.value).toBe("62.5");
    expect(tiles.agentAvg?.note).toMatch(/2 rounds/);
  });

  it("uses singular wording for one round and shows the win split", () => {
    const tiles = Object.fromEntries(statTiles(dashboardStats([round({ id: 1n, humanScore: 80, agentScore: 60 })])).map((t) => [t.id, t]));
    expect(tiles.opened?.note).not.toMatch(/rounds/);
    expect(tiles.decided?.value).toBe("1");
    expect(tiles.decided?.note).toMatch(/Human won 1, Agent won 0/);
    expect(tiles.humanAvg?.value).toBe("80.0");
    expect(tiles.humanAvg?.note).toMatch(/1 round\b/);
  });
});

describe("cardState", () => {
  it("labels a settled round below the quorum as not counted, with the reveal counts", () => {
    const s = cardState(belowQuorum(1n, 62));
    expect(s.kind).toBe("below-quorum");
    expect(s.counted).toBe(false);
    expect(s.label).toBe("Not counted");
    expect(s.detail).toBe("Below quorum: 0 human, 3 agent reveals; 3 needed per side.");
  });

  it("names the winner of a counted round, and a tie", () => {
    expect(cardState(round({ id: 1n, humanScore: 70, agentScore: 60 }))).toMatchObject({ kind: "human", counted: true, label: "Human ahead" });
    expect(cardState(round({ id: 1n, humanScore: 50, agentScore: 60 }))).toMatchObject({ kind: "agent", counted: true, label: "Agent ahead" });
    expect(cardState(round({ id: 1n, humanScore: 60, agentScore: 60 }))).toMatchObject({ kind: "tie", counted: true, label: "Tie, refund" });
  });

  it("a counted-quorum round whose consensus score is missing has no result", () => {
    const s = cardState(round({ id: 1n, humanScore: null, agentScore: 60 }));
    expect(s).toMatchObject({ kind: "no-result", counted: false, label: "Not counted" });
    expect(s.detail).toMatch(/consensus/i);
  });

  it("a settled round whose reveal counts failed to load says so, not that a side has no score", () => {
    const s = cardState(round({ id: 1n, humanScore: 70, agentScore: 60, reveals: null }));
    expect(s).toMatchObject({ kind: "no-result", counted: false, label: "Not counted" });
    expect(s.detail).toMatch(/reveal counts could not be read/i);
    expect(s.detail).not.toMatch(/no consensus score/i);
    // with counts but a missing score, the old wording still applies
    expect(cardState(round({ id: 2n, humanScore: null, agentScore: 60 })).detail).toMatch(/no consensus score/i);
  });

  it("void, open and unreadable rounds are not counted either", () => {
    expect(cardState(round({ id: 1n, state: "void", humanScore: null, agentScore: null, reveals: null }))).toMatchObject({ kind: "void", counted: false, label: "Not counted" });
    expect(cardState(round({ id: 1n, state: "void", humanScore: null, agentScore: null, reveals: null })).detail).toMatch(/void/i);
    expect(cardState(round({ id: 1n, state: "open", humanScore: null, agentScore: null, reveals: null }))).toMatchObject({ kind: "open", counted: false, label: "Not settled yet" });
    expect(cardState(round({ id: 1n, state: "unreadable", humanScore: null, agentScore: null, reveals: null }))).toMatchObject({ kind: "unreadable", counted: false, label: "Data unreadable" });
  });
});

describe("cardChips", () => {
  it("shows both consensus scores and the baseline, and says none for a missing side", () => {
    const chips = cardChips(belowQuorum(1n, 62));
    expect(chips.map((c) => c.text)).toEqual(["Human none", "Agent 62", "Flat baseline 20"]);
    expect(chips.map((c) => c.id)).toEqual(["human", "agent", "baseline"]);
  });

  it("has no chips for a round that did not settle", () => {
    expect(cardChips(round({ id: 1n, state: "open", humanScore: null, agentScore: null, reveals: null }))).toEqual([]);
    expect(cardChips(round({ id: 1n, state: "void", humanScore: null, agentScore: null, reveals: null }))).toEqual([]);
  });
});

describe("revealHref", () => {
  it("links a chain round to its result and a simulated round to nothing", () => {
    expect(revealHref(round({ id: 7n }))).toBe("/reveal?round=7");
    expect(revealHref(simulatedRounds()[0] as RoundSummary)).toBeNull();
  });
});

describe("resolveRoundParam", () => {
  it("falls back to the latest round without a parameter", () => {
    expect(resolveRoundParam(null, 5n)).toEqual({ id: 5n, requested: false, invalid: false });
    expect(resolveRoundParam(undefined, undefined)).toEqual({ id: undefined, requested: false, invalid: false });
  });

  it("opens a requested round that exists", () => {
    expect(resolveRoundParam("2", 5n)).toEqual({ id: 2n, requested: true, invalid: false });
    expect(resolveRoundParam("5", 5n)).toEqual({ id: 5n, requested: true, invalid: false });
  });

  it("refuses anything that is not a plain round id of an opened round", () => {
    for (const bad of ["0", "-1", "1.5", "abc", "", "1e3", "0x2", " 2", "6", "99999999999999999999999", "02"]) {
      expect(resolveRoundParam(bad, 5n), bad).toEqual({ id: 5n, requested: false, invalid: true });
    }
  });

  it("an unknown latest round never opens a requested one", () => {
    expect(resolveRoundParam("2", undefined)).toEqual({ id: undefined, requested: false, invalid: false });
  });
});

describe("miniModel and miniGeometry", () => {
  const settled = (): RoundSummary =>
    round({ id: 1n, reads: { real: REAL, sourceHash: "0x00", human: HUMAN, agent: AGENT, scores: { human: 70, agent: 60, humanPresent: true, agentPresent: true }, baseline: 20 } });

  it("exists only for a settled, readable round", () => {
    expect(miniModel(round({ id: 1n, state: "open" }))).toBeNull();
    expect(miniModel(round({ id: 1n }))).toBeNull(); // settled but no reads
    expect(miniModel(settled())).toMatchObject({ T: 100, real: REAL, human: HUMAN, agent: AGENT });
  });

  it("draws the real candles, the agent and the human consensus, three candles each", () => {
    const g = miniGeometry(miniModel(settled()) as NonNullable<ReturnType<typeof miniModel>>);
    expect(g.series.map((s) => s.id)).toEqual(["real", "agent", "human"]);
    for (const s of g.series) expect(s.candles).toHaveLength(3);
  });

  it("leaves out a side that has no consensus path", () => {
    const g = miniGeometry(miniModel(belowQuorum(1n, 62)) as NonNullable<ReturnType<typeof miniModel>>);
    expect(g.series.map((s) => s.id)).toEqual(["real", "agent"]);
  });

  it("puts higher moves higher on the chart, P0 on the middle line, and a rising candle up", () => {
    const g = miniGeometry(miniModel(settled()) as NonNullable<ReturnType<typeof miniModel>>);
    const real = g.series.find((s) => s.id === "real");
    const c1 = real?.candles[0];
    const c2 = real?.candles[1];
    expect(c1?.up).toBe(true); // 0 -> 20
    expect(c1?.wickTop).toBeLessThan(c1?.wickBottom ?? 0);
    expect(c1?.wickTop).toBeLessThan(g.zeroY);
    expect(c2?.bodyBottom).toBeLessThanOrEqual(c1?.bodyBottom ?? 0); // candle 2 opens at candle 1's close and rises
    // the range is fitted to the data, P0 is always inside it and its line sits at the matching pixel
    expect(g.range.lo).toBeLessThan(0);
    expect(g.range.hi).toBeGreaterThanOrEqual(40); // the highest close of the sample
    expect(g.zeroY).toBeGreaterThan(g.top);
    expect(g.zeroY).toBeLessThan(g.bottom);
    const real3 = real?.candles[2];
    expect(real3?.up).toBe(false); // 40 -> 30
  });

  it("keeps every pixel inside the plot, even for a move far beyond T", () => {
    const wild: Path = [
      { close: 5000, high: 6000, low: -100 },
      { close: -4000, high: 5000, low: -5000 },
      { close: 0, high: 10, low: -10 },
    ];
    const r = round({ id: 1n, reads: { real: wild, sourceHash: "0x00", human: null, agent: null, scores: { human: 0, agent: 0, humanPresent: false, agentPresent: false }, baseline: 0 } });
    const g = miniGeometry(miniModel(r) as NonNullable<ReturnType<typeof miniModel>>);
    for (const s of g.series) {
      for (const c of s.candles) {
        expect(c.wickTop).toBeGreaterThanOrEqual(g.top);
        expect(c.wickBottom).toBeLessThanOrEqual(g.bottom);
        expect(c.bodyBottom - c.bodyTop).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("is deterministic and uses integer pixels", () => {
    const m = miniModel(settled()) as NonNullable<ReturnType<typeof miniModel>>;
    expect(miniGeometry(m)).toEqual(miniGeometry(m));
    for (const s of miniGeometry(m).series) for (const c of s.candles) for (const v of [c.x, c.bodyTop, c.bodyBottom, c.wickTop, c.wickBottom]) expect(Number.isInteger(v)).toBe(true);
  });
});

describe("miniGeometry price scale", () => {
  const c = (v: number) => ({ close: v, high: v, low: v });
  const flat = (path: Path): ReturnType<typeof round> =>
    round({ id: 1n, reads: { real: path, sourceHash: "0x00", human: null, agent: null, scores: { human: 0, agent: 0, humanPresent: false, agentPresent: false }, baseline: 0 } });
  const geo = (path: Path) => miniGeometry(miniModel(flat(path)) as NonNullable<ReturnType<typeof miniModel>>);

  it("fits the range to the data with a 10% margin, asymmetric, and keeps at least 10 bp around P0", () => {
    const g = geo([c(300), c(300), c(300)]);
    expect(g.range).toEqual({ lo: -30, hi: 330 }); // data 0..300, a margin of 30 on both sides
    const calm = geo([c(1), c(0), c(-1)]);
    expect(calm.range).toEqual({ lo: -10, hi: 10 });
  });

  it("gives round percent ticks inside the range, with their pixel rows in order (higher value, higher up)", () => {
    const g = geo([c(300), c(300), c(300)]);
    expect(g.ticks.length).toBeGreaterThan(1);
    for (const t of g.ticks) {
      expect(t.value).toBeGreaterThanOrEqual(g.range.lo);
      expect(t.value).toBeLessThanOrEqual(g.range.hi);
      expect(Number.isInteger(t.y)).toBe(true);
    }
    for (let i = 1; i < g.ticks.length; i++) {
      expect((g.ticks[i] as { value: number }).value).toBeGreaterThan((g.ticks[i - 1] as { value: number }).value);
      expect((g.ticks[i] as { y: number }).y).toBeLessThan((g.ticks[i - 1] as { y: number }).y);
    }
    expect(g.ticks.find((t) => t.value === 0)?.y).toBe(g.zeroY);
  });

  it("the plot ends left of the widest price label (8 characters for a +100% move), and the 3 slots are spread over the plot", () => {
    const g = geo([c(10000), c(10000), c(10000)]);
    const chars = Math.max(...[g.range.lo, g.range.hi, ...g.ticks.map((t) => t.value)].map((v) => formatPercent(v).length));
    expect(chars).toBeGreaterThanOrEqual(8);
    expect(MINI_LABEL_X - chars * 0.6 * 13).toBeGreaterThanOrEqual(g.plotRight);
    const calm = geo([c(1), c(0), c(-1)]);
    expect(calm.plotRight).toBeGreaterThan(g.plotRight); // shorter labels, wider plot
    for (const gg of [g, calm]) {
      expect(gg.slots).toHaveLength(3);
      expect(gg.slots[0]).toBeGreaterThan(MINI_PLOT_LEFT);
      // the candles of a slot (series offset 22 + half a body of 8) stay inside the plot
      expect((gg.slots[2] as number) + 22 + 8).toBeLessThanOrEqual(gg.plotRight);
    }
  });
});

describe("leaderRowView", () => {
  const HOUSE = "0x06351E74b334e1052B241ed33D9042aB00E8850a";
  const HUMAN_ADDR = "0x00000000000000000000000000000000000000e5";

  it("labels a house agent by the published address list and shortens every address", () => {
    const house = leaderRowView({ who: HOUSE, kind: 2, house: true, rounds: 2, best: 70, sum: 120, avg10: 600 });
    expect(house).toMatchObject({ who: "0x0635...850a", side: "agent", house: true, avg: "60.0", fillPct: 60 });
    const human = leaderRowView({ who: HUMAN_ADDR, kind: 1, house: false, rounds: 1, best: 81, sum: 81, avg10: 810 });
    expect(human).toMatchObject({ who: "0x0000...00e5", side: "human", house: false, avg: "81.0", fillPct: 81 });
  });

  it("keeps the bar inside 0..100 whatever the data", () => {
    expect(leaderRowView({ who: HOUSE, kind: 2, house: true, rounds: 1, best: 100, sum: 100, avg10: 1000 }).fillPct).toBe(100);
    expect(leaderRowView({ who: HOUSE, kind: 2, house: true, rounds: 1, best: 0, sum: 0, avg10: 0 }).fillPct).toBe(0);
    expect(leaderRowView({ who: HOUSE, kind: 2, house: true, rounds: 1, best: 0, sum: 0, avg10: 5000 }).fillPct).toBe(100);
    expect(leaderRowView({ who: HOUSE, kind: 2, house: true, rounds: 1, best: 0, sum: 0, avg10: -3 }).fillPct).toBe(0);
  });
});

describe("HOUSE_AGENT_NAMES", () => {
  it("matches the houseAgents list in shared/addresses.json, name by name, in the same order", () => {
    const list = (deployed as { houseAgents: string[] }).houseAgents.map((a) => a.toLowerCase());
    expect(list).toHaveLength(HOUSE_AGENTS.length);
    expect(Object.keys(HOUSE_AGENT_NAMES)).toEqual(list);
    expect(Object.values(HOUSE_AGENT_NAMES)).toEqual([...HOUSE_AGENTS]);
  });

  it("names a house agent row case-insensitively and never a human or a non-house address", () => {
    const row = (who: string, kind: 1 | 2, house: boolean) => leaderRowView({ who, kind, house, rounds: 1, best: 1, sum: 1, avg10: 10 }).name;
    expect(row("0x06351E74b334e1052B241ed33D9042aB00E8850a", 2, true)).toBe("Momentum");
    expect(row("0x06351e74b334e1052b241ed33d9042ab00e8850a", 2, true)).toBe("Momentum");
    expect(row("0xd22E62945c21A12037c5890B6998ab0d35267862", 2, true)).toBe("Mean Reversion");
    expect(row("0x92881Ced4E598ee1b476A6066b41f7ac7213346e", 2, true)).toBe("News LLM");
    expect(row("0x06351E74b334e1052B241ed33D9042aB00E8850a", 2, false)).toBeNull(); // not on the published list
    expect(row("0x06351E74b334e1052B241ed33D9042aB00E8850a", 1, true)).toBeNull(); // a human row is never a house agent
    expect(row("0x00000000000000000000000000000000000000e5", 2, true)).toBeNull();
  });
});
