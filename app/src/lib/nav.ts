// The site navigation: one list used by every page (see components/NavBar.tsx).

export type NavItem = { href: string; label: string };

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Home" },
  { href: "/draw", label: "Draw" },
  { href: "/market", label: "Market" },
  { href: "/reveal", label: "Reveal and result" },
  { href: "/dashboard", label: "Dashboard" },
];

/** True when `pathname` is the page of `href` (a trailing slash is ignored; "/" only matches the home page). */
export function isCurrentPage(pathname: string | null | undefined, href: string): boolean {
  if (typeof pathname !== "string") return false;
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
  return norm(pathname) === norm(href);
}
