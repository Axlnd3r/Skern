"use client";

import Link from "next/link";
import { Countdown } from "@/components/Countdown";
import { PhaseSticker } from "@/components/doodle/PhaseSticker";
import { MarketPanel } from "@/components/MarketPanel";
import { PageHeader } from "@/components/PageHeader";
import { PhaseTracker } from "@/components/PhaseTracker";
import { formatCountdown, tickerLabel, useLatestRoundId, useRound } from "@/lib/round";

/** Screen 3: Market. */
export default function Market() {
  const latest = useLatestRoundId();
  const round = useRound(latest.id);

  const ready = !latest.unconfigured && !latest.loading && latest.id !== undefined && round.status === "ready" && round.params && round.phase;
  const message = latest.unconfigured ? (
    <p className="muted">The Arena contract address is not configured. Set NEXT_PUBLIC_ARENA_ADDRESS (see .env.example).</p>
  ) : latest.loading ? (
    <p className="muted">Loading the latest round...</p>
  ) : latest.id === undefined ? (
    <p className="muted">No round has been opened yet, so there is no market.</p>
  ) : round.status === "error" ? (
    <p className="error">Could not read round #{latest.id.toString()} from Base Sepolia.</p>
  ) : (
    <p className="muted">Reading round #{latest.id.toString()}...</p>
  );

  return (
    <main className="page">
      <PageHeader />

      <h2 className="page-title">
        Market{" "}
        <Link href="/" className="back">
          Back to Today&apos;s Round
        </Link>
      </h2>
      {ready && latest.id !== undefined && round.params && round.phase ? (
        <div className="stack" aria-live="polite">
          <MarketPanel
            roundId={latest.id}
            T={round.params.T}
            phase={round.phase}
            closing={round.closing}
            asideTop={
              <>
                <PhaseSticker phase={round.phase} roundId={latest.id} />
                <p className="stock">
                  <span className="ticker">{tickerLabel(round.params.ticker)}</span>{" "}
                  <span className="muted">round #{latest.id.toString()}</span>
                </p>
                <Countdown
                  text={round.phase === "settled" ? "Final" : round.phase === "void" ? "Void" : formatCountdown(round.countdownSec ?? 0)}
                />
                <PhaseTracker phase={round.phase} closing={round.closing} />
              </>
            }
          />
          {round.phase === "play" || round.phase === "settled" ? (
            // A plain link: the market panel owns the one filled button (a bet or a claim), and in the play phase a
            // one-sided market already shows a filled "Claim refund".
            <Link href="/reveal" className="btn link-btn">
              {round.phase === "settled" ? "See the reveal and scores" : "Watch for the real candles"}
            </Link>
          ) : null}
        </div>
      ) : (
        <section className="card" aria-live="polite">
          {message}
        </section>
      )}
    </main>
  );
}
