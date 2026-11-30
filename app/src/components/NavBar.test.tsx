// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { NavView } from "./NavBar";
import { NAV_ITEMS, isCurrentPage } from "@/lib/nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("nav items", () => {
  it("links to every screen", () => {
    expect(NAV_ITEMS.map((n) => n.href)).toEqual(["/", "/draw", "/market", "/reveal", "/dashboard"]);
    expect(NAV_ITEMS.map((n) => n.label)).toEqual(["Home", "Draw", "Market", "Reveal and result", "Dashboard"]);
  });
  it("marks the current page", () => {
    expect(isCurrentPage("/draw", "/draw")).toBe(true);
    expect(isCurrentPage("/draw/", "/draw")).toBe(true);
    expect(isCurrentPage("/", "/")).toBe(true);
    expect(isCurrentPage("/draw", "/")).toBe(false);
    expect(isCurrentPage("/market", "/draw")).toBe(false);
    expect(isCurrentPage(null, "/")).toBe(false);
    expect(isCurrentPage(undefined, "/")).toBe(false);
  });
});

describe("NavView", () => {
  it("renders a labelled nav with one keyboard-reachable link per screen and aria-current on the current one", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<NavView pathname="/market" />));
    const nav = el.querySelector("nav") as HTMLElement;
    expect(nav.getAttribute("aria-label")).toBe("Main");
    const links = [...nav.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(NAV_ITEMS.map((n) => n.href));
    for (const a of links) expect(a.getAttribute("tabindex")).not.toBe("-1");
    expect(links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent)).toEqual(["Market"]);
    act(() => root.unmount());
    el.remove();
  });
});

describe("every page has the nav", () => {
  const appDir = join(__dirname, "..", "app");
  const pages: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === "page.tsx") pages.push(p);
    }
  };
  walk(appDir);
  it("finds the 5 pages and each renders PageHeader", () => {
    expect(pages).toHaveLength(5);
    for (const p of pages) expect(readFileSync(p, "utf8"), p).toMatch(/<PageHeader\s*\/>/);
  });
  it("PageHeader renders the NavBar", () => {
    expect(readFileSync(join(__dirname, "PageHeader.tsx"), "utf8")).toMatch(/<NavBar\s*\/>/);
  });
});
