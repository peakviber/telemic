import type { SiteCopy } from "./types";
import { os, platforms } from "../site";

export const en: SiteCopy = {
  locale: "en",
  htmlLang: "en",
  ogLocale: "en_US",
  title: "Telemic: Use any browser or Mac as a microphone on a remote Mac",
  description:
    "Free, open-source remote microphone for macOS. Send your mic from a browser (iPhone, Android, Windows, Mac) or the macOS app over Tailscale or LAN. Bundled virtual mic driver, no BlackHole needed.",
  summary:
    "Telemic is a free, open-source macOS app that turns a browser or another Mac into a virtual microphone on a remote Mac over Tailscale or your local network. It bundles its own Core Audio driver, so no BlackHole or audio routing is needed.",
  nav: {
    byline: "by peakviber",
    howTo: "Set up",
    compare: "Compare",
    faq: "FAQ",
    howItWorks: "How it works",
    github: "GitHub",
    languageLabel: "Change language",
    menuLabel: "Toggle navigation menu",
  },
  hero: {
    headlineTop: "Your mic,",
    headlineAccent: "on a remote Mac.",
    lead: "Send your microphone from any modern browser or the macOS app over Tailscale or LAN. The receiving Mac gets a native virtual microphone called Telemic — no BlackHole, no audio routing.",
    downloadCta: "Download for macOS",
    browserCta: "Open browser sender",
    copyBrew: "Copy",
    copiedBrew: "Copied",
    finePrint: `Free & open source (MIT) · Receiver requires ${os} (Apple silicon or Intel)`,
    flowAriaLabel:
      "Send from macOS, Windows, iPhone, or Android over Tailscale or LAN to a receiving Mac running Telemic.",
    sendTitle: "Send",
    sendPlatforms: [
      { device: "macOS", method: "Native app or browser" },
      { device: "Windows", method: "Browser" },
      { device: "iPhone", method: "Browser*", note: "must stay unlocked" },
      { device: "Android", method: "Browser" },
    ],
    sendFootnote: "* iPhone browsers pause mic capture when the screen locks.",
    networkTitle: "Network",
    networkItems: ["Tailscale (Tailnet)", "Local network (LAN)", "Direct & encrypted — no relay"],
    receiveTitle: "Receive",
    receiveItems: ["macOS native app", "Built-in virtual mic driver", "Works in any macOS app"],
    screenshotAlt: "Telemic macOS menu bar receiver popover actively receiving audio with a live level meter",
    screenshotCaption: "Telemic receiving live microphone audio on macOS — no BlackHole or audio routing.",
  },
  applications: {
    heading: "Where it fits",
    items: [
      {
        icon: "screen",
        title: "Remote desktop sessions",
        text: "Screen Sharing, VNC, Moonlight, RustDesk, and Parsec often leave the remote Mac without your mic. Telemic runs alongside any remote desktop app with zero echo.",
        linkHref: "/guides/remote-desktop-microphone-mac/",
        linkLabel: "Remote desktop guide",
      },
      {
        icon: "macmini",
        title: "A Mac mini without a mic",
        text: "Mac mini, Mac Studio, and Mac Pro have no built-in microphone. Lend it the mic from your laptop or phone in seconds.",
      },
      {
        icon: "globe",
        title: "Any device, across your Tailnet",
        text: "Send from Windows, iPhone, Android, or another Mac over Tailscale or LAN. Pair by scanning a QR code — no software to install on the sender.",
      },
    ],
  },
  howTo: {
    heading: "Set up in three steps",
    sub: "Install Telemic on the receiving Mac using the DMG download or Homebrew:",
    steps: [
      {
        title: "Install app and driver",
        text: "On the receiving Mac, open Telemic, choose Receive, and click Install driver. A virtual microphone called Telemic is added to macOS.",
      },
      {
        title: "Pair with a sender",
        text: "Over Tailscale or LAN, scan the QR code or open the pairing link in any modern browser (send.telemic.app), or pick the Mac in the Telemic macOS app.",
      },
      {
        title: "Select \"Telemic\" as microphone",
        text: "Click Allow on the receiving Mac, then pick Telemic as your input device in Zoom, Google Meet, Teams, Discord, FaceTime, or Dictation.",
      },
    ],
  },
  compare: {
    heading: "Telemic vs. SonoBus + BlackHole",
    intro:
      "SonoBus is also free and open source, and it is great for multi-person or multi-track music collaboration. Telemic is built for one narrower job: getting your microphone onto a remote Mac with zero audio routing.",
    telemicCol: "Telemic",
    otherCol: "SonoBus + BlackHole",
    rows: [
      {
        label: "Install",
        telemic: "One macOS app with its own virtual mic driver; browser senders install nothing",
        other: "SonoBus on both devices, plus BlackHole on the receiving Mac",
      },
      {
        label: "Audio routing",
        telemic: "None — apps see a microphone named Telemic right away",
        other: "Route SonoBus output to BlackHole, then choose BlackHole as the mic",
      },
      {
        label: "Senders",
        telemic: "macOS app or any modern browser (Windows, Android, iPhone*)",
        other: "Native app installed on each sending device",
      },
      {
        label: "Pairing & discovery",
        telemic: "QR code, pairing link, or automatic Tailnet / LAN discovery",
        other: "Group name, or manual IP address and port",
      },
      {
        label: "After sleep or network change",
        telemic: "Reconnects automatically",
        other: "Rejoin the group manually",
      },
      {
        label: "Echo in remote desktop",
        telemic: "None — audio goes straight to the virtual mic, never to system speakers",
        other: "Audio plays into BlackHole, which a remote desktop app can loop back",
      },
      {
        label: "Encryption & approval",
        telemic: "End-to-end encrypted (TLS 1.3 with cert pinning); receiver approves each sender",
        other: "Unencrypted peer audio",
      },
    ],
    fullComparisonLabel: "Read the full step-by-step comparison",
  },
  faq: {
    heading: "FAQ",
    items: [
      {
        q: "Does Telemic work over Tailscale and local Wi-Fi?",
        a: "Yes. On the same Wi-Fi or Ethernet network it works with no extra software. To reach a Mac on another network, connect both devices to Tailscale — Telemic pairs cleanly over your Tailnet with no cloud relay.",
      },
      {
        q: "Do I need BlackHole, Loopback, or another virtual audio driver?",
        a: "No. Telemic bundles and installs its own Core Audio virtual microphone driver on the receiving Mac. There is nothing to route: apps simply see a microphone called Telemic.",
      },
      {
        q: "Can I send my microphone from iPhone, Android, or Windows?",
        a: "Yes. Open send.telemic.app by scanning the receiver's QR code or pasting the pairing link in any modern browser — no app install required. On iPhone, the browser must stay open and the screen unlocked while sending because iOS pauses browser mic capture when locked.",
      },
      {
        q: "Which macOS apps work with Telemic?",
        a: "Any app that uses a standard macOS microphone: Zoom, Google Meet, Microsoft Teams, FaceTime, Discord, Slack, OBS, and macOS Dictation. It works alongside any remote desktop app (Screen Sharing, Jump Desktop, Moonlight, RustDesk, Parsec) or with none at all.",
      },
      {
        q: "How is the latency and privacy?",
        a: "Audio streams directly between your devices as 48 kHz Opus over encrypted QUIC/TLS 1.3 with certificate pinning — nothing is relayed through a third-party server. Typical latency is around 30–100 ms depending on the network, and a new sender is never heard until you click Allow on the receiving Mac.",
      },
      {
        q: "Is Telemic free, and what Mac do I need?",
        a: `Telemic is free and open source under the MIT license. The macOS app requires ${platforms}. It is signed with an Apple Developer ID and notarized by Apple; it is distributed outside the Mac App Store because App Store apps cannot install a Core Audio driver.`,
      },
    ],
  },
  guides: {
    heading: "Deep dives",
    items: [
      {
        path: "/guides/remote-desktop-microphone-mac/",
        title: "Use your local microphone on a remote Mac",
        text: "Why remote desktop leaves the remote Mac without your voice, and the practical ways to fix it.",
      },
      {
        path: "/compare/sonobus-blackhole/",
        title: "Telemic vs. SonoBus + BlackHole",
        text: "Both setups step by step, and which tool fits which workflow.",
      },
      {
        path: "/how-it-works/",
        title: "How Telemic works",
        text: "Audio format, WebTransport/QUIC protocol, TLS pinning, and the Core Audio virtual mic driver.",
      },
    ],
  },
  closing: {
    heading: "Try Telemic",
    text: "Free and open source. Install on your receiving Mac, then send from any browser or Mac.",
    downloadCta: "Download for macOS",
    browserCta: "Open browser sender",
  },
  footer: {
    releases: "Releases",
    license: "License",
    sendApp: "Browser Sender",
  },
};
