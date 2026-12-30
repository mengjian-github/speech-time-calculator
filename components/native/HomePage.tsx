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
              {renderBody(item.body, "it.")}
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
        {section.id === "paragraph-timecodes" && section.table ? (
          <ParagraphTimeline rows={section.table.rows} />
        ) : null}
      </div>
    </section>
  );
}

function parseTime(value: string): number {
  const [minutes, seconds] = value.split(":").map(Number);
  return (minutes || 0) * 60 + (seconds || 0);
}

function formatTime(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** A code-drawn timeline of the paragraph start markers in the section's own
 *  table: one coral bar per passage's speaking time, a pale block for its
 *  pause, and the start marker above each bar. */
function ParagraphTimeline({ rows }: { rows: { cells: string[] }[] }) {
  const passages = rows.map((row) => {
    const [n, , speaks, pause, starts] = row.cells;
    return {
      n: n ?? "",
      speaks: parseTime(speaks ?? "00:00"),
      pause: parseTime(pause ?? "00:00"),
      start: parseTime(starts ?? "00:00"),
    };
  });
  const last = passages[passages.length - 1];
  const total = last ? last.start + last.speaks : 0;
  if (!passages.length || total <= 0) return null;

  const left = 24;
  const right = 796;
  const scale = (right - left) / total;
  const x = (seconds: number) => left + seconds * scale;
  const ticks = Array.from({ length: Math.floor(total / 30) + 1 }, (_, i) => i * 30);
  const startsLabel = passages.map((p) => formatTime(p.start)).join(" · ");
  const endLabel = formatTime(total);

  return (
    <figure className="timeline-figure">
      <div className="ss-scroll timeline-scroll">
      <svg
        viewBox="0 0 820 128"
        role="img"
        aria-label={`Paragraph timeline: start markers at ${startsLabel}; the run ends at ${endLabel}. Each coral bar is one passage's speaking time and each pale block is the pause after it.`}
      >
        {passages.map((p) => {
          const speakX = x(p.start);
          const speakW = Math.max(p.speaks * scale, 1);
          const pauseW = p.pause * scale;
          const labelX = Math.min(speakX, right);
          const anchor = speakX + 110 > right ? "end" : "start";
          return (
            <g key={p.n}>
              <text x={labelX} y={36} textAnchor={anchor} className="timeline-label">
                {`P${p.n} · ${formatTime(p.start)}`}
              </text>
              <rect x={speakX} y={48} width={speakW} height={32} rx={3} className="timeline-seg" />
              {p.pause > 0 ? (
                <>
                  <rect
                    x={speakX + speakW}
                    y={48}
                    width={pauseW}
                    height={32}
                    rx={3}
                    className="timeline-pause"
                  />
                  {pauseW > 28 ? (
                    <text
                      x={speakX + speakW + pauseW / 2}
                      y={64}
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="timeline-pause-text"
                    >
                      {`${p.pause}s`}
                    </text>
                  ) : null}
                </>
              ) : null}
            </g>
          );
        })}
        <line x1={left} y1={92} x2={right} y2={92} className="timeline-axis" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={88} x2={x(t)} y2={96} className="timeline-axis" />
            <text
              x={x(t)}
              y={114}
              textAnchor={t === 0 ? "start" : t === total ? "end" : "middle"}
              className="timeline-tick"
            >
              {formatTime(t)}
            </text>
          </g>
        ))}
      </svg>
      </div>
      <figcaption>
        Start markers at {startsLabel}. Each coral bar is one passage’s speaking time, the pale blocks
        are the pauses after it, and the run ends at {endLabel}.
      </figcaption>
    </figure>
  );
}
