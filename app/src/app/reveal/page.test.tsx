// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Path } from "../../../../shared/score";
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

const state = vi.hoisted(() => ({ phase: "settled" as string }));

vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  useAccount: () => ({ address: "0x00000000000000000000000000000000000000aa", isConnected: true }),
}));
vi.mock("@/components/WalletButton", () => ({ WalletButton: () => null }));
vi.mock("@/components/ClaimPanel", () => ({ ArenaClaim: () => null, MarketClaim: () => null }));
vi.mock("@/components/RevealPlayer", () => ({ RevealPlayer: () => <div data-testid="reveal-player" /> }));
vi.mock("@/lib/useReveal", () => ({
  useRevealReads: () => READS,
  useConsensusPaths: () => ({ human: OWN, agent: REAL }),
}));
vi.mock("@/lib/useMyEntry", () => ({ useMyEntry: () => ({ kind: 1, revealed: true, path: OWN }) }));
vi.mock("@/lib/useActions", () => ({ useSaltLookup: () => ({ state: "none" }) }));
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
    useLatestRoundId: () => ({ id: 1n, loading: false, unconfigured: false }),
    useRound: () => ({
      status: "ready",
      params: { ticker: "0x" + Buffer.from("AAPL").toString("hex").padEnd(64, "0"), p0: 1n, T: 9, commitEnd: 1n, revealEnd: 2n, marketEnd: 3n, candleSec: 300, settleDeadline: 99999n, entryStake: 10n },
      phase: state.phase as Phase,
      countdownSec: 0,
      closing: false,
      blockTime: 0n,
    }),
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
