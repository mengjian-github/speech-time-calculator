import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { DocFaq, DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";

/** Refund Policy: one reading column, sections in the approved order. */
export default function RefundPage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} />
          <DocSections sections={content.sections} />
          {content.faq?.length ? <DocFaq faq={content.faq} /> : null}
          <DocRelated
            links={[
              { label: "Terms of Service", href: "/terms/" },
              { label: "Contact us", href: "/contact/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
