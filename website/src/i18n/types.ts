export type Locale = "en" | "zh";

export interface LocaleInfo {
  code: Locale;
  htmlLang: string;
  hreflang: string;
  ogLocale: string;
  label: string;
  homePath: string;
}

export interface PlatformRow {
  device: string;
  method: string;
  note?: string;
}

export interface UseCase {
  icon: "screen" | "macmini" | "globe";
  title: string;
  text: string;
  linkHref?: string;
  linkLabel?: string;
}

export interface StepItem {
  title: string;
  text: string;
}

export interface CompareRow {
  label: string;
  telemic: string;
  other: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface GuideLink {
  path: string;
  title: string;
  text: string;
}

export interface SiteCopy {
  locale: Locale;
  htmlLang: string;
  ogLocale: string;
  title: string;
  description: string;
  summary: string;
  nav: {
    byline: string;
    howTo: string;
    compare: string;
    faq: string;
    howItWorks: string;
    github: string;
    languageLabel: string;
    menuLabel: string;
  };
  hero: {
    headlineTop: string;
    headlineAccent: string;
    lead: string;
    downloadCta: string;
    browserCta: string;
    copyBrew: string;
    copiedBrew: string;
    finePrint: string;
    flowAriaLabel: string;
    sendTitle: string;
    sendPlatforms: PlatformRow[];
    sendFootnote: string;
    networkTitle: string;
    networkItems: string[];
    receiveTitle: string;
    receiveItems: string[];
    screenshotAlt: string;
    screenshotCaption: string;
  };
  applications: {
    heading: string;
    items: UseCase[];
  };
  howTo: {
    heading: string;
    sub: string;
    steps: StepItem[];
  };
  compare: {
    heading: string;
    intro: string;
    telemicCol: string;
    otherCol: string;
    rows: CompareRow[];
    fullComparisonLabel: string;
  };
  faq: {
    heading: string;
    items: FaqItem[];
  };
  guides: {
    heading: string;
    items: GuideLink[];
  };
  closing: {
    heading: string;
    text: string;
    downloadCta: string;
    browserCta: string;
  };
  footer: {
    releases: string;
    license: string;
    sendApp: string;
  };
}
