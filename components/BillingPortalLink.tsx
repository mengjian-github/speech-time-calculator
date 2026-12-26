"use client";

import { useState } from "react";

/**
 * The page-level way to manage or cancel a subscription: marked
 * data-shipsite-billing-portal and pointing at GET /api/pay/portal. With
 * JavaScript it fetches the portal session and follows its hosted URL;
 * without it the Worker's `?redirect=1` form 302s to the same place.
 */
export function BillingPortalLink({
  label = "Manage subscription",
  className,
  style,
}: {
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <a
      href="/api/pay/portal?redirect=1"
      data-shipsite-billing-portal="true"
      className={className}
      style={style}
      aria-busy={busy}
      onClick={async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
          const res = await fetch("/api/pay/portal", {
            headers: { accept: "application/json" },
            credentials: "same-origin",
          });
          if (res.ok) {
            const data = (await res.json()) as { url?: string };
            if (typeof data.url === "string" && data.url) {
              window.location.assign(data.url);
              return;
            }
          }
          if (res.status === 401) {
            window.location.assign(
              `/api/auth/google/start?returnTo=${encodeURIComponent("/pricing/")}`,
            );
            return;
          }
        } catch {
          /* fall through to the plain navigation */
        }
        window.location.assign("/api/pay/portal?redirect=1");
      }}
    >
      {label}
    </a>
  );
}
