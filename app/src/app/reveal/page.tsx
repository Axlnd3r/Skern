"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useAccount } from "wagmi";
import { ArenaClaim, MarketClaim } from "@/components/ClaimPanel";
import { Countdown } from "@/components/Countdown";
import { PhaseSticker } from "@/components/doodle/PhaseSticker";
import { PageHeader } from "@/components/PageHeader";
import { PhaseTracker } from "@/components/PhaseTracker";
import { LiveResult, ReplayNote } from "@/components/LiveResult";
import { ResultSectionView } from "@/components/ResultCard";
import { RevealPlayer } from "@/components/RevealPlayer";
import { resolveRoundParam } from "@/lib/dashboard";
import { deriveReveal, type RevealReads } from "@/lib/reveal";
import { formatCountdown, playEnd, tickerLabel, useLatestRoundId, useRound } from "@/lib/round";
import { useMyEntry } from "@/lib/useMyEntry";
import { useNarrowScreen } from "@/lib/useNarrowScreen";
import { usePlayer } from "@/lib/useActions";
import { useMarketReads } from "@/lib/useMarket";
import { useRoundContext } from "@/lib/useRoundContext";
import { useRevealReads } from "@/lib/useReveal";

/**
 * Screen 4: Reveal. The latest round by default; `/reveal?round=N` opens an earlier opened round (the dashboard links
 * to it). `useSearchParams` needs a Suspense boundary for the static build.
 */
export default function Reveal() {
  return (
    <Suspense fallback={null}>
      <RevealPage />
    </Suspense>
  );
}

