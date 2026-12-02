// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { score, type Path } from "../../../../shared/score";
import type { RevealReads } from "@/lib/reveal";
import type { Phase } from "@/lib/round";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REAL: Path = [
  { close: 3, high: 5, low: -2 },
  { close: 1, high: 4, low: -1 },
  { close: 5, high: 7, low: 0 },
];
const OWN: Path = [
  { close: 4, high: 6, low: -1 },
  { close: 2, high: 5, low: 0 },
  { close: 6, high: 8, low: 1 },
];
const READS: RevealReads = { real: REAL, sourceHash: "0x" + "ab".repeat(32), human: OWN, agent: REAL, scores: { human: 70, agent: 60, humanPresent: true, agentPresent: true }, baseline: 50 };

const state = vi.hoisted(() => ({
  phase: "settled" as string,
  market: { status: 2, reveals: { human: 3n, agent: 3n }, pools: { human: 10n, agent: 10n } } as { status: number; reveals: { human: bigint; agent: bigint }; pools: { human: bigint; agent: bigint } },
  playerCalls: [] as unknown[][],
  search: "",
  roundIds: [] as (bigint | undefined)[],
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => "/reveal",
}));

vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  useAccount: () => ({ address: "0x00000000000000000000000000000000000000aa", isConnected: true }),
}));
vi.mock("@/components/WalletButton", () => ({ WalletButton: () => null }));
vi.mock("@/components/ClaimPanel", () => ({ ArenaClaim: () => null, MarketClaim: () => null }));
vi.mock("@/components/RevealPlayer", () => ({ RevealPlayer: (p: { asideTop?: unknown }) => <div data-testid="reveal-player">{p.asideTop as never}</div> }));
vi.mock("@/lib/useReveal", () => ({
  useRevealReads: () => READS,
  useConsensusPaths: () => ({ human: OWN, agent: REAL }),
}));
vi.mock("@/lib/useMyEntry", () => ({ useMyEntry: () => ({ kind: 1, revealed: true, path: OWN }) }));
vi.mock("@/lib/useActions", () => ({
  useSaltLookup: () => ({ state: "none" }),
  usePlayer: (...args: unknown[]) => {
    state.playerCalls.push(args);
    return { reads: { rewardPerPoint: 2n, claimed: false } };
  },
}));
vi.mock("@/lib/useMarket", () => ({
  useMarketReads: (id: bigint | undefined) =>
    id === undefined
      ? { status: "loading", data: undefined, stale: false, refetch: () => undefined }
      : {
          status: "ready",
          stale: false,
          refetch: () => undefined,
          data: {
            status: state.market.status,
            pools: state.market.pools,
            stake: { human: 0n, agent: 0n },
            claimed: false,
            reveals: state.market.reveals,
            consensus: { human: { path: null, ready: true }, agent: { path: null, ready: true } },
            balance: 0n,
            cap: 200n,
            minReveals: 3n,
            scores: { human: 70, agent: 60, humanPresent: true, agentPresent: true },
          },
        },
}));
vi.mock("@/lib/useRoundContext", () => ({ useRoundContext: () => ({ status: "unavailable" }) }));
vi.mock("@/lib/useNarrowScreen", () => ({ useNarrowScreen: () => false }));
vi.mock("@/lib/useLive", () => ({
  useLive: () => ({
    status: "ready",
    live: {
      id: "1",
      ticker: "AAPL",
      mode: "replay",
      candleSec: 300,
      marketEnd: 0,
      candlesEnd: 900,
      asOf: 100,
      candles: [
        { open: 0, close: 3, high: 5, low: -2, complete: true },
        { open: 3, close: 1, high: 4, low: -1, complete: true },
        { open: 1, close: 5, high: 7, low: 0, complete: true },
      ],
    },
  }),
}));
vi.mock("@/lib/round", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/round")>();
  return {
    ...real,
    useLatestRoundId: () => ({ id: 3n, loading: false, unconfigured: false }),
    useRound: (id: bigint | undefined) => {
      state.roundIds.push(id);
      return {
      status: "ready",
      params: { ticker: "0x" + Buffer.from("AAPL").toString("hex").padEnd(64, "0"), p0: 1n, T: 9, commitEnd: 1n, revealEnd: 2n, marketEnd: 3n, candleSec: 300, settleDeadline: 99999n, entryStake: 10n },
      phase: state.phase as Phase,
      countdownSec: 0,
      closing: false,
      blockTime: 0n,
      };
    },
  };
});

