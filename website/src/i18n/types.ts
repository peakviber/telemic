export type LocaleCode = "en" | "zh";

export interface StepItem {
  title: string;
  text: string;
  detail: string;
}

export interface ComparisonRow {
  label: string;
  telemic: string;
  other: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface PageLink {
  path: string;
  title: string;
  shortTitle: string;
  text: string;
}

export interface SiteLocale {
  code: LocaleCode;
  htmlLang: string;
  ogLocale: string;
  label: string;
  homePath: string;
  altPath: string;
  title: string;
  description: string;
  summary: string;
  os: string;
  platforms: string;
  browserSupport: string;
  downloadLabel: string;
  menu: {
    brand: string;
    overview: string;
    browserSend: string;
    setup: string;
    guide: string;
    compare: string;
    howItWorks: string;
    faq: string;
    github: string;
    download: string;
    language: string;
    togglePopover: string;
    openMenu: string;
  };
  desktopIcons: {
    overview: string;
    browserSend: string;
    setup: string;
    guide: string;
    compare: string;
    howItWorks: string;
    faq: string;
  };
  hero: {
    windowTitle: string;
    badge: string;
    headlineLine1: string;
    headlineLine2: string;
    lead: string;
    primaryCta: string;
    secondaryCta: string;
    fine: string;
    brewHint: string;
    copy: string;
    copied: string;
    highlights: Array<{ title: string; text: string }>;
  };
  popover: {
    appName: string;
    modeReceive: string;
    modeSend: string;
    receivingFrom: string;
    receivingStopped: string;
    receivingSubtitle: string;
    stoppedSubtitle: string;
    stopReceiving: string;
    startReceiving: string;
    senderIphone: string;
    senderBrowser: string;
    senderBrowserHint: string;
    senderMac: string;
    micLiveNote: string;
    micDenied: string;
    copyLink: string;
    linkCopied: string;
    showQr: string;
    hideQr: string;
    qrCaption: string;
    networkTailnet: string;
    networkLan: string;
    sendHeader: string;
    sendSubtitle: string;
    sendTargetName: string;
    sendTargetAddr: string;
    sendOpenWeb: string;
    moreDriverReady: string;
    moreOpenSend: string;
    moreDownload: string;
    muteToggle: string;
  };
  browserSend: {
    windowTitle: string;
    kicker: string;
    heading: string;
    lead: string;
    iosNote: string;
    openCta: string;
    cardReceiver: string;
    cardStatus: string;
    cardStop: string;
    cardStats: string;
    cardDeviceLabel: string;
    cardDeviceName: string;
    steps: Array<{ title: string; text: string }>;
  };
  setup: {
    windowTitle: string;
    heading: string;
    lead: string;
    steps: StepItem[];
  };
  rdp: {
    windowTitle: string;
    heading: string;
    lead: string;
    points: string[];
    readGuide: string;
    diagramLocal: string;
    diagramRemote: string;
    diagramTunnel: string;
  };
  compare: {
    windowTitle: string;
    title: string;
    intro: string;
    colTelemic: string;
    colOther: string;
    rows: ComparisonRow[];
    fullLink: string;
  };
  faq: {
    windowTitle: string;
    heading: string;
    items: FaqItem[];
  };
  articles: {
    backToDesktop: string;
    tryTitle: string;
    tryText: string;
    viewSource: string;
    englishOnlyNote: string;
  };
  pages: PageLink[];
  footer: {
    copyright: string;
    releases: string;
    license: string;
  };
}
