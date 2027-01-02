import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";
import SpeechWordsGuidePage from "./SpeechWordsGuidePage";
import ScriptTimerPage from "./ScriptTimerPage";
import ConvertAiPdfGuidePage from "./ConvertAiPdfGuidePage";
import HowSpeechTimeIsCalculatedGuidePage from "./HowSpeechTimeIsCalculatedGuidePage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/convert-ai-pdf-to-word/": ConvertAiPdfGuidePage,
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/how-many-words-is-a-5-minute-speech/": SpeechWordsGuidePage,
  "/script-timer/": ScriptTimerPage,
  "/how-speech-time-is-calculated/": HowSpeechTimeIsCalculatedGuidePage,
};

