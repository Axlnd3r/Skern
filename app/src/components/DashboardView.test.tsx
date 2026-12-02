import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Path } from "../../../shared/score";
import { simulatedRounds, type RoundSummary } from "@/lib/history";
import { DashboardView } from "./DashboardView";
import { ReplayPanel } from "./ReplayPanel";
import { TrendChart } from "./TrendChart";

const HOUSE = "0x00000000000000000000000000000000000000c3";
const OTHER = "0x00000000000000000000000000000000000000d4";

function chainRound(over: Partial<RoundSummary> & { id: bigint }): RoundSummary {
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

const view = (rounds: RoundSummary[], house = new Set<string>(), extra: { houseError?: string | null } = {}) =>
  renderToStaticMarkup(<DashboardView rounds={rounds} houseAgents={house} {...extra} />);

describe("DashboardView", () => {
  it("shows an honest empty state for no rounds, with no chart, no sample and no label", () => {
    const html = view([]);
    expect(html).toMatch(/no round has been opened/i);
    expect(html).not.toMatch(/data-simulated-tag/);
    expect(html).not.toMatch(/<svg/);
  });

  it("refuses to render simulated and chain rows together", () => {
    const html = view([chainRound({ id: 1n }), ...simulatedRounds()]);
    expect(html).toMatch(/mixed/i);
    expect(html).not.toMatch(/<table/);
  });

  it("labels house agents only by address, never as organic, and shows agents as agents", () => {
    const html = view(
      [
        chainRound({
          id: 1n,
          entries: [
            { who: HOUSE, kind: 2, score: 90 },
            { who: OTHER, kind: 2, score: 80 },
            { who: "0x00000000000000000000000000000000000000e5", kind: 1, score: 70 },
          ],
        }),
      ],
      new Set([HOUSE]),
    );
    const rows = html.split("<tr").filter((r) => r.includes("0x0000"));
    const houseRow = rows.find((r) => r.includes("0x0000...00c3")) ?? "";
    const otherRow = rows.find((r) => r.includes("0x0000...00d4")) ?? "";
    expect(houseRow).toContain(">house<");
    expect(houseRow).toContain("agent");
    expect(otherRow).toContain("agent");
    expect(otherRow).not.toContain(">house<");
  });

  it("says when no house list is published and shows a house list error", () => {
    const r = [chainRound({ id: 1n, entries: [{ who: OTHER, kind: 2, score: 80 }] })];
    expect(view(r)).toMatch(/not published yet/i);
    expect(view(r, new Set(), { houseError: "The house agent address list is invalid" })).toMatch(/house agent address list is invalid/);
  });

  it("shows the disclaimer-relevant honesty lines and never a raw price", () => {
    const html = view([chainRound({ id: 1n }), chainRound({ id: 2n, humanScore: 40, agentScore: 40 })]);
    expect(html).toMatch(/Tie \(refund\)/);
    expect(html).toMatch(/not counted/i);
    expect(html).not.toMatch(/\$\d/);
  });

  it("labels a below-quorum round, shows its scores, and leaves it out of the win rate", () => {
    const html = view([
      chainRound({ id: 1n, humanScore: 90, agentScore: 10, reveals: { human: 1, agent: 5 } }),
      chainRound({ id: 2n, humanScore: 60, agentScore: 40 }),
    ]);
    expect(html).toMatch(/Below quorum \(1 human, 5 agent reveals; 3 needed per side\), not counted/);
    expect(html.match(/Human higher/g)).toHaveLength(1); // only round 2 has an outcome
    expect(html).toMatch(/Human 100%/); // 1 decided round: round 2
    expect(html).toMatch(/Of 1 decided round/);
    expect(html).toMatch(/below the 3-reveal quorum/);
    expect(html).toContain(">90<"); // round 1 keeps its scores in the row
  });

  it("keeps void and unsettled rows out of the win rate and marks them", () => {
    const html = view([
      chainRound({ id: 1n, state: "void", humanScore: null, agentScore: null }),
      chainRound({ id: 2n, state: "open", humanScore: null, agentScore: null }),
    ]);
    expect(html).toMatch(/no decided round yet/i);
    expect(html).toMatch(/Void \(refundable\)/);
    expect(html).toMatch(/Not settled yet/);
  });
});

describe("TrendChart", () => {
  it("draws one labeled point per decided round with labeled axes", () => {
    const html = renderToStaticMarkup(
      <TrendChart
        rounds={[
          chainRound({ id: 1n, humanScore: 80, agentScore: 60 }),
          chainRound({ id: 2n, humanScore: 50, agentScore: 70 }),
          chainRound({ id: 3n, humanScore: 55, agentScore: 55 }),
          chainRound({ id: 4n, state: "void", humanScore: null, agentScore: null }),
        ]}
      />,
    );
    expect(html.match(/data-round="/g)).toHaveLength(3);
    expect(html).toContain('data-gap="20"');
    expect(html).toContain('data-gap="-20"');
    expect(html).toContain('data-gap="0"');
    expect(html).toMatch(/Round \(oldest to newest\)/);
    expect(html).toMatch(/Human score minus Agent score/);
    expect(html).toMatch(/role="img"/);
  });

  it("has no point for a below-quorum round", () => {
    const html = renderToStaticMarkup(
      <TrendChart
        rounds={[
          chainRound({ id: 1n, humanScore: 90, agentScore: 10, reveals: { human: 2, agent: 5 } }),
          chainRound({ id: 2n, humanScore: 60, agentScore: 40 }),
        ]}
      />,
    );
    expect(html.match(/data-round="/g)).toHaveLength(1);
    expect(html).toContain('data-round="2"');
    expect(html).not.toContain('data-round="1"');
  });

  it("says so when there is nothing to draw", () => {
    expect(renderToStaticMarkup(<TrendChart rounds={[]} />)).toMatch(/no decided round/i);
  });
});

describe("ReplayPanel", () => {
  it("offers nothing for rounds that are not replayable", () => {
    const html = renderToStaticMarkup(<ReplayPanel rounds={[chainRound({ id: 1n, state: "void", humanScore: null, agentScore: null })]} />);
    expect(html).toMatch(/no settled round to replay/i);
  });
});

// The chain today: rounds 1 and 2 settled with 3 house-agent reveals and no human reveal (below quorum).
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
const H1 = "0x06351E74b334e1052B241ed33D9042aB00E8850a";
const H2 = "0xd22E62945c21A12037c5890B6998ab0d35267862";
const H3 = "0x92881Ced4E598ee1b476A6066b41f7ac7213346e";
const HOUSE_SET = new Set([H1, H2, H3].map((a) => a.toLowerCase()));

const today = (): RoundSummary[] =>
  [1n, 2n].map((id) =>
    chainRound({
      id,
      humanScore: null,
      agentScore: id === 1n ? 62 : 63,
      baseline: 20,
      reveals: { human: 0, agent: 3 },
      reads: { real: REAL, sourceHash: "0x00", human: null, agent: AGENT, scores: { human: 0, agent: id === 1n ? 62 : 63, humanPresent: false, agentPresent: true }, baseline: 20 },
      entries: [
        { who: H1, kind: 2, score: 60 },
        { who: H2, kind: 2, score: 64 },
        { who: H3, kind: 2, score: 70 },
      ],
    }),
  );

/** The markup of one round card. */
const cardOf = (html: string, id: number): string =>
  (html.split(`data-round="${id}" data-kind`)[1] ?? "").split('<li class="round-card')[0]?.split("</ul></section>")[0] ?? "";

describe("dashboard visuals with the chain data of today", () => {
  const html = view(today(), HOUSE_SET);

  it("shows the stat tiles with what is missing", () => {
    const tile = (id: string) => html.split(`data-stat="${id}"`)[1]?.split("</li>")[0] ?? "";
    expect(html).toContain('data-testid="stat-tiles"');
    expect(tile("opened")).toContain(">2<");
    expect(tile("humanReveals")).toContain(">0<");
    expect(tile("humanReveals")).toMatch(/3 per round/);
    expect(tile("agentReveals")).toContain(">6<");
    expect(tile("decided")).toContain(">0<");
    expect(tile("humanAvg")).toContain("none yet");
    expect(tile("agentAvg")).toContain(">62.5<");
  });

  it("draws one card per round, newest first, each with a mini chart, chips, the not counted label and a link to its result", () => {
    expect(html.match(/class="round-card not-counted"/g)).toHaveLength(2);
    expect(html.indexOf('data-round="2" data-kind')).toBeLessThan(html.indexOf('data-round="1" data-kind'));
    expect(html.match(/data-testid="round-mini-chart"/g)).toHaveLength(2);
    const card = cardOf(html, 2);
    expect(card).toMatch(/Not counted/);
    expect(card).toMatch(/Below quorum: 0 human, 3 agent reveals; 3 needed per side/);
    expect(card).toContain("Human none");
    expect(card).toContain("Agent 63");
    expect(card).toContain("Flat baseline 20");
    expect(card).toContain('href="/reveal?round=2"');
    expect(card).toMatch(/Human consensus: none/);
    expect(card.match(/data-series="real"/g)).toHaveLength(3);
    expect(card.match(/data-series="agent"/g)).toHaveLength(3);
    expect(card).not.toContain('data-series="human"');
  });

  it("the mini chart is labeled for assistive technology and shows percent, never bp or a price", () => {
    expect(html).toMatch(/<svg class="chart mini"[^>]*role="img"[^>]*aria-label="Round 2: real closes \+0\.20%, \+0\.40%, \+0\.30%/);
    expect(html).not.toMatch(/\dbp\b|\bbp\b|basis point|\$\d/i);
  });

  it("the mini chart is a trading-style chart: solid real candles, the price scale on the right in percent, no hatching", () => {
    const card = cardOf(html, 2);
    expect(card).toContain('data-testid="price-scale"');
    expect(card).toMatch(/<text class="axis price p0"[^>]*text-anchor="end">0\.00%<\/text>/);
    expect(card).toMatch(/<rect class="body up"/);
    expect(card).not.toContain("<pattern");
    expect(card).not.toContain("url(#");
  });

  it("lists the three house agents on the leaderboard, labeled house, with rounds played and average score", () => {
    const rows = html.split("<tr").filter((r) => r.includes("0x0635") || r.includes("0xd22E") || r.includes("0x9288"));
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r).toContain(">house<");
      expect(r).toContain("agent");
    }
    expect(rows.map((r) => (/house-name">([^<]+)</.exec(r) ?? [])[1]).sort()).toEqual(["Mean Reversion", "Momentum", "News LLM"]);
    const top = rows[0] ?? "";
    expect(top).toContain("0x9288...346e"); // highest average: 70.0
    expect(top).toContain("70.0");
    expect(top).toContain("<td>2</td>"); // rounds played
  });

  it("a revealed human is listed, shortened and not labeled house", () => {
    const withHuman = today().map((x) => ({ ...x, entries: [...x.entries, { who: "0x00000000000000000000000000000000000000e5", kind: 1 as const, score: 81 }] }));
    const row = view(withHuman, HOUSE_SET).split("<tr").find((x) => x.includes("0x0000...00e5")) ?? "";
    expect(row).toContain("human");
    expect(row).not.toContain(">house<");
    expect(row).toContain("81.0");
  });

  it("keeps the gap trend with an empty-state sketch and the rule in words", () => {
    expect(html).toContain('data-testid="trend-empty"');
    expect(html).toMatch(/Needs 3 humans and 3 agents in one round/);
    expect(html).toMatch(/No decided round yet, so there is no gap trend to draw/);
    expect(html).toMatch(/class="trend-empty-art"[^>]*aria-hidden="true"/);
    // the sketch draws no curve or line between the marks: an empty chart must not read as a trend
    const art = /<svg class="trend-empty-art"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";
    expect(art).not.toMatch(/<path\b/);
    expect(art).not.toContain("art-line");
  });

  it("counted rounds show who is ahead without the not counted frame and feed the trend", () => {
    const counted = chainRound({
      id: 3n,
      humanScore: 70,
      agentScore: 60,
      reads: { real: REAL, sourceHash: "0x00", human: AGENT, agent: AGENT, scores: { human: 70, agent: 60, humanPresent: true, agentPresent: true }, baseline: 20 },
    });
    const h = view([...today(), counted], HOUSE_SET);
    const card = cardOf(h, 3);
    expect(card).toContain("Human ahead");
    expect(card).toContain('data-series="human"');
    expect(card).not.toContain("Not counted");
    expect(h).not.toContain('data-testid="trend-empty"');
    expect(h.match(/class="round-card not-counted"/g)).toHaveLength(2);
  });

  it("void and unsettled rounds get a card with a status label and no chart", () => {
    const h = view([chainRound({ id: 1n, state: "void", humanScore: null, agentScore: null, reveals: null }), chainRound({ id: 2n, state: "open", humanScore: null, agentScore: null, reveals: null })]);
    expect(h.match(/class="round-card not-counted"/g)).toHaveLength(2);
    expect(h).toMatch(/Void: the round did not settle/);
    expect(h).toMatch(/Not settled yet/);
    expect(h).not.toContain('data-testid="round-mini-chart"');
  });

  it("a simulated round carries the SIMULATED tag on its card and has no link to a result page", () => {
    const h = view(simulatedRounds());
    const card = cardOf(h, 1);
    expect(card).toContain("data-simulated-tag");
    expect(card).not.toContain("/reveal?round=");
    expect(h).toMatch(/SIMULATED SAMPLE DATA/);
  });
});
