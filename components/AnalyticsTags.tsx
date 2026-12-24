"use client";

import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

// Owner analytics: one script tag per configured vendor, appended to
// document.head in the browser, on a production build only. Nothing is
// rendered on the server, so the preview and the dev Worker carry no vendor
// request. Every address here is either a vendor endpoint written by this
// file (GA4, Clarity, GTM, Cloudflare's beacon) or read from the config's
// analyticsTags (Plausible); this file names no address of its own beyond
// those four vendor hosts. The vendors' own bootstrap (dataLayer, gtag,
// clarity, gtm) is ordinary code below, never script text, so the
// Content-Security-Policy needs no inline script for it.

type AnalyticsTags = {
  ga4?: string | null;
  clarity?: string | null;
  gtm?: string | null;
  cloudflare?: string | null;
  plausible?: { src?: string; domain?: string } | null;
};

const tags = ((siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags ??
  null) as AnalyticsTags | null;

/** One vendor script, guarded by a stable marker so a second mount (or a
 *  re-run) appends nothing twice. */
function appendScript(
  src: string,
  attribute: { name: string; value: string } | null,
  head: HTMLHeadElement,
): void {
  if (!src) return;
  if (head.querySelector(`script[data-analytics-src="${src}"]`)) return;
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  if (attribute) script.setAttribute(attribute.name, attribute.value);
  script.setAttribute("data-analytics-src", src);
  head.appendChild(script);
}

export function AnalyticsTags(): null {
  useEffect(() => {
    // Measurement of the live site only: the preview, the dev Worker and any
    // local build stay free of the owner's tags (lib/site-config.ts's
    // isProductionBuild reads the same compile-time flag).
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (!tags) return;

    const head = document.head;
    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: (...args: unknown[]) => void;
    };

    // Google Analytics 4.
    if (tags.ga4) {
      const ga4 = tags.ga4;
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", ga4);
      appendScript(
        `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`,
        null,
        head,
      );
    }

    // Microsoft Clarity.
    if (tags.clarity) {
      const clarity = tags.clarity;
      w.clarity =
        w.clarity ||
        function clarityQueue() {
          const queue = (w.clarity as unknown as { q?: unknown[] }) || {};
          queue.q = queue.q || [];
          queue.q.push(arguments);
        };
      appendScript(
        `https://www.clarity.ms/tag/${encodeURIComponent(clarity)}`,
        null,
        head,
      );
    }

    // Google Tag Manager.
    if (tags.gtm) {
      const gtm = tags.gtm;
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(
        `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtm)}`,
        null,
        head,
      );
    }

    // Cloudflare Web Analytics beacon.
    if (tags.cloudflare) {
      appendScript(
        "https://static.cloudflareinsights.com/beacon.min.js",
        {
          name: "data-cf-beacon",
          value: JSON.stringify({ token: tags.cloudflare }),
        },
        head,
      );
    }

    // Plausible: the src comes from the config, never from this file, and a
    // src that is not https: is skipped instead of requested.
    if (tags.plausible?.src) {
      try {
        if (new URL(tags.plausible.src).protocol === "https:") {
          const domain = tags.plausible.domain;
          appendScript(
            tags.plausible.src,
            domain ? { name: "data-domain", value: domain } : null,
            head,
          );
        }
      } catch {
        /* not a URL: skip it */
      }
    }
  }, []);

  return null;
}
