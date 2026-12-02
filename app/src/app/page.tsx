"use client";

import Link from "next/link";
import { HouseAgents } from "@/components/Notices";
import { Countdown } from "@/components/Countdown";
import { Cloud, ScribbleCircle } from "@/components/doodle";
import { PhaseSticker } from "@/components/doodle/PhaseSticker";
import { PageHeader } from "@/components/PageHeader";
import { PhaseTracker } from "@/components/PhaseTracker";
import { PlayerPanel } from "@/components/PlayerPanel";
import { actionFor, actionHref, drawLinkLabel, formatCountdown, tickerLabel, useLatestRoundId, useRound } from "@/lib/round";
import { usePlayer } from "@/lib/useActions";

/** Screen 1: Today's Round. */
export default function TodaysRound() {
  const latest = useLatestRoundId();
  const round = useRound(latest.id);
  // Account and join live here too (no round id: only the registration and the balance are read).
  const player = usePlayer(undefined);
  const phase = round.status === "ready" ? round.phase : undefined;

  return (
    <main className="page">
      <PageHeader />

      <div className="home-grid">
        <section className="card" aria-live="polite">
          <h2>Today&apos;s Round</h2>
          {latest.unconfigured || latest.loading || latest.id === undefined ? (
            <div className="sticker-wrap sticker-wrap-idle" aria-hidden="true">
              <Cloud size={64} rotate={-4} />
            </div>
          ) : null}
          {latest.unconfigured ? (
            <p className="muted">
              The Arena contract address is not configured. Set NEXT_PUBLIC_ARENA_ADDRESS (see .env.example).
            </p>
          ) : latest.loading ? (
            <p className="muted">Loading the latest round...</p>
          ) : latest.id === undefined ? (
            <p className="muted">No round has been opened yet.</p>
          ) : round.status === "error" ? (
            <p className="error">Could not read round #{latest.id.toString()} from Base Sepolia.</p>
          ) : round.status !== "ready" || !round.params || !round.phase ? (
            <p className="muted">Reading round #{latest.id.toString()}...</p>
          ) : (
            <RoundBody
              id={latest.id}
              ticker={tickerLabel(round.params.ticker)}
              phase={round.phase}
              countdownSec={round.countdownSec ?? 0}
              closing={round.closing}
            />
          )}
        </section>

        <section className="card player-card">
          <PlayerPanel player={player} />
        </section>
      </div>

      <div className="actions">
        {/* The way to /draw never disappears: "Draw now" is in the card during the commit phase, otherwise it is practice. */}
        {phase !== "commit" ? (
          <Link href="/draw" className="btn link-btn">
            {drawLinkLabel(phase)}
          </Link>
        ) : null}
        <Link href="/dashboard" className="btn link-btn">
          Gap Dashboard and replay
        </Link>
      </div>

      <HouseAgents />
    </main>
  );
}

function RoundBody(props: {
  id: bigint;
  ticker: string;
  phase: NonNullable<ReturnType<typeof useRound>["phase"]>;
  countdownSec: number;
  closing: boolean;
}) {
  const action = actionFor(props.phase);
  const terminal = props.phase === "settled" || props.phase === "void";
  return (
    <>
      <PhaseSticker phase={props.phase} roundId={props.id} />
      <p className="stock">
        <span className="ticker">{props.ticker}</span>{" "}
        <span className="muted circled">
          round #{props.id.toString()}
          <ScribbleCircle />
        </span>
      </p>
      <Countdown text={terminal ? (props.phase === "void" ? "Void" : "Final") : formatCountdown(props.countdownSec)} />
      <PhaseTracker phase={props.phase} closing={props.closing} />
      <p className="hint">{action.hint}</p>
      <Link href={actionHref(props.phase)} className="btn primary link-btn">
        {props.phase === "commit" ? drawLinkLabel(props.phase) : action.label}
      </Link>
      {props.phase !== "commit" && props.phase !== "market" ? (
        <Link href="/market" className="btn link-btn">
          Market and bets
        </Link>
      ) : null}
    </>
  );
}
