import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { DocFaq, DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";

/** Terms of Service: one reading column, sections in the approved order. */
export default function TermsPage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} checkedLabel={uiStringsFor(content.language ?? "en").lastUpdated} />
          <DocSections sections={content.sections} />
          {content.faq?.length ? <DocFaq faq={content.faq} /> : null}
          <DocRelated
            links={[
              { label: "Privacy Policy", href: "/privacy/" },
              { label: "Refund Policy", href: "/refund/" },
              { label: "Contact", href: "/contact/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
