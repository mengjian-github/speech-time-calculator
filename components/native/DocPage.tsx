import type { ReactNode } from "react";
import Link from "next/link";

import type { PageContent, PageSection, PageTable } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { renderBody, renderCopy } from "@/lib/render-copy";

/** The page's own language decides which strings its chrome words come from. */
const stringsFor = (content: PageContent) => uiStringsFor(content.language ?? "en");

/** A section's body, optional item list and table, set on the reading column. */
export function DocSection({ section }: { section: PageSection }) {
  return (
    <section className="doc-section" id={section.id}>
      <h2>{section.title}</h2>
      {section.body ? renderBody(section.body) : null}
      {section.items ? (
        <ul className="doc-items">
          {section.items.map((item) => (
            <li key={item.title}>
              <h3>{item.title}</h3>
              {renderBody(item.body)}
            </li>
          ))}
        </ul>
      ) : null}
      {section.table ? <DataTable table={section.table} /> : null}
    </section>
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

/** The page's question-and-answer block, plain and in order. */
export function DocFaq({ faq }: { faq: NonNullable<PageContent["faq"]> }) {
  return (
    <section className="doc-section" id="faq">
      <h2>Frequently asked questions</h2>
      <dl className="doc-faq">
        {faq.map((entry) => (
          <div key={entry.question} className="doc-faq-item">
            <dt>{entry.question}</dt>
            <dd>{renderBody(entry.answer)}</dd>
          </div>
        ))}
      </dl>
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
      {content.heroText ? <p className="doc-lede">{renderBody(content.heroText)}</p> : null}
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
