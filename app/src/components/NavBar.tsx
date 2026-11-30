"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_ITEMS, isCurrentPage } from "@/lib/nav";

/** The site navigation: one ink-outlined link per screen. Plain links, so it works with the keyboard and without scripts. */
export function NavView({ pathname }: { pathname: string | null | undefined }) {
  return (
    <nav aria-label="Main">
      <ul className="nav-bar">
        {NAV_ITEMS.map((item) => {
          const current = isCurrentPage(pathname, item.href);
          return (
            <li key={item.href}>
              <Link href={item.href} {...(current ? { "aria-current": "page" as const } : {})}>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function NavBar() {
  return <NavView pathname={usePathname()} />;
}
