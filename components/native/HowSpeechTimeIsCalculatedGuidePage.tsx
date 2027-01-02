import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import siteConfig from "@/lib/site-config.json";
import type { PageContent } from "@/lib/content";
import { DocFaq, DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";

/** Last-updated date for this guide, from its route's lastModified in site-config. */
const updatedAt =
  (siteConfig.routes.find((r) => r.path === "/how-speech-time-is-calculated/") as
    | { lastModified?: string }
    | undefined)?.lastModified ?? "2027-01-02";
const updatedLabel = new Date(`${updatedAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

/** "How Speech Time Is Calculated" guide: the same reading column, sections,
 *  FAQ and related-links close as the site's other content pages, with the
 *  external primary sources kept inline in the approved copy. */
export default function HowSpeechTimeIsCalculatedGuidePage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} />
          <p className="home-updated">
            Last updated: <time dateTime={updatedAt}>{updatedLabel}</time>
          </p>
          <DocSections sections={content.sections} />
          {content.faq?.length ? (
            <DocFaq
              faq={content.faq}
              aside={
                <div className="ss-aside-card">
                  <h3>Check your own script</h3>
                  <p>
                    Paste your script into the{" "}
                    <a href="/#tool">Speech Time Calculator</a> and it applies this
                    exact formula — words × 60 ÷ words per minute + pause seconds —
                    as you type, entirely in your browser. Timing a sectioned script
                    against a fixed slot? The <a href="/script-timer/">script timer</a>{" "}
                    gives per-section time points. Planning a fixed slot instead? See{" "}
                    <a href="/how-many-words-is-a-5-minute-speech/">
                      how many words a 5-minute speech allows
                    </a>.
                  </p>
                </div>
              }
            />
          ) : null}
          <DocRelated
            links={[
              { label: "Speech Time Calculator", href: "/#tool" },
              { label: "Script timer: fit your script to its time slot", href: "/script-timer/" },
              { label: "How Many Words Is a 5-Minute Speech?", href: "/how-many-words-is-a-5-minute-speech/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
