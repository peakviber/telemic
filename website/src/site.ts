// What the site says about Telemic. The page, its structured data (JSON-LD) and /llms.txt
// all read from here, so they can't disagree. Keep answers plain text: search engines require
// FAQ structured data to match the visible page word for word.

export const url = "https://telemic.app";
export const repo = "https://github.com/peakviber/telemic";
// Redirects to the newest release's DMG; see public/_redirects.
export const download = "/download";
export const brew = "brew install --cask peakviber/tap/telemic";

export const title = "Telemic: Use your local microphone on a remote Mac";
export const description =
  "Free, open-source microphone forwarding for macOS. Use your local mic on a remote Mac, in remote desktop sessions or on a Mac mini, over Tailscale or your local network. No BlackHole needed.";
export const summary =
  "Telemic is a free, open-source macOS app that forwards your local microphone to another Mac over Tailscale or your local network. The remote Mac gets a virtual microphone any app can use, with no BlackHole or audio routing to set up.";

// Platform facts live here only, so adding a platform means editing this block.
export const os = "macOS 26 or later";
export const platforms = `${os}, Apple silicon or Intel`;
export const downloadLabel = "Download for macOS";

export const uses = [
  {
    icon: "network",
    title: "Your mic, across your tailnet",
    text: "Use your laptop's microphone on any Mac in your tailnet, in the next room or another city. It works on a plain local network too.",
  },
  {
    icon: "screen",
    title: "A mic for remote desktop",
    text: "Remote desktop apps often don't carry your voice to the remote Mac. Telemic gives it its own microphone, with no echo.",
  },
  {
    icon: "mic",
    title: "A mic for a Mac without one",
    text: "A Mac mini, Mac Studio or Mac Pro has no built-in microphone. Lend it your laptop's.",
  },
];

export const steps = [
  { title: "Receive", text: "On the Mac that needs a mic, choose Receive, then Install driver. A microphone called Telemic appears." },
  { title: "Send", text: "On the computer with the mic, choose Send, pick the receiver and turn the mic on." },
  { title: "Allow", text: "On the receiver, click Allow. Then choose Telemic as the microphone in any app." },
];

export const facts = [
  { term: "Works with", text: "Zoom, Google Meet, Microsoft Teams, FaceTime, Discord, dictation: any app that uses a microphone." },
  { term: "Network", text: "Tailscale or a local network; Tailscale is optional. Devices are found automatically." },
  { term: "Latency", text: "About 30–100 ms. Lost packets are recovered, so speech stays clear." },
  { term: "Privacy", text: "End-to-end encrypted. You allow each sender first." },
  { term: "Runs on", text: `${platforms}, on both computers.` },
  { term: "Price", text: "Free and open source (MIT license). Updates install automatically." },
];

// The setup AI assistants most often suggest for this job, and the one Telemic replaced.
// SonoBus facts are from its user guide (sonobus.net/sonobus_userguide.pdf).
export const comparison = {
  title: "Telemic vs. SonoBus + BlackHole",
  intro:
    "We used SonoBus with BlackHole for this before. It worked, but setup was slow, reconnecting was manual, and remote desktop sent our own voice back to us.",
  rows: [
    { label: "Install", telemic: "One app on both computers", other: "SonoBus on both, plus BlackHole on the receiver" },
    { label: "Set up", telemic: "Install the driver, pick the receiver, click Allow", other: "Join a group on both, route SonoBus to BlackHole, choose BlackHole as the mic" },
    { label: "Finding the other computer", telemic: "Automatic", other: "A group name, or an IP address and port" },
    { label: "After sleep or a network change", telemic: "Reconnects by itself", other: "Rejoin by hand" },
    { label: "Echo in remote desktop", telemic: "None: nothing is played on the receiver", other: "Your voice plays into BlackHole, and a remote desktop app can send it back" },
    { label: "Encryption", telemic: "End-to-end, and only senders you allow", other: "None" },
  ],
};

export const faq = [
  {
    q: "Can I use my MacBook's microphone on my Mac mini?",
    a: "Yes. Install Telemic on both, set the Mac mini to Receive and the MacBook to Send. The Mac mini gets a microphone called Telemic that works in every app, over the same Wi-Fi or Tailscale.",
  },
  {
    q: "How do I use my microphone in a remote desktop session?",
    a: "Run Telemic on both computers next to your remote desktop app, then choose the Telemic microphone on the remote computer. It works with any remote desktop app, such as Screen Sharing, Jump Desktop or Parsec.",
  },
  {
    q: "Does Telemic work with Apple Screen Sharing, VNC or Chrome Remote Desktop?",
    a: "Yes. Telemic runs on its own, next to whatever shows you the remote screen, and does not use the remote desktop app's audio. You can also use it with no remote desktop app at all.",
  },
  {
    q: "Do I need BlackHole, Loopback or another virtual audio device?",
    a: "No. Telemic installs its own virtual microphone on the receiving Mac. There is nothing to route: apps on that Mac simply see a microphone called Telemic.",
  },
  {
    q: "Do I need Tailscale?",
    a: "No. On the same Wi-Fi or Ethernet network Telemic works without it. Tailscale is only needed to reach a Mac on another network.",
  },
  {
    q: "Can I send my microphone over Tailscale?",
    a: "Yes. Telemic finds the computers in your tailnet and streams your microphone over Tailscale with about 30–100 ms of latency. The receiver can accept only devices in your tailnet.",
  },
  {
    q: "Will there be an echo?",
    a: "No. Telemic never plays your voice on the receiving computer; it goes straight to the virtual microphone, so a remote desktop app has nothing to send back.",
  },
  {
    q: "How is Telemic different from SonoBus with BlackHole?",
    a: "With SonoBus and BlackHole you set up two apps, route the audio yourself and rejoin after a disconnect, and the audio isn't encrypted. Telemic is one app with its own virtual microphone: it finds your computers, reconnects by itself and encrypts everything.",
  },
  {
    q: "How is Telemic different from Jump Desktop's microphone forwarding?",
    a: "Jump Desktop forwards your microphone only during its own sessions. Telemic works with any remote desktop app, or with none, such as a Mac mini on your desk. It is also free and open source.",
  },
  {
    q: "How much latency is there?",
    a: "About 30–100 ms, depending on the network. That is fine for calls and dictation.",
  },
  {
    q: "Is my audio private?",
    a: "Yes. Audio is end-to-end encrypted. A new sender isn't heard until you click Allow on the receiver, and both sides show a fingerprint you can compare.",
  },
  {
    q: "Is Telemic free, and what does it run on?",
    a: `Telemic is free and open source under the MIT license. It runs on ${platforms}, and both computers need it.`,
  },
  {
    q: "Why isn't Telemic in the App Store?",
    a: "Telemic installs a small audio driver for its virtual microphone, which App Store apps can't do. It is signed with a Developer ID and notarized by Apple.",
  },
];

// Other pages, linked from the landing page, the footer and /llms.txt.
export const pages = [
  {
    path: "/guides/remote-desktop-microphone-mac/",
    title: "How to use your local microphone on a remote Mac",
    text: "Why remote desktop often leaves the remote Mac without your voice, and three ways to fix it.",
  },
  {
    path: "/compare/sonobus-blackhole/",
    title: "Telemic vs. SonoBus + BlackHole",
    text: "Both setups step by step, and which one fits which job.",
  },
  {
    path: "/how-it-works/",
    title: "How Telemic works",
    text: "Audio format, network protocol, encryption, discovery and the virtual microphone driver, with links to the source.",
  },
];
