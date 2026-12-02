import { COMPACT_NOTICE, HOUSE_AGENTS, HOUSE_HEADING, HOUSE_LABEL, HOUSE_NOTE, NO_ENDORSEMENT, US_NOTICE } from "@/lib/disclaimer";

/** The full US-user notice and disclaimer. Shown once per page, in the footer (see `SiteFooter`). */
export function UsNotice() {
  return (
    <aside className="notice" role="note" aria-label="Disclaimer">
      <strong className="notice-lead">Notice.</strong> <span>{US_NOTICE}</span>
      <br />
      <span>{NO_ENDORSEMENT}</span>
    </aside>
  );
}

/**
 * One line under the nav on every page: always visible, with a link to the full notice in the footer.
 */
export function CompactNotice() {
  return (
    <aside className="notice-bar" role="note" aria-label="Notice" data-testid="compact-notice">
      <strong className="notice-lead">Notice.</strong> <span>{COMPACT_NOTICE}</span>{" "}
      <a href="#full-notice">Full notice</a>
    </aside>
  );
}

/** The footer of every page: the full notice text, unchanged. */
export function SiteFooter() {
  return (
    <footer className="site-footer" id="full-notice">
      <UsNotice />
    </footer>
  );
}

/** House agents are labeled and never presented as organic users. */
export function HouseAgents() {
  return (
    <section className="card house">
      <h2>{HOUSE_HEADING}</h2>
      <p className="muted">{HOUSE_NOTE}</p>
      <ul className="agents">
        {HOUSE_AGENTS.map((name) => (
          <li key={name}>
            {name} <span className="tag">{HOUSE_LABEL}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
