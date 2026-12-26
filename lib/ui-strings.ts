// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // chrome
  skipLink: "Skip to the calculator",
  menuOpen: "Menu",
  menuClose: "Close menu",
  brandHome: "Speech Time Calculator — home",
  signIn: "Sign in with Google",
  signOut: "Sign out",
  accountLoading: "Checking sign-in…",
  signedInAs: "Signed in as",

  // tool labels
  toolTitle: "Speech Time Calculator",
  toolIntro:
    "Turn a script or word count, your speaking rate and pause time into a clear mm:ss result — calculated in your browser, nothing uploaded.",
  labelScript: "Paste your script",
  hintScript: "One paragraph per line. Line breaks become paragraph timecodes.",
  placeholderScript: "Paste your script here — a paragraph per line…",
  countFromPasted: "Counting the {n} words in your script.",
  countFromManual: "Using the {n} words you typed — the script's own count is not used.",
  labelWordCount: "Or enter a word count",
  hintWordCount: "Used instead of the pasted text while it is set.",
  labelWpm: "Speaking rate",
  wpmUnit: "WPM",
  labelPause: "Planned pauses",
  pauseUnit: "seconds",
  labelMode: "What do you want to work out?",
  modeDuration: "How long will my speech run?",
  modeBudget: "How many words fit my slot?",
  labelTarget: "Target slot length",
  targetUnit: "seconds",
  labelSample: "Try a sample",
  sampleNone: "Choose a sample script",
  sampleToast: "Wedding toast (300 words)",
  samplePitch: "Sales pitch (480 words)",
  sampleCommencement: "Graduation (147 words)",
  btnCalculate: "Calculate speech time",
  btnCalculateBudget: "Work out the word budget",
  btnNotReady: "Add a script or a word count first",
  statusIdle: "Your result appears here once you press Calculate.",
  statusLocal: "Runs in your browser — nothing is uploaded.",

  // result
  answerSpeakingTime: "Estimated speaking time",
  answerWordBudget: "Word budget",
  formulaLine: "{words} words × 60 ÷ {wpm} WPM + {pause} s pauses = {seconds} s",
  budgetFormulaLine:
    "({target} s − {pause} s pauses) × {wpm} WPM ÷ 60 = {words} words",
  budgetNote: "Rounded down to a whole word so the plan does not overrun on paper.",
  timecodesHeading: "Paragraph timecodes",
  timecodesStart: "Starts at",
  timecodesWords: "Words",
  timecodesNone:
    "Paste your script in paragraphs to get a start time for each one.",
  downloadTxt: "Download TXT",
  downloadCsv: "Download CSV",
  downloadCsvHeader: "paragraph,words,starts_at",
  startOver: "Start over",
  wordCountLive: "{n} words pasted",
  usePasted: "Use pasted count ({n})",
  timecodesPara: "Paragraph",
  hintWpm: "Conversational pace is about 150 words per minute.",
  hintPause: "Planned silence in total: breaths, slide changes, applause.",
  hintTarget: "Your slot length in seconds, e.g. 300 for five minutes.",

  lastUpdated: "Last checked",
  ctaCalculator: "Open the calculator",
  contactName: "Your name",
  contactEmail: "Email",
  contactSubject: "Subject",
  contactMessage: "Message",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent:
    "Thank you — your message is stored and we will reply by email.",
  contactFailed: "Sorry, the message could not be stored. Please try again.",
  contactRequired: "Please fill in the email and message fields.",
  contactAsideTitle: "Reach us directly",
  contactAddressLabel: "Email",
  contactAddress: "hello@speech-time-calculator.com",
  contactReplyNote:
    "Tell us what happened and include the words per minute, pause seconds or target slot you used so we can reproduce your calculation.",
  contactFormLead:
    "Prefer a form? This one reaches the same inbox.",
  contactFormIntro: "Tell us what you were calculating and what came out wrong — the words per minute, pause seconds or target slot you used — so we can reproduce it.",
  contactHours: "We reply by email, usually within two working days. Billing and privacy requests go to the same address.",

  // footer
  footerContactLabel: "Get in touch",
  footerContactValue: "hello@speech-time-calculator.com",

  // errors
  errorNoInput:
    "Add your script or a word count — the calculation needs words to time.",
  sampleAutoLoaded:
    "You have not typed anything yet, so this runs the sample toast. Paste your script or type a word count and press Calculate again to time your own words.",
  errorWordCount: "Enter a positive whole number or clear the word count to use the script.",
  errorWpm: "The speaking rate must be a number above zero.",
  errorPause: "Planned pauses cannot be negative.",
  errorTarget: "The target slot must be a positive number of seconds.",
  errorGeneric: "Something went wrong in the browser. Check your input and try again.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
