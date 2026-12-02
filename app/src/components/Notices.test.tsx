import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { COMPACT_NOTICE, HOUSE_LABEL, NO_ENDORSEMENT, US_NOTICE } from "@/lib/disclaimer";
import type { MarketData } from "@/lib/market";
import { MarketPanelView } from "./MarketPanel";
import { CompactNotice, HouseAgents, SiteFooter } from "./Notices";

const appDir = join(__dirname, "..", "app");
const css = readFileSync(join(appDir, "globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("the one-line notice under the nav", () => {
  it("states testnet, points only, no real money, not for trading by US users and not endorsed by Base", () => {
    expect(COMPACT_NOTICE).toMatch(/testnet/i);
    expect(COMPACT_NOTICE).toMatch(/points only/i);
    expect(COMPACT_NOTICE).toMatch(/no real money/i);
    expect(COMPACT_NOTICE).toMatch(/not available for trading by US users/i);
    expect(COMPACT_NOTICE).toMatch(/not endorsed by Base/i);
  });
  it("is one short sentence group, always visible (not a closed details) and links to the full notice", () => {
    expect(COMPACT_NOTICE.length).toBeLessThan(140);
    const html = renderToStaticMarkup(<CompactNotice />);
    expect(html).toContain('class="notice-bar"');
    expect(html).toContain(COMPACT_NOTICE);
    expect(html).toContain('href="#full-notice"');
    expect(html).not.toContain("<details");
  });
});

describe("the footer carries the full notice, unchanged", () => {
  const html = renderToStaticMarkup(<SiteFooter />);
  it("has the anchor, both paragraphs of the notice verbatim and the US-user wording", () => {
    expect(html).toContain('id="full-notice"');
    expect(html).toContain(US_NOTICE);
    expect(html).toContain(NO_ENDORSEMENT);
    expect(US_NOTICE).toBe(
      "Testnet demo, points only. No real money is used and nothing here can be traded for money. " +
        "This is not available for trading by US users. Not investment advice and not an offer of securities.",
    );
  });
  it("is rendered once by the root layout, so every page has it", () => {
    expect(readFileSync(join(appDir, "layout.tsx"), "utf8")).toMatch(/<SiteFooter\s*\/>/);
  });
});

describe("every page has the compact notice and the pages do not repeat the full notice or the house list needlessly", () => {
  const pages: Record<string, string> = {};
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === "page.tsx") pages[p.slice(appDir.length + 1).replace(/\\/g, "/")] = readFileSync(p, "utf8");
    }
  };
  walk(appDir);

  it("PageHeader (on every page) renders the compact notice under the nav", () => {
    const header = readFileSync(join(__dirname, "PageHeader.tsx"), "utf8");
    expect(header.indexOf("<NavBar />")).toBeGreaterThan(-1);
    expect(header.indexOf("<CompactNotice />")).toBeGreaterThan(header.indexOf("<NavBar />"));
  });
  it("no page renders the full notice itself (it lives in the footer)", () => {
    for (const [name, src] of Object.entries(pages)) expect(src, name).not.toMatch(/<UsNotice\b/);
  });
  it("the house agent list card is on Home and Dashboard only", () => {
    const withList = Object.entries(pages)
      .filter(([, src]) => /<HouseAgents\s*\/>/.test(src))
      .map(([name]) => name)
      .sort();
    expect(withList).toEqual(["dashboard/page.tsx", "page.tsx"]);
  });
  it("the house list still labels every agent house", () => {
    const html = renderToStaticMarkup(<HouseAgents />);
    expect(html.match(new RegExp(`>${HOUSE_LABEL}<`, "g"))).toHaveLength(3);
  });
});