function RevealPage() {
  const latest = useLatestRoundId();
  const choice = resolveRoundParam(useSearchParams()?.get("round"), latest.id);
  const shownId = choice.id;
  const round = useRound(shownId);
  const reads = useRevealReads(shownId, round.phase === "settled");

  return (
    <main className="page">
      <PageHeader />

      <h2 className="page-title">
        Reveal{" "}
        <Link href="/" className="back">
          Back to Today&apos;s Round
        </Link>
      </h2>
      <div className="stack" aria-live="polite">
        {choice.invalid ? (
          <p className="hint" role="note" data-testid="round-param-note">
            That round number is not an opened round, so the latest round is shown.
          </p>
        ) : null}
        {choice.requested && latest.id !== undefined && choice.id !== latest.id ? (
          <p className="hint" data-testid="earlier-round-note">
            You are viewing an earlier round (#{String(choice.id)}).{" "}
            <Link href="/reveal">Open the latest round (#{latest.id.toString()})</Link>
          </p>
        ) : null}
        {latest.unconfigured ? (
          <p className="card muted">The Arena contract address is not configured. Set NEXT_PUBLIC_ARENA_ADDRESS (see .env.example).</p>
        ) : latest.loading ? (
          <p className="card muted">Loading the latest round...</p>
        ) : shownId === undefined ? (
          <p className="card muted">No round has been opened yet, so there is nothing to reveal.</p>
        ) : round.status === "error" ? (
          <p className="card error">Could not read round #{shownId.toString()} from Base Sepolia.</p>
        ) : round.status !== "ready" || !round.params || !round.phase ? (
          <p className="card muted">Reading round #{shownId.toString()}...</p>
        ) : (
          <RevealBody
            id={shownId}
            ticker={tickerLabel(round.params.ticker)}
            T={round.params.T}
            entryStake={round.params.entryStake}
            candlesEndSec={Number(playEnd(round.params))}
            phase={round.phase}
            countdownSec={round.countdownSec ?? 0}
            closing={round.closing}
            reads={reads}
          />
        )}
      </div>
    </main>
  );
}

function RevealBody(props: {
  id: bigint;
  ticker: string;
  T: number;
  entryStake: bigint;
  candlesEndSec: number;
  phase: NonNullable<ReturnType<typeof useRound>["phase"]>;
  countdownSec: number;
  closing: boolean;
  reads: ReturnType<typeof useRevealReads>;
}) {
  const view = deriveReveal({ phase: props.phase, reads: props.reads });
  const terminal = props.phase === "settled" || props.phase === "void";
  // The result opens behind "Show my result": until then that is the one filled button, and the claim is plain.
  const [resultShown, setResultShown] = useState(false);
  const claimPrimary = props.phase === "void" || resultShown;
  const facts = (
    <>
      <PhaseSticker phase={props.phase} roundId={props.id} />
      <p className="stock">
        <span className="ticker">{props.ticker}</span> <span className="muted">round #{props.id.toString()}</span>
      </p>
      <Countdown text={terminal ? (props.phase === "void" ? "Void" : "Final") : formatCountdown(props.countdownSec)} />
      <PhaseTracker phase={props.phase} closing={props.closing} />
    </>
  );
  return (
    <>
      {view.state === "ready" && view.reads ? (
        <RevealPlayer
          // A new round or new reads restart the replay from candle 0.
          key={`${props.id}-${view.reads.sourceHash}`}
          real={view.reads.real}
          human={view.reads.human}
          agent={view.reads.agent}
          T={props.T}
          {...(view.reads.scores ? { onchain: view.reads.scores } : {})}
          {...(view.reads.baseline !== undefined ? { baseline: view.reads.baseline } : {})}
          sourceHash={view.reads.sourceHash}
          asideTop={facts}
        />
      ) : (
        <div className="split">
          <div className="card split-main">
            <p className={view.state === "error" ? "error" : "muted"}>{view.message}</p>
          </div>
          <div className="card split-side">{facts}</div>
        </div>
      )}
      {/* Play phase: the live chart. Settled: only the replay label here; the result stays behind "Show my result". */}
      {props.phase === "play" ? (
        <section className="card">
          <LiveResult key={`live-${props.id}`} id={props.id} T={props.T} candlesEndSec={props.candlesEndSec} />
        </section>
      ) : null}
      {props.phase === "settled" ? <ReplayNote key={`replay-${props.id}`} id={props.id} /> : null}
      <ResultSection
        key={String(props.id)}
        id={props.id}
        phase={props.phase}
        ticker={props.ticker}
        T={props.T}
        reads={view.state === "ready" ? view.reads : undefined}
        onShow={() => setResultShown(true)}
      />
      {props.phase === "settled" || props.phase === "void" ? (
        <ArenaClaim
          key={`claim-${props.id}`}
          roundId={props.id}
          phase={props.phase}
          T={props.T}
          entryStake={props.entryStake}
          reads={view.state === "ready" ? view.reads : undefined}
          primary={claimPrimary}
        />
      ) : null}
      {props.phase === "play" || props.phase === "settled" || props.phase === "void" ? (
        <MarketClaim key={`market-claim-${props.id}`} roundId={props.id} phase={props.phase} primary={false} />
      ) : null}
      <Link href="/market" className="btn link-btn">
        Market and bets
      </Link>
    </>
  );
}

/** Screen 5: wires the wallet and the entry read into the tested view. */
function ResultSection(props: {
  id: bigint;
  phase: ReturnType<typeof useRound>["phase"];
  ticker: string;
  T: number;
  reads: RevealReads | undefined;
  onShow: () => void;
}) {
  const { address, isConnected } = useAccount();
  const settled = props.phase === "settled";
  const entry = useMyEntry(props.id, address, isConnected && settled);
  // The comparison chart's history, the narrow layout and the contract's REWARD_PER_POINT (for the reward line).
  const history = useRoundContext(settled ? props.id : undefined);
  const narrow = useNarrowScreen();
  const player = usePlayer(settled ? props.id : undefined, settled);
  const rewardPerPoint = player.reads ? player.reads.rewardPerPoint : undefined;
  const claimed = player.reads ? player.reads.claimed : undefined;
  // The market outcome is GapMarket's own status, not something derived from the scores.
  const marketReads = useMarketReads(settled ? props.id : undefined, address);
  const market = marketReads.status === "ready" ? marketReads.data : undefined;
  if (props.phase === undefined) return null;
  return (
    <ResultSectionView
      phase={props.phase}
      reads={props.reads}
      T={props.T}
      roundId={props.id}
      ticker={props.ticker}
      connected={isConnected}
      entry={entry}
      history={history}
      narrow={narrow}
      onShow={props.onShow}
      {...(rewardPerPoint !== undefined ? { rewardPerPoint } : {})}
      {...(claimed !== undefined ? { claimed } : {})}
      {...(market !== undefined ? { market } : {})}
    />
  );
}
