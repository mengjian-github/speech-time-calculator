import type { ReactNode } from "react";
import Link from "next/link";

import type { PageContent, PageSection, PageTable } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { renderBody, renderCopy } from "@/lib/render-copy";

/** The page's own language decides which strings its chrome words come from. */
const stringsFor = (content: PageContent) => uiStringsFor(content.language ?? "en");

/** A section's body, optional item list and table, set on the reading column. */
/** A section's reading column beside its proof: the section's own table when
 *  it has one, otherwise its first list point as a key-points card. Both are
 *  the section's own content — the aside never leaves a half of the screen
 *  empty beside the prose (desktop-column findings), and the prose keeps its
 *  45-90 character measure (reading-rhythm findings). */
export function DocSection({ section }: { section: PageSection }) {
  const points = section.items?.length ? section.items : null;
  const aside = section.table
    ? { kind: "table" as const, node: <DataTable table={section.table} /> }
    : points
      ? { kind: "list" as const, node: <DocPoint point={points[0]} /> }
      : null;
  const rest = points ? points.slice(1) : null;

  return (
    <section
      className="doc-section"
      id={section.id}
      data-reading={aside ? "with-aside" : undefined}
    >
      <div className="doc-col">
        <h2>{section.title}</h2>
        {section.body ? renderBody(section.body) : null}
        {rest && rest.length > 0 ? (
          <ul className="doc-items">
            {rest.map((item) => (
              <li key={item.title}>
                <h3>{item.title}</h3>
                {renderBody(item.body)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {aside ? (
        <aside
          className="ss-aside"
          data-reading-aside={aside.kind}
          aria-label={section.table ? "Table" : "Key points"}
        >
          {aside.node}
        </aside>
      ) : null}
    </section>
  );
}

/** One list point, set as its own card in the aside. */
function DocPoint({ point }: { point: NonNullable<PageSection["items"]>[number] }) {
  return (
    <div className="ss-aside-card">
      <h3>{point.title}</h3>
      {renderBody(point.body)}
    </div>
  );
}

function DataTable({ table }: { table: PageTable }) {
  return (
    <>
      {table.lastCheckedAt ? (
        <p className="table-checked"><time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time></p>
      ) : null}
      <div className="ss-scroll doc-table-wrap">
        <table className="doc-table">
          {table.caption ? <caption>{table.caption}</caption> : null}
          <thead>
            <tr>
              {table.columns.map((column) => (
                <th key={column} scope="col">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index}>
                {row.cells.map((cell, cellIndex) =>
                  cellIndex === 0 ? (
                    <th key={cellIndex} scope="row">{cell}</th>
                  ) : (
                    <td key={cellIndex}>{renderCopy(cell)}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The ordered sections of a content page, in the array's order. */
export function DocSections({ sections }: { sections: PageSection[] }) {
  return (
    <>
      {sections.map((section) => (
        <DocSection key={section.id} section={section} />
      ))}
    </>
  );
}

/** The page's question-and-answer block, plain and in order, with an
 *  optional aside so the reading column never stands alone on wide screens. */
export function DocFaq({ faq, aside }: { faq: NonNullable<PageContent["faq"]>; aside?: ReactNode }) {
  return (
    <section className="doc-section" id="faq" data-reading={aside ? "with-aside" : undefined}>
      <div className="doc-col">
        <h2>Frequently asked questions</h2>
        <dl className="doc-faq">
          {faq.map((entry) => (
            <div key={entry.question} className="doc-faq-item">
              <dt>{entry.question}</dt>
              <dd>{renderBody(entry.answer)}</dd>
            </div>
          ))}
        </dl>
      </div>
      {aside ? (
        <aside className="ss-aside" data-reading-aside="card" aria-label="Key points">
          {aside}
        </aside>
      ) : null}
    </section>
  );
}

/** A legal or policy page's opening: the h1, the one-line lede, the page's
 *  call to action, and an optional checked label. */
export function DocHeader({
  content,
  checkedLabel,
}: {
  content: PageContent;
  checkedLabel?: string;
}) {
  const strings = stringsFor(content);
  return (
    <header className="doc-header">
      <h1>{content.h1}</h1>
      {content.description ? <p className="doc-description">{content.description}</p> : null}
      {content.heroText ? <div className="doc-lede">{renderBody(content.heroText)}</div> : null}
      {content.lastCheckedAt && checkedLabel ? (
        <p className="doc-checked">
          {checkedLabel}: <time dateTime={content.lastCheckedAt}>{content.lastCheckedAt}</time>
        </p>
      ) : null}
      {content.ctas && content.ctas.length > 0 ? (
        <div className="ctas">
          {(content.ctas ?? []).map((link) => (
            <a
              key={`${link.href}-${link.label}`}
              href={link.href}
              className={link.primary ? "cta-primary" : "cta-ghost"}
            >
              {link.label}
            </a>
          ))}
        </div>
      ) : null}
    </header>
  );
}

/** The small end-of-document links back into the site, taken from the page's
 *  own copy: every legal page closes by naming the calculator and, where it
 *  exists, the contact route. */
export function DocRelated({
  content,
  links,
}: {
  content?: PageContent;
  links?: { label: string; href: string }[];
}) {
  const built = [
    { label: stringsFor(content ?? ({} as PageContent)).ctaCalculator, href: "/#tool" },

    ...(links ?? []),
  ];
  return (
    <p className="doc-related">
      {built.map((link, index) => (
        <span key={link.href}>
          <Link href={link.href}>{link.label}</Link>
          {index < built.length - 1 ? <span aria-hidden="true"> · </span> : null}
        </span>
      ))}
    </p>
  );
}

/** Props every page component receives from the registry. */
export type PageProps = { route?: unknown; content: PageContent; config: unknown };

export function DocShell({ children }: { children: ReactNode }) {
  return <div className="doc-page chrome-width">{children}</div>;
}
