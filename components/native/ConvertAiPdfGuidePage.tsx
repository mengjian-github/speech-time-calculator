import type { ReactNode } from "react";

import rawContent from "@/content/convert-ai-pdf-to-word.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { PageContent, PageSection } from "@/lib/content";
import { DocHeader, DocRelated, DocShell } from "./DocPage";

/** Inline copy: [label](href), **bold** and `inline code`, words unchanged. */
function renderInline(text: string, keyPrefix = ""): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    if (match[1] !== undefined) {
      nodes.push(
        <a key={`${keyPrefix}l${i}`} href={match[2]}>
          {match[1]}
        </a>,
      );
    } else if (match[3] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}b${i}`}>{match[3]}</strong>);
    } else if (match[4] !== undefined) {
      nodes.push(<code key={`${keyPrefix}c${i}`}>{match[4]}</code>);
    }
    last = pattern.lastIndex;
    i += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Body blocks: numbered source steps become an ordered list; paragraphs keep their words. */
function renderGuideBody(text: string): ReactNode[] {
  return text.split("\n\n").map((block, i) => {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length > 0 && lines.every((line) => /^\d+\.\s+/.test(line))) {
      return (
        <ol key={`b${i}`} className="guide-steps">
          {lines.map((line, j) => (
            <li key={j}>{renderInline(line.replace(/^\d+\.\s+/, ""), `b${i}.${j}.`)}</li>
          ))}
        </ol>
      );
    }
    return <p key={`b${i}`}>{renderInline(block)}</p>;
  });
}

/** Same reading column + proof aside structure as DocSection on the sibling guide. */
function GuideSection({ section }: { section: PageSection }) {
  const points = section.items?.length ? section.items : null;
  const first = points?.[0] ?? null;
  const rest = points ? points.slice(1) : null;

  return (
    <section
      className="doc-section"
      id={section.id}
      data-reading={first ? "with-aside" : undefined}
    >
      <div className="doc-col">
        <h2>{section.title}</h2>
        {section.body ? renderGuideBody(section.body) : null}
        {rest && rest.length > 0 ? (
          <ul className="doc-items">
            {rest.map((item) => (
              <li key={item.title}>
                <h3>{item.title}</h3>
                {renderGuideBody(item.body)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {first ? (
        <aside className="ss-aside" data-reading-aside="card" aria-label="Key points">
          <div className="ss-aside-card">
            <h3>{first.title}</h3>
            {renderGuideBody(first.body)}
          </div>
        </aside>
      ) : null}
    </section>
  );
}

/** "Convert AI PDF to Word" guide: renders the approved content words with the
 *  site's shared header, footer, reading sections, tables/keys and related links. */
export default function ConvertAiPdfGuidePage({ content: sanitized }: { content: PageContent }) {
  // Render the author's file directly so no sanitizer or copy rewrite touches its words.
  void sanitized;
  const content = rawContent as PageContent;
  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader content={content} />
          {content.sections.map((section) => (
            <GuideSection key={section.id} section={section} />
          ))}
          <DocRelated
            links={[
              { label: "How Many Words Is a 5-Minute Speech?", href: "/how-many-words-is-a-5-minute-speech/" },
              { label: "Speech Time Calculator", href: "/#tool" },
            ]}
          />
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
