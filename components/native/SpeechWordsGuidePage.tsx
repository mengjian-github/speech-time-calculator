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
          {content.faq?.length ? (
            <DocFaq
              faq={content.faq}
              aside={
                <div className="ss-aside-card">
                  <h3>Turn any script into a timed budget</h3>
                  <p>
                    Paste your script into the{" "}
                    <a href="/#tool">speech time calculator</a> and it applies the same
                    pace-and-pause arithmetic to your own words. The count stays in
                    your browser. Working from an AI-generated PDF instead? Our{" "}
                    <a href="/convert-ai-pdf-to-word/">guide to converting an AI PDF to Word</a>{" "}
                    covers export, cleanup and timing the finished script. If you
                    already have a draft and only want its runtime, our{" "}
                    <a href="/script-timer/">script timer</a> gives you the
                    timing and timecodes without changing a word.
                  </p>
                </div>
              }
            />
          ) : null}
          <DocRelated
            links={[
              { label: "Script timer: fit your script to its time slot", href: "/script-timer/" },
              { label: "Convert AI PDF to Word guide", href: "/convert-ai-pdf-to-word/" },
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
