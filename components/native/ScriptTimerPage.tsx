import Link from "next/link";

import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent, PageSection } from "@/lib/content";
import { renderBody, renderCopy } from "@/lib/render-copy";
import ScriptTimerTool from "./ScriptTimerTool";
import { DocFaq, DocHeader, DocShell } from "./DocPage";

/** /script-timer/ — "Script Timer: From Word Count to Run Time". The guide
 *  family's reading column and section components, with the home calculator's
 *  engine preset on the first screen (no new tool, no sign-in, no upload). */
export default function ScriptTimerPage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} />
          <ScriptTimerTool />
          <ScriptTimerSections sections={content.sections} />
          {content.faq?.length ? <DocFaq faq={content.faq} /> : null}
          <p className="doc-related">
            <Link href="/#tool">Speech Time Calculator</Link>
            <span aria-hidden="true"> · </span>
            <Link href="/how-many-words-is-a-5-minute-speech/">How Many Words Is a 5-Minute Speech?</Link>
          </p>
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}

/** The page's sections in order. A section whose body carries the page's
 *  markdown table renders that table as the section's aside (the guide
 *  family's DataTable), the rest of the prose on the reading column. */
function ScriptTimerSections({ sections }: { sections: PageSection[] }) {
  return (
    <>
      {sections.map((section) => (
        <ScriptTimerSection key={section.id} section={section} />
      ))}
    </>
  );
}

const TABLE_START = /^\|/;

function splitTable(body: string): { prose: string; tableLines: string[] } | null {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => TABLE_START.test(line.trim()));
  if (start === -1) return null;
  let end = start;
  while (end < lines.length && TABLE_START.test(lines[end].trim())) end += 1;
  const tableLines = lines.slice(start, end);
  const header = tableLines[0].split("|").filter((cell) => cell.trim() !== "");
  const firstRow = tableLines[1].split("|").filter((cell) => cell.trim() !== "");
  if (header.length < 2 || firstRow.length !== header.length) return null;
  return {
    prose: [...lines.slice(0, start), ...lines.slice(end)].join("\n").trim(),
    tableLines,
  };
}

function MarkdownTable({ lines }: { lines: string[] }) {
  const cells = (line: string) =>
    line.split("|").map((cell) => cell.trim()).filter((cell) => cell !== "");
  const columns = cells(lines[0]);
  const rows = lines.slice(2).map(cells);
  return (
    <div className="ss-scroll doc-table-wrap">
      <table className="doc-table">
        <thead>
          <tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <th scope="row">{row[0]}</th>
              {row.slice(1).map((cell, cellIndex) => <td key={cellIndex}>{renderCopy(cell)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScriptTimerSection({ section }: { section: PageSection }) {
  const split = section.body ? splitTable(section.body) : null;
  const body = split ? split.prose : section.body;
  const points = section.items?.length ? section.items : null;

  return (
    <section className="doc-section" id={section.id} data-reading={split ? "with-aside" : undefined}>
      <div className="doc-col">
        <h2>{section.title}</h2>
        {body ? renderBody(body) : null}
        {points && points.length > 0 ? (
          <ul className="doc-items">
            {points.map((item) => (
              <li key={item.title}>
                <h3>{item.title}</h3>
                {renderBody(item.body)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {split ? (
        <aside className="ss-aside" data-reading-aside="table" aria-label="Table">
          <MarkdownTable lines={split.tableLines} />
        </aside>
      ) : null}
    </section>
  );
}

function cellsOf(line: string): string[] {
  return line.split("|").map((cell) => cell.trim()).filter((cell) => cell !== "");
}
