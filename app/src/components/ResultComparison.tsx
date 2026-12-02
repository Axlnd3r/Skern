"use client";

import { useState } from "react";
import { HOUSE_LABEL } from "@/lib/disclaimer";
import { buildInsights, buildScoreboard, realFromPath, type OwnState } from "@/lib/comparison";
import type { OwnPath } from "@/lib/liveResult";
import type { MarketData } from "@/lib/market";
import type { RevealReads } from "@/lib/reveal";
import type { HistoryState } from "@/lib/roundContext";
import { ResultChart, type SeriesId } from "./ResultChart";

export type ResultComparisonProps = {
  T: number;
  /** The settled round's reads (real candles, consensus paths and scores, baseline). */
  reads: RevealReads;
  /** The player's own on-chain result (revealed path and its score), or why there is none. */
  own: OwnState;
  history?: HistoryState;
  narrow?: boolean;
  /** `Arena.REWARD_PER_POINT`, when known. */
  rewardPerPoint?: bigint;
  /** Whether the player's Arena entry is already claimed (undefined: not read). */
  claimed?: boolean;
  /** GapMarket's validated reads (status, pools, reveal counts), the source of the market outcome. */
  market?: MarketData;
};

/**
 * The settled result in one place: the real candles against your drawing and both consensus paths (toggleable
 * series), a scoreboard, and plain-word insights. Presentational: every value comes from `lib/comparison.ts`, which
 * only reads stored contract values and the shared `score`. The player's path is the one revealed on chain.
 */
export function ResultComparison({ T, reads, own, history = { status: "unavailable" }, narrow = false, rewardPerPoint, claimed, market }: ResultComparisonProps) {
  const [hidden, setHidden] = useState<readonly SeriesId[]>([]);
  const toggle = (id: SeriesId) => setHidden((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]));
  const ownPath: OwnPath | null = own.state === "ready" ? { path: own.path, source: "chain" } : null;
  const board = buildScoreboard({ own, scores: reads.scores, baseline: reads.baseline, rewardPerPoint, claimed, market });
  const insights = buildInsights({ own, real: reads.real, scores: reads.scores });

  return (
    <section className="comparison split" aria-label="Result comparison" data-testid="result-comparison">
      <div className="card split-main">
        <h2>Result comparison</h2>
        <ResultChart
          T={T}
          history={history}
          narrow={narrow}
          own={ownPath}
          human={reads.human}
          agent={reads.agent}
          real={realFromPath(reads.real)}
          hidden={hidden}
          onToggle={toggle}
        />
        <p className="hint">Tap a legend entry to hide or show that series. The candles on the left are the recent real ones before the round.</p>
        </div>
  
      <div className="card split-side">
        <table className="values scoreboard" aria-label="Scoreboard" data-testid="scoreboard">
          <thead>
            <tr>
              <th>Who</th>
              <th>Score</th>
              <th>What it is</th>
            </tr>
          </thead>
          <tbody>
            {board.rows.map((r) => (
              <tr key={r.id} data-row={r.id}>
                <td>{r.label}</td>
                <td>{r.value === null ? "-" : <strong data-score={r.value}>{r.value}</strong>}</td>
                <td>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          The Agent consensus may include project-run agents, labeled <span className="tag">{HOUSE_LABEL}</span>; they are not organic users.
        </p>
        <p data-testid="market-winner" data-winner={board.winner.kind}>
          {board.winner.text}
        </p>
        <p data-testid="reward" data-reward={board.reward.kind}>
          {board.reward.text}
        </p>
  
        <h3>What happened</h3>
        <ul className="insights" data-testid="insights">
          {insights.closer.map((t) => (
            <li key={t} data-insight="closer">
              {t}
            </li>
          ))}
          {insights.candles.map((c) => (
            <li key={c.n} data-insight="candle" data-direction={c.direction}>
              {c.text}
            </li>
          ))}
          {insights.best !== null ? <li data-insight="best">{insights.best}</li> : null}
          {own.state !== "ready" ? (
            <li data-insight="no-own">There is no per-candle comparison for you: only a path revealed on chain counts, and none was found for this wallet.</li>
          ) : null}
        </ul>
        <details className="how">
          <summary>How this works</summary>
          <p className="hint" data-testid="score-how">
            {insights.how}
          </p>
        </details>
        </div>
      </section>
    );
  }
