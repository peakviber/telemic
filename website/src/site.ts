// Shared constants for the website. Copy lives in src/i18n/{en,zh}.ts so visible pages,
// JSON-LD structured data, and /llms.txt all stay in sync.

export const url = "https://telemic.app";
export const sendApp = "https://send.telemic.app";
export const repo = "https://github.com/peakviber/telemic";
// Redirects to the newest release's DMG; see public/_redirects.
export const download = "/download";
export const brew = "brew install --cask peakviber/tap/telemic";

// Platform facts live here only, so adding a platform means editing this block.
export const os = "macOS 26 or later";
export const platforms = `${os}, Apple silicon or Intel`;
export const downloadLabel = "Download for macOS";

// Other pages, linked from the landing page, footer, and /llms.txt.
export const pages = [
  {
    path: "/guides/remote-desktop-microphone-mac/",
    title: "How to use your local microphone on a remote Mac",
    text: "Why remote desktop often leaves the remote Mac without your voice, and practical ways to fix it.",
  },
  {
    path: "/compare/sonobus-blackhole/",
    title: "Telemic vs. SonoBus + BlackHole",
    text: "Both setups step by step, and which one fits which job.",
  },
  {
    path: "/how-it-works/",
    title: "How Telemic works",
    text: "Audio format, WebTransport/QUIC protocol, encryption, discovery and the virtual microphone driver.",
  },
];
