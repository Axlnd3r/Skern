import Link from "next/link";
import { cardChips, cardState, revealHref, statTiles, type DashStats } from "@/lib/dashboard";
import type { RoundSummary } from "@/lib/history";
import { RoundMiniChart } from "./RoundMiniChart";
import { SimulatedTag } from "./ReplayPanel";

/** The headline numbers, from chain data only. Each tile says what is missing instead of showing a bare zero. */
export function StatTiles({ stats }: { stats: DashStats }) {
  return (
    <section aria-label="Statistics" data-testid="stat-tiles">
      <ul className="stat-tiles">
        {statTiles(stats).map((t) => (
          <li key={t.id} className="stat-tile" data-stat={t.id}>
            <span className="stat-label">{t.label}</span>
            <strong className="stat-value">{t.value}</strong>
            <span className="stat-note">{t.note}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One card per round, newest first, each with its mini chart, score chips and a link to the result. A round that is
 * below the reveal quorum, void or not settled carries a "Not counted" or status label and a dashed frame (not color alone).
 */
export function RoundCards({ rounds }: { rounds: readonly RoundSummary[] }) {
  const shown = [...rounds].reverse();
  return (
    <ul className="round-cards" aria-label="Rounds" data-testid="round-cards">
      {shown.map((r) => {
        const state = cardState(r);
        const chips = cardChips(r);
        const href = revealHref(r);
        return (
          <li key={`${r.simulated ? "s" : "c"}-${r.id}`} className={`round-card${state.counted ? "" : " not-counted"}`} data-round={String(r.id)} data-kind={state.kind}>
            <h3>
              #{String(r.id)} {r.ticker}
              {r.simulated ? <SimulatedTag /> : null}
            </h3>
            <p className="round-state">
              <span className={`state-chip ${state.kind}`} data-state-label>
                {state.label}
              </span>
            </p>
            <p className="hint round-detail">{state.detail}</p>
            <RoundMiniChart round={r} />
            {chips.length > 0 ? (
              <ul className="chips" aria-label={`Scores of round ${r.id}`}>
                {chips.map((c) => (
                  <li key={c.id} className={`chip ${c.id}`}>
                    {c.text}
                  </li>
                ))}
              </ul>
            ) : null}
            {href !== null ? (
              <Link href={href} className="btn link-btn round-link">
                Open result of round #{String(r.id)}
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
