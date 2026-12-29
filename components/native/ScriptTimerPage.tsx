import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import { DocHeader, DocRelated, DocSections, DocShell } from "./DocPage";
import ScriptTimerTool from "./ScriptTimerTool";

/** "Script Timer: Fit Your Script to Its Time Slot": the same reading column,
 *  sections and related-links close as the site's other content pages, with
 *  the tool between the header and the sections. */
export default function ScriptTimerPage({ content }: { content: PageContent }) {
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} />
          <ScriptTimerTool />
          <DocSections sections={content.sections} />
          <DocRelated
            links={[
              {
                label: "How Many Words Is a 5-Minute Speech?",
                href: "/how-many-words-is-a-5-minute-speech/",
              },
              { label: "Convert AI PDF to Word guide", href: "/convert-ai-pdf-to-word/" },
              { label: "Pricing", href: "/pricing/" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
