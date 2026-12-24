import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { DocFaq, DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";

/** Cookies Policy: one reading column, sections in the approved order. */
export default function CookiesPage({ content }: { content: PageContent }) {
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
              { label: "Privacy Policy", href: "/privacy/" },
              { label: "Terms of Service", href: "/terms/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