describe("page layout (stylesheet)", () => {
  const rule = (selector: string, source = css) => {
    const out = new Map<string, string>();
    for (const m of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!(m[1] as string).split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector)) continue;
      for (const d of (m[2] as string).split(";")) {
        const i = d.indexOf(":");
        if (i > 0) out.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
      }
    }
    return out;
  };
  const media = (query: string) => {
    const i = css.indexOf(query);
    if (i < 0) return "";
    let depth = 0;
    for (let j = css.indexOf("{", i); j < css.length; j++) {
      if (css[j] === "{") depth++;
      if (css[j] === "}" && --depth === 0) return css.slice(css.indexOf("{", i) + 1, j);
    }
    return "";
  };

  it("the page container is about 1180 px wide", () => {
    expect(rule(".page").get("max-width")).toBe("1180px");
    expect(rule(".site-footer").get("max-width")).toBe("1180px");
  });
  it("one column by default and two columns (the chart about 2/3, the side panel 1/3) from 960 px up", () => {
    const base = css.replace(media("@media (min-width: 960px)"), "");
    expect(rule(".split", base).get("grid-template-columns")).toBeUndefined();
    const wide = media("@media (min-width: 960px)");
    expect(wide).not.toBe("");
    expect(rule(".split", wide).get("grid-template-columns")).toMatch(/^minmax\(0, 2fr\) minmax\(\d+px, 1fr\)$/);
    expect(rule(".home-grid", wide).get("grid-template-columns")).toMatch(/minmax\(0, 3fr\) minmax\(0, 2fr\)/);
  });
  it("grid children may shrink, so nothing forces a horizontal scroll on a 360 px phone", () => {
    expect(rule(".split > *").get("min-width")).toBe("0");
    expect(rule(".home-grid > *").get("min-width")).toBe("0");
    expect(rule(".stack").get("min-width")).toBe("0");
    // the side column minimum is only applied at 960 px and up, where it fits
    expect(rule(".split", media("@media (max-width: 420px)")).get("grid-template-columns")).toBeUndefined();
  });
  it("explanations sit in a details element named How this works on the chart pages", () => {
    for (const f of ["DrawChart.tsx", "RevealPlayer.tsx", "ResultComparison.tsx", "LiveResult.tsx"]) {
      expect(readFileSync(join(__dirname, f), "utf8"), f).toMatch(/<details className="how">\s*<summary>How this works<\/summary>/);
    }
  });
});

describe("one filled primary button per screen", () => {
  it("only the page's main action uses btn primary: join, next candle and the market claim are plain", () => {
    const src = (f: string) => readFileSync(join(__dirname, f), "utf8");
    expect(src("PlayerPanel.tsx")).not.toMatch(/btn primary/);
    expect(src("RevealPlayer.tsx")).not.toMatch(/btn primary/);
    // claims take the filled style only when the page says so (default true for their own tests)
    expect(src("ClaimPanel.tsx")).toMatch(/primary \? "btn primary" : "btn"/);
    expect(readFileSync(join(appDir, "reveal", "page.tsx"), "utf8")).toMatch(/primary=\{false\}/);
  });

  it("market page: the link to the reveal is plain, so a one-sided market in the play phase shows exactly one filled button (Claim refund)", () => {
    expect(readFileSync(join(appDir, "market", "page.tsx"), "utf8")).not.toMatch(/btn primary/);
    const data = {
      status: 2,
      pools: { human: 10n, agent: 0n },
      stake: { human: 10n, agent: 0n },
      claimed: false,
      reveals: { human: 3n, agent: 1n },
      consensus: { human: { path: null, ready: false }, agent: { path: null, ready: false } },
      balance: 100n,
      cap: 200n,
      minReveals: 3n,
    } as unknown as MarketData;
    for (const phase of ["play", "market", "settled"] as const) {
      const html = renderToStaticMarkup(
        <MarketPanelView roundId={1n} T={100} phase={phase} closing={false} data={data} stale={false} connected={true} correctChain={true} tx={{ step: "idle" }} onBet={() => undefined} onClaim={() => undefined} onRecheck={() => undefined} />,
      );
      const n = (html.match(/btn primary/g) ?? []).length;
      expect(n, phase).toBeLessThanOrEqual(1);
      if (phase === "play") expect(n, "the refund is the one filled button").toBe(1);
    }
  });
});
