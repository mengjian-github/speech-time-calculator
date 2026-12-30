import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import SpeechTool from "./SpeechTool";
import { uiStringsFor } from "@/lib/ui-strings";
import siteConfig from "@/lib/site-config.json";
import { renderCopy, renderBody } from "@/lib/render-copy";
import type { NativeRouteProps } from "./registry";
import type { PageSection } from "@/lib/content";

const language = siteConfig.language ?? "en";

/** The home page: the tool first, on the navy stage band, then the approved
 *  sections in content/home.json's own order, ending back at the tool. */
export default function HomePage({ content }: NativeRouteProps) {
  const faq = content.faq ?? [];
  const closingLabel = content.ctas[0]?.label ?? content.h1;
  const strings = uiStringsFor(language);
  const updatedAt =
    (siteConfig.routes.find((r) => r.path === "/") as { lastModified?: string } | undefined)?.lastModified ??
    "2026-12-23";
  const updatedLabel = new Date(`${updatedAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <SiteHeader />
      <main id="main">
        <div className="stage-band">
          <div className="chrome-width stage-inner">
            <h1 className="stage-title">{content.h1}</h1>
            <SpeechTool strings={strings} />
            <p className="stage-lede">{renderCopy(content.heroText, "hero.")}</p>
            <div className="stage-ctas">
              {content.ctas.map((cta) => (
                <Link
                  key={cta.href + cta.label}
                  href={cta.href}
                  className={cta.primary ? "cta-primary" : "stage-quiet-link"}
                >
                  {cta.label}
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className="page-body">
          {content.sections.map((section, index) => (
            <Section key={section.id} section={section} faq={faq} closingLabel={closingLabel} tone={index % 2 === 1} />
          ))}
          <div className="chrome-width home-inner">
            <p>
              Already have a script and need it to fit a fixed slot? Paste it into the{" "}
              <a href="/script-timer/">script timer</a> to check its timing and paragraph timecodes.
            </p>
            <p className="home-updated">
              Last updated: <time dateTime={updatedAt}>{updatedLabel}</time>
            </p>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

/** Depth sections: approved copy stays on the page, folded under its own
 *  heading so the home reads in a few screens; the FAQ keeps the questions. */
const depthSectionIds = new Set([
  "word-budget-planning",
  "pace-comparison",
  "paragraph-timecodes",
  "counting-rules",
  "local-and-honest",
]);

function Section({
  section,
  faq,
  closingLabel,
  tone,
}: {
  section: PageSection;
  faq: { question: string; answer: string }[];
  closingLabel: string;
  tone: boolean;
}) {
  const isClosing = section.id === "try-again";
  const isDepth = depthSectionIds.has(section.id);

  const inner = (
    <>
      <div className="section-body">{renderBody(section.body, "s.")}</div>

      {isDepth ? (
        <p className="section-link">
          <a href="#faq">More timing questions? See the FAQ below.</a>
        </p>
      ) : null}

      {section.id === "faq" ? (
        <dl className="faq-list">
          {faq.map((item) => (
            <div key={item.question} className="faq-item">
              <dt>{item.question}</dt>
              <dd>{renderCopy(item.answer, "f.")}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {section.steps ? (
        <ol className="section-steps">
          {section.steps.map((step) => (
            <li key={step.title}>
              <h3>{step.title}</h3>
              <p>{renderCopy(step.body, "st.")}</p>
            </li>
          ))}
        </ol>
      ) : null}

      {section.items ? (
        <ul className="section-items">
          {section.items.map((item) => (
            <li key={item.title}>
              <h3>{item.title}</h3>
              <p>{renderCopy(item.body, "it.")}</p>
            </li>
          ))}
        </ul>
      ) : null}

      {section.table ? (
        <div className="ss-scroll section-table-wrap">
          <table className="section-table">
            {section.table.caption ? <caption>{section.table.caption}</caption> : null}
            <thead>
              <tr>
                {section.table.columns.map((col) => (
                  <th key={col} scope="col">{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.table.rows.map((row, i) => (
                <tr key={i}>
                  {row.cells.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {isClosing ? (
        <div className="closing">
          <a className="cta-primary" href="#tool">{closingLabel}</a>
        </div>
      ) : null}
    </>
  );

  return (
    <section id={section.id} className={`home-section${tone ? " home-section-alt" : ""}${isClosing ? " home-section-closing" : ""}`}>
      <div className="chrome-width home-inner">
        {isDepth ? (
          <details className="home-depth">
            <summary>
              <h2>{section.title}</h2>
              <span className="home-depth-hint">Show details</span>
            </summary>
            {inner}
          </details>
        ) : (
          <>
            <h2>{section.title}</h2>
            {inner}
          </>
        )}
        {section.id === "pace-comparison" ? (
          <figure className="pace-band-figure">
            <img
              src="/images/pace-band.png"
              alt="The same 300-word script laid along a minute ruler as coral speaking bands at 130, 150 and 180 WPM, with short pause gaps between bands."
              width={1600}
              height={420}
              loading="lazy"
            />
          </figure>
        ) : null}
      </div>
    </section>
  );
}