import Reveal from "./page";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const q = (sel: string) => container.querySelector(sel);

describe("the reveal page keeps the result behind the gate", () => {
  it("settled: before 'Show my result' there is no live score, no real candle in a chart and no comparison table", () => {
    state.phase = "settled";
    act(() => root.render(<Reveal />));
    expect(container.textContent).toMatch(/Show my result/);
    expect(q("[data-testid=live-result]")).toBeNull();
    expect(q("[data-testid=live-score]")).toBeNull();
    expect(q("[data-live-score]")).toBeNull();
    expect(q('[data-series="real"]')).toBeNull();
    expect(q("[data-testid=live-facts]")).toBeNull();
    expect(container.textContent).not.toMatch(/final score/i);
    expect(q("[data-testid=result-comparison]")).toBeNull(); // the comparison is behind the gate too
  });

  it("settled: the replay label (from /live mode) is still shown", () => {
    state.phase = "settled";
    act(() => root.render(<Reveal />));
    expect(q("[data-testid=replay-label]")?.textContent).toMatch(/Replay: a past session shifted to now/);
  });

  it("play: the live result chart is shown", () => {
    state.phase = "play";
    act(() => root.render(<Reveal />));
    expect(q("[data-testid=live-result]")).not.toBeNull();
    expect(q('[data-series="real"]')).not.toBeNull();
    expect(q("[data-testid=live-score]")).not.toBeNull(); // 3 complete candles and a revealed path: provisional
    expect(q("[data-testid=replay-label]")).not.toBeNull();
  });

  it("when the phase flips from play to settled the live result unmounts", () => {
    state.phase = "play";
    act(() => root.render(<Reveal />));
    expect(q("[data-testid=live-result]")).not.toBeNull();
    state.phase = "settled";
    act(() => root.render(<Reveal />));
    expect(q("[data-testid=live-result]")).toBeNull();
    expect(q('[data-series="real"]')).toBeNull();
  });
});

