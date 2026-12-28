"use client";

import { useState } from "react";

import { usePathname } from "next/navigation";

import { SiteEvents } from "@/components/SiteEvents";
import { AccountArea } from "@/components/AccountArea";

import { uiStringsFor } from "@/lib/ui-strings";
import siteConfig from "@/lib/site-config.json";

/** The shape the chrome reads: the generated config, narrowed to what the
 *  header and footer need. Every field is optional so a page may pass a
 *  smaller object; the runtime falls back to the site's own config. */
export type ChromeConfig = {
  routes?: { path?: string; role?: string }[];
  nav?: { label: string; href: string }[];
  footerGroups?: { title: string; links: { label: string; href: string }[] }[];
  footerNote?: string | null;
  brandName?: string;
  brandLogo?: string | null;
  language?: string;
};

/**
 * The shared header: brand on the left, the nav links grouped close behind
 * it (P28: never stretched evenly across the bar), the account at the right
 * end. On a phone the nav collapses into one menu drawer; every page also
 * sits in the footer.
 *
 * `config` is an optional prop so existing page call sites keep working; the
 * chrome falls back to the site's own generated config, which every page of
 * this site ships with. `usePathname` owns `aria-current`, so no page has to
 * pass a current path.
 */
export function SiteHeader({
  config = siteConfig,
  currentPath,
}: {
  config?: ChromeConfig;
  /** Optional explicit page path for callers that already know it (e.g. a
   *  frozen copy page); `usePathname` is the fallback. */
  currentPath?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathnameHook = usePathname();
  const pathname = currentPath ?? pathnameHook ?? "/";
  const t = uiStringsFor(config.language ?? "en");
  const nav = config.nav ?? [];
  const home = config.routes?.find((route) => route.role === "home");
  const brand = config.brandName ?? "Speech Time Calculator";
  const logo = config.brandLogo;

  return (
    <header className="site-header" data-chrome="header">
      <SiteEvents />
      <div className="chrome-width header-row">
        <a
          href={home?.path ?? "/"}
          className="brand"
          aria-label={t.brandHome ?? `Home — ${brand}`}
        >
          {logo ? (
            <img className="brand-logo" src={logo} alt="" width={28} height={28} />
          ) : (
            <span className="brand-mark" aria-hidden="true">{brand.slice(0, 1)}</span>
          )}
          <span className="brand-name">{brand}</span>
        </a>

        <button
          type="button"
          className="header-toggle"
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span aria-hidden="true" className="header-toggle-icon">
            {menuOpen ? "×" : "≡"}
          </span>
          <span className="header-toggle-label">{menuOpen ? "Close" : "Menu"}</span>
        </button>

        <nav
          id="main-nav"
          className={menuOpen ? "header-nav open" : "header-nav"}
          aria-label="Main"
        >
          {nav.map((item) => {
            const current =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <a
                key={item.href}
                href={item.href}
                className="header-link"
                aria-current={current ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </a>
            );
          })}
          {menuOpen ? (
            <div className="header-nav-account">
              <AccountArea layout="list" />
            </div>
          ) : null}
        </nav>

        <div className="header-account">
          <AccountArea />
        </div>
      </div>
    </header>
  );
}

/**
 * The shared footer: the site's link groups from `config.footerGroups` — one
 * group per column, so every published page is reachable — and the smallprint
 * note under them.
 */
export function SiteFooter({
  config = siteConfig,
  currentPath,
}: {
  config?: ChromeConfig;
  /** Optional explicit page path, mirroring `SiteHeader`. */
  currentPath?: string;
}) {
  void currentPath;
  const groups = config.footerGroups ?? [];
  const brand = config.brandName ?? "Speech Time Calculator";

  return (
    <footer className="site-footer" data-chrome="footer">
      <div className="chrome-width footer-grid">
        {groups.map((group) => (
          <nav key={group.title} className="footer-group" aria-label={group.title}>
            <h2 className="footer-heading">{group.title}</h2>
            <ul className="footer-links">
              {group.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="chrome-width footer-note">
        <p>{config.footerNote ?? `© ${new Date().getFullYear()} ${brand}.`}</p>
      </div>
    </footer>
  );
}
