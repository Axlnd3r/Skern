"use client";

import { useAccount } from "wagmi";
import type { Path } from "../../../shared/score";
import { useLive, type LiveState } from "@/lib/useLive";
import { candleFacts, chooseReal, completeCount, deriveOwnPath, formatAsOf, scoreLine, type OwnPath } from "@/lib/liveResult";
import { formatPercent } from "@/lib/percent";
import type { HistoryState } from "@/lib/roundContext";
import { useMyEntry } from "@/lib/useMyEntry";
import { useNarrowScreen } from "@/lib/useNarrowScreen";
import { useConsensusPaths } from "@/lib/useReveal";
import { useRoundContext } from "@/lib/useRoundContext";
import { useSaltLookup } from "@/lib/useActions";
import { ResultChart } from "./ResultChart";

export const REPLAY_TEXT = "Replay: a past session shifted to now, a mechanism demo, not a live prediction.";
export const EXPLAINER =
  "How your score works: each of your 3 candles is compared with the real one. The close counts 50%, the high and low range 20% and the direction 30%. The result is 0 to 100. Beat the flat-line baseline (a path that stays at P0) and you earn a reward; otherwise your stake just comes back.";

export type LiveResultViewProps = {
  T: number;
  history: HistoryState;
  narrow?: boolean;
  live: LiveState;
  own: OwnPath | null;
  human: Path | null;
  agent: Path | null;
};

/** The result chart, the score line and the per-candle comparison. Presentational: every value is derived in `liveResult.ts`. */
export function LiveResultView(props: LiveResultViewProps) {
  const { T, history, live, own, human, agent } = props;
  const real = chooseReal({ live: live.status === "ready" ? live.live : undefined });
  const done = completeCount(real.candles);
  const forming = real.candles.length > done;
  const line = scoreLine({ own, real, T });
  const facts = candleFacts(own?.path ?? null, real.candles);
  const mode = live.status === "ready" ? live.live.mode : undefined;

  let status: string;
  if (real.source === "live" && live.status === "ready") {
    status = `Real candles from the keeper: ${done} of 3 complete${forming ? `, candle ${done + 1} still forming` : ""}. Updated ${formatAsOf(live.live.asOf)}.`;
  } else if (live.status === "loading") status = "Looking for the real candles...";
  else if (live.status === "ready") status = "The first real candle has not formed yet.";
  else status = "Live candles are not available right now (the keeper may be down). The real candles appear here once they are posted on chain.";

  return (
    <section className="live-result" aria-label="Live result" data-testid="live-result">
      <h3>Live result</h3>
      {mode === "replay" ? <ReplayLabel /> : null}
      <ResultChart T={T} history={history} narrow={props.narrow ?? false} own={own} human={human} agent={agent} real={real} />
      <p className="muted" data-testid="live-status">
        {status}
      </p>

      {line !== null ? (
        <p data-testid="live-score">
          Your score so far: <strong data-live-score={line.value}>{line.value}</strong> / 100 <span className="tag sim">provisional until settled</span>
        </p>
      ) : own === null ? (
        <p className="muted" data-testid="live-no-own">
          No path of yours to compare: connect the wallet that played this round, or you have no human entry in it.
        </p>
      ) : own.source === "local" ? (
        <p className="muted" data-testid="live-no-own">
          Your path was not revealed on chain, so it has no score. It is drawn as saved in this browser.
        </p>
      ) : (
        <p className="muted" data-testid="live-no-score">
          No score yet: it appears when all 3 real candles are complete. Until then, here is how your path compares candle by candle.
        </p>
      )}

      {facts.length > 0 ? (
        <table className="values" aria-label="Your path against the real candles, as percent moves relative to P0" data-testid="live-facts">
          <thead>
            <tr>
              <th>Candle</th>
              <th>Your close</th>
              <th>Real close</th>
              <th>Difference</th>
              <th>Direction</th>
            </tr>
          </thead>
          <tbody>
            {facts.map((f) => (
              <tr key={f.n} data-forming={f.forming ? "true" : undefined}>
                <td>
                  {f.n}
                  {f.forming ? " (forming)" : ""}
                </td>
                <td>{formatPercent(f.yourClose)}</td>
                <td>{formatPercent(f.realClose)}</td>
                <td>{formatPercent(f.diffBp)}</td>
                <td>{f.direction === "same" ? "same" : "different"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <details className="how">
        <summary>How this works</summary>
        <p className="hint" data-testid="live-explainer">
          {EXPLAINER}
        </p>
      </details>
    </section>
  );
}

/**
 * Wires the live result to the chain and the keeper: your entry (and the path saved in this browser), the history,
 * the frozen consensus paths and the live candles. Shown in the play phase only: once the round is settled the result
 * screen (behind its "Show my result" button) takes over, so the replay animation is not spoiled. Without the keeper
 * the history and live candles are missing and the rest of the page works as before.
 */
export function LiveResult(props: { id: bigint; T: number; candlesEndSec?: number }) {
  const { id, T } = props;
  const { address, isConnected } = useAccount();
  const entry = useMyEntry(id, address, isConnected);
  const lookup = useSaltLookup(id, address, undefined, entry);
  const history = useRoundContext(id);
  const live = useLive(id, "play", props.candlesEndSec);
  const narrow = useNarrowScreen();
  const frozen = useConsensusPaths(id, true);
  const own = isConnected ? deriveOwnPath({ entry, lookup }) : null;
  return <LiveResultView T={T} history={history} narrow={narrow} live={live} own={own} human={frozen?.human ?? null} agent={frozen?.agent ?? null} />;
}

/** The replay label alone, for the settled screen: asks the keeper once for the round's mode (no polling). */
export function ReplayNote({ id }: { id: bigint }) {
  const live = useLive(id, "settled");
  return live.status === "ready" && live.live.mode === "replay" ? <ReplayLabel /> : null;
}

export function ReplayLabel() {
  return (
    <p className="sim-label" role="note" data-testid="replay-label">
      <span className="tag">replay</span> {REPLAY_TEXT}
    </p>
  );
}
