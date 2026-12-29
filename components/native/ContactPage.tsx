import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { PageContent, PageSection } from "@/lib/content";
import { uiStringsFor } from "@/lib/ui-strings";
import { renderBody, renderCopy } from "@/lib/render-copy";
import { ContactForm } from "@/components/native/ContactForm";
import { DocFaq, DocHeader, DocSections, DocShell } from "./DocPage";

/** One section of the contact page: the topic the visitor came with, or a
 *  policy section from the page's own copy. */
function ContactSection({ section }: { section: PageSection }) {
  return (
    <section className="doc-section" id={section.id}>
      <h2>{section.title}</h2>
      {section.body ? renderBody(section.body) : null}
      {section.items?.length ? (
        <ul className="doc-items">
          {section.items.map((item) => (
            <li key={item.title}>
              <h3>{item.title}</h3>
              {item.body ? renderBody(item.body) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Contact: the message form first (where the eye lands), the address beside
 *  it, the response times and the FAQ below. */
export default function ContactPage({ content }: { content: PageContent }) {
  const strings = uiStringsFor("en");
  const address = "hello@speech-time-calculator.com";

  return (
    <>
      <SiteHeader />
      <main id="main" className="page-main">
        <DocShell>
          <DocHeader
            content={content}
            checkedLabel={uiStringsFor(content.language ?? "en").lastUpdated}
          />
          <div className="contact-layout">
            <div className="contact-form-col">
              <ContactForm
                labels={{
                  name: strings.contactName,
                  email: strings.contactEmail,
                  subject: strings.contactSubject,
                  message: strings.contactMessage,
                  send: strings.contactSend,
                  sending: strings.contactSending,
                  sent: strings.contactSent,
                  failed: strings.contactFailed,
                }}
              />
            </div>
            <aside className="contact-aside">
              <h2>{strings.contactAsideTitle}</h2>
              <p className="contact-address">
                <span className="contact-address-label">
                  {strings.contactAddressLabel}
                </span>
                <a href={`mailto:${address}`}>{address}</a>
              </p>
              <p className="doc-body">{strings.contactReplyNote}</p>
              <p className="doc-body">{strings.contactHours}</p>
            </aside>
          </div>
          {content.sections.map((section) => (
            <ContactSection key={section.id} section={section} />
          ))}
          {content.faq?.length ? <DocFaq faq={content.faq} /> : null}
        </DocShell>
      </main>
      <SiteFooter />
    </>
  );
}
