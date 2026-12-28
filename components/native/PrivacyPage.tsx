import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { DocFaq, DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";

/** Privacy Policy: one reading column, sections in the approved order. */
export default function PrivacyPage({ content }: { content: PageContent }) {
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
              { label: "Terms of Service", href: "/terms/" },
              { label: "Cookies Policy", href: "/cookies/" },
              { label: "Contact", href: "/contact/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