describe("the round in the address (the dashboard links to it)", () => {
  const open = (search: string) => {
    state.phase = "settled";
    state.search = search;
    state.roundIds = [];
    act(() => root.render(<Reveal />));
  };
  afterEach(() => {
    state.search = "";
  });

  it("opens the latest round without a parameter", () => {
    open("");
    expect(new Set(state.roundIds)).toEqual(new Set([3n]));
    expect(q("[data-testid=earlier-round-note]")).toBeNull();
    expect(q("[data-testid=round-param-note]")).toBeNull();
  });

  it("opens an earlier opened round, says so and links back to the latest", () => {
    open("?round=2");
    expect(new Set(state.roundIds)).toEqual(new Set([2n]));
    expect(q("[data-testid=earlier-round-note]")?.textContent).toMatch(/earlier round \(#2\)/);
    expect(q("[data-testid=earlier-round-note] a")?.getAttribute("href")).toBe("/reveal");
    expect(container.textContent).toMatch(/round #2/);
  });

  it("the latest round asked for by number is not called earlier", () => {
    open("?round=3");
    expect(new Set(state.roundIds)).toEqual(new Set([3n]));
    expect(q("[data-testid=earlier-round-note]")).toBeNull();
  });

  it("falls back to the latest round, with a note, for anything that is not an opened round", () => {
    for (const bad of ["?round=9", "?round=0", "?round=abc", "?round=-1", "?round="]) {
      open(bad);
      expect(new Set(state.roundIds), bad).toEqual(new Set([3n]));
      expect(q("[data-testid=round-param-note]")?.textContent, bad).toMatch(/not an opened round/);
    }
  });
});

describe("the comparison after 'Show my result'", () => {
  beforeEach(() => {
    state.market = { status: 2, reveals: { human: 3n, agent: 3n }, pools: { human: 10n, agent: 10n } };
    state.playerCalls = [];
  });
  const show = () => {
    state.phase = "settled";
    act(() => root.render(<Reveal />));
    const b = Array.from(container.querySelectorAll("button")).find((x) => x.textContent === "Show my result") as HTMLButtonElement;
    act(() => b.click());
  };

  it("shows the real candles with your on-chain path and both consensus paths, and a scoreboard of stored values", () => {
    show();
    expect(q("[data-testid=result-comparison]")).not.toBeNull();
    expect(container.querySelectorAll('[data-testid=result-comparison] [data-series="real"]')).toHaveLength(3);
    for (const id of ["own", "human", "agent"]) expect(container.querySelectorAll(`[data-testid=result-comparison] [data-series="${id}"]`)).toHaveLength(3);
    const mine = score(OWN, REAL, 9);
    const rows = Object.fromEntries([...container.querySelectorAll("[data-testid=scoreboard] tr[data-row]")].map((r) => [r.getAttribute("data-row"), r.querySelector("[data-score]")?.getAttribute("data-score")]));
    expect(rows).toEqual({ you: String(mine), human: "70", agent: "60", baseline: "50" });
    expect(q("[data-testid=market-winner]")?.getAttribute("data-winner")).toBe("human");
    expect(q("[data-testid=reward]")?.textContent).toContain(mine > 50 ? `${(mine - 50) * 2} points` : "No reward");
    expect(q("[data-testid=insights]")?.textContent).toMatch(/Candle 1: direction/);
    expect(q("[data-testid=score-how]")?.textContent).toMatch(/50%.*20%.*30%/);
  });

  it("a legend entry hides and shows its series without moving the others", () => {
    show();
    const btn = (id: string) => q(`[data-testid=result-comparison] [data-toggle="${id}"]`) as HTMLButtonElement;
    const count = (id: string) => container.querySelectorAll(`[data-testid=result-comparison] [data-series="${id}"]`).length;
    expect(btn("agent").getAttribute("aria-pressed")).toBe("true");
    act(() => btn("agent").click());
    expect(count("agent")).toBe(0);
    expect(btn("agent").getAttribute("aria-pressed")).toBe("false");
    expect(count("human")).toBe(3);
    act(() => btn("real").click());
    expect(count("real")).toBe(0);
    act(() => btn("agent").click());
    act(() => btn("real").click());
    expect(count("agent")).toBe(3);
    expect(count("real")).toBe(3);
  });

  it("everything is percent, never bp", () => {
    show();
    expect(q("[data-testid=result-comparison]")?.textContent).not.toMatch(/\dbp\b|\bbp\b|basis point/i);
  });

  it("the market line follows GapMarket's status: human 70 / agent 60 with only 2 human reveals is a refund, not a Human win", () => {
    state.market = { status: 1, reveals: { human: 2n, agent: 3n }, pools: { human: 10n, agent: 10n } };
    show();
    const w = q("[data-testid=market-winner]");
    expect(w?.getAttribute("data-winner")).toBe("cancelled");
    expect(w?.textContent).toMatch(/Market cancelled: refund/);
    expect(w?.textContent).toMatch(/Quorum missing/);
    expect(w?.textContent).not.toMatch(/Market winner/);
  });

  it("an empty Agent pool is a refund with the one-sided reason", () => {
    state.market = { status: 1, reveals: { human: 3n, agent: 3n }, pools: { human: 10n, agent: 0n } };
    show();
    expect(q("[data-testid=market-winner]")?.getAttribute("data-winner")).toBe("cancelled");
    expect(q("[data-testid=market-winner]")?.textContent).toMatch(/One side received no bets/);
  });

  it("the reward line says the entry is not claimed yet when the claim flag reads false", () => {
    show();
    expect(q("[data-testid=reward]")?.textContent).not.toMatch(/already claimed/);
  });

  it("'Show my result' resets when the address changes from /reveal?round=2 to /reveal (another round)", () => {
    state.search = "?round=2";
    show();
    expect(q("[data-testid=result-comparison]")).not.toBeNull();
    expect(container.textContent).toMatch(/round #2/);
    state.search = "";
    act(() => root.render(<Reveal />));
    expect(container.textContent).toMatch(/round #3/);
    expect(q("[data-testid=result-comparison]")).toBeNull(); // the gate is closed again for the other round
    expect(container.textContent).toMatch(/Show my result/);
    state.search = "";
  });

  it("the player reads (polled) are switched on only once the round is settled", () => {
    state.phase = "play";
    state.playerCalls = [];
    act(() => root.render(<Reveal />));
    expect(state.playerCalls.length).toBeGreaterThan(0);
    for (const args of state.playerCalls) expect(args[1]).toBe(false);
    state.phase = "settled";
    state.playerCalls = [];
    act(() => root.render(<Reveal />));
    for (const args of state.playerCalls) expect(args[1]).toBe(true);
  });
});
