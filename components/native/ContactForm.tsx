"use client";

import { useState } from "react";

import type { FormEvent } from "react";

/** The contact form: posts to the site's own Worker, which stores the message
 * in D1 and reports back through the status line. */
export function ContactForm({ labels }: {
  labels: { name?: string; email: string; message: string; subject: string; send: string; sending: string; sent: string; failed: string };
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setStatus(labels.sending);
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          subject: String(data.get("subject") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { stored?: boolean; error?: string };
      if (response.ok && body.stored) {
        setStatus(labels.sent);
        form.reset();
      } else {
        setStatus(body.error ? `${labels.failed} (${body.error})` : labels.failed);
      }
    } catch {
      setStatus(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="contact-form" data-shipsite-contact onSubmit={submit}>
      <div className="contact-field">
        <label htmlFor="contact-name">{labels.name ?? "Name"}</label>
        <input id="contact-name" name="name" type="text" autoComplete="name" />
      </div>
      <div className="contact-field">
        <label htmlFor="contact-email">{labels.email}</label>
        <input id="contact-email" name="email" type="email" required autoComplete="email" />
      </div>
      <div className="contact-field">
        <label htmlFor="contact-subject">{labels.subject}</label>
        <input id="contact-subject" name="subject" type="text" />
      </div>
      <div className="contact-field">
        <label htmlFor="contact-message">{labels.message}</label>
        <textarea id="contact-message" name="message" rows={7} required />
      </div>
      <button className="btn btn-primary contact-send" type="submit" disabled={busy} aria-busy={busy}>
        {busy ? labels.sending : labels.send}
      </button>
      <p className="contact-status" data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
