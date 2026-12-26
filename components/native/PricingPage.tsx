"use client";
import { useState } from "react";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent, PageSection } from "@/lib/content";
import siteConfig from "@/lib/site-config.json";
import { renderBody, renderCopy } from "@/lib/render-copy";
import { DocFaq, DocHeader, DocRelated, DocShell } from "./DocPage";

/** The date the pricing was last checked, from the route's own
 *  lastModified in site-config, shown as a visible <time> marker. */
function updatedMarker(routePath: string) {
  const updatedAt =
    (siteConfig.routes.find((route) => route.path === routePath) as
      | { lastModified?: string }
      | undefined)?.lastModified ?? "2026-12-23";
  const label = new Date(`${updatedAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  return (
    <p className="home-updated">
      Last updated: <time dateTime={updatedAt}>{label}</time>
    </p>
  );
}

/** The plan cards: price, entitlements and the one action each plan offers.
 *  Every paid plan carries its own checkout link; both the monthly and the
 *  annual tier sets are in the page's HTML and the billing toggle only picks
 *  which set shows. The free plan opens the calculator. */
function PlanCards({ section, period }: { section: PageSection; period: "month" | "year" }) {
  const plans = section.items ?? [];
  return (
    <section className="doc-section plans-section" id={section.id}>
      <h2>{section.title}</h2>
      {section.body ? <p className="plans-lede">{renderBody(section.body)}</p> : null}
      <div className="plan-grid">
        {plans.map((plan, index) => (
          <article
            key={plan.title}
            className={index === 1 ? "plan-card plan-featured" : "plan-card"}
          >
            <h3 className="plan-name">{plan.title}</h3>
            <div className="plan-entitlements">
              {renderBody(plan.body, `plan${index}.`).map((node, i) => (
                <p key={`e${i}`}>{node}</p>
              ))}
            </div>
            {index === 0 ? (
              <a className="btn btn-primary plan-cta" href="/#tool">
                Use the free calculator
              </a>
            ) : (
              <>
                {(["month", "year"] as const).map((p) => {
                  const planId = p === "year" ? "pro-annual" : "pro";
                  return (
                    <a
                      key={planId}
                      className={`btn btn-primary plan-cta${p === period ? "" : " plan-cta-alt"}`}
                      href={`/api/pay/checkout?plan=${planId}`}
                      data-shipsite-checkout={planId}
                      data-product={planId}
                      data-shipsite-cta="plans"
                      data-shipsite-moment="page"
                    >
                      {p === "year" ? "Get Pro Annual" : "Get Pro"}
                    </a>
                  );
                })}
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function PlanTable({ section }: { section: PageSection }) {
  const table = section.table;
  if (!table) return null;
  return (
    <section className="doc-section" id={section.id}>
      <h2>{section.title}</h2>
      {section.body ? <p className="doc-body">{renderBody(section.body)}</p> : null}
      {table.lastCheckedAt ? (
        <p className="table-checked">
          <time dateTime={table.lastCheckedAt}>Checked {table.lastCheckedAt}</time>
        </p>
      ) : null}
      <div className="ss-scroll doc-table-wrap">
        <table className="doc-table">
          {table.caption ? <caption>{table.caption}</caption> : null}
          <thead>
            <tr>
              {table.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index}>
                {row.cells.map((cell, cellIndex) =>
                  cellIndex === 0 ? (
                    <th key={cellIndex} scope="row">
                      {renderCopy(cell)}
                    </th>
                  ) : (
                    <td key={cellIndex}>{renderCopy(cell)}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Pricing: the plan cards, the comparison table, the shared-trust note,
 *  then the FAQ and the way back to the calculator. */
export default function PricingPage({ content }: { content: PageContent }) {
  // The billing period both plan sets are rendered with. The visible set
  // toggles client-side; both checkout links stay in the HTML either way.
  const [period, setPeriod] = useState<"month" | "year">("month");
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} />
          <div className="pricing-body">
          {content.sections.map((section) =>
            section.id === "plans" && section.items?.length ? (
              <PlanCards key={section.id} section={section} period={period} />
            ) : section.id === "comparison" && section.table ? (
              <PlanTable key={section.id} section={section} />
            ) : (
              <section key={section.id} className="doc-section" id={section.id}>
                <h2>{section.title}</h2>
                {section.body ? renderBody(section.body) : null}
                {section.items?.length && !section.table ? (
                  <ul className="doc-items">
                    {section.items.map((item) => (
                      <li key={item.title}>
                        <h3>{item.title}</h3>
                        {item.body ? renderBody(item.body) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {section.table ? (
                  <div className="ss-scroll doc-table-wrap">
                    <table className="doc-table">
                      {section.table.caption ? (
                        <caption>{section.table.caption}</caption>
                      ) : null}
                      <thead>
                        <tr>
                          {section.table.columns.map((column) => (
                            <th key={column} scope="col">
                              {column}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {section.table.rows.map((row, index) => (
                          <tr key={index}>
                            {row.cells.map((cell, cellIndex) =>
                              cellIndex === 0 ? (
                                <th key={cellIndex} scope="row">
                                  {renderCopy(cell)}
                                </th>
                              ) : (
                                <td key={cellIndex}>{renderCopy(cell)}</td>
                              ),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>
            ),
          )}
          {content.faq?.length ? <DocFaq faq={content.faq} /> : null}
          {updatedMarker("/pricing/")}
          </div>
          <DocRelated content={content} />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
