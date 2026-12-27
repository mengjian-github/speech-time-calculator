import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { DocFaq, DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";

/** "How Many Words Is a 5-Minute Speech?" guide: the same reading column,
 *  sections, FAQ and related-links close as the site's other content pages. */
export default function SpeechWordsGuidePage({ content }: { content: PageContent }) {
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
              { label: "Script Timer", href: "/script-timer/" },
              { label: "Pricing", href: "/pricing/" },
              { label: "Contact", href: "/contact/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
