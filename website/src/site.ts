// What the site says about Telemic. The page, its structured data (JSON-LD) and /llms.txt
// all read from here, so they can't disagree. Keep answers plain text: search engines require
// FAQ structured data to match the visible page word for word.

export const url = "https://telemic.app";
export const sendUrl = "https://send.telemic.app";
export const repo = "https://github.com/peakviber/telemic";
// Redirects to the newest release's DMG; see public/_redirects.
export const download = "/download";
export const brew = "brew install --cask peakviber/tap/telemic";

export const title = "Telemic: Use any browser or Mac as a microphone on a remote Mac";
export const description =
  "Free, open-source microphone forwarding for macOS. Send your mic from another Mac or any supported browser (including iPhone) over Tailscale, your local network, or any reachable IP. No BlackHole needed.";
export const summary =
  "Telemic is a free, open-source macOS app that lets you use another Mac or any supported browser (via send.telemic.app) as a microphone on a remote Mac. The remote Mac gets a built-in virtual microphone any app can use, with no BlackHole or audio routing to set up.";

// Platform facts live here only, so adding a platform means editing this block.
export const os = "macOS 26 or later";
export const platforms = `${os}, Apple silicon or Intel`;
export const browserSupport = "Chrome, Edge, Firefox, and Safari 26.4+ (including iPhone)";
export const downloadLabel = "Download for macOS";

export const uses = [
  {
    icon: "mic",
    title: "Any browser or Mac as a mic",
    text: `Scan a QR code from ${browserSupport} to send via send.telemic.app with nothing to install, or use the Mac app on both machines.`,
  },
  {
    icon: "screen",
    title: "A mic for remote desktop",
    text: "Remote desktop apps often don't carry your voice to the remote Mac. Telemic gives it its own microphone, with no echo.",
  },
  {
    icon: "network",
    title: "A mic for any Mac, on any network",
    text: "Give a Mac mini, Mac Studio or Mac Pro a microphone over Tailscale, local Wi-Fi, or any reachable IP.",
  },
];

export const steps = [
  {
    title: "Receive",
    text: "On the Mac that needs a mic, install Telemic, choose Receive, and click Install driver. A microphone called Telemic appears.",
  },
  {
    title: "Send",
    text: "Scan the receiver's QR code to open send.telemic.app in any supported browser, or choose Send in Telemic on another Mac.",
  },
  {
    title: "Talk",
    text: "QR-paired browsers connect right away; new Mac senders wait for you to click Allow. Pick Telemic as the microphone in any app.",
  },
];

export const facts = [
  { term: "Works with", text: "Zoom, Google Meet, Microsoft Teams, FaceTime, Discord, dictation: any app that uses a microphone." },
  {
    term: "Senders",
    text: `Mac app (${os}) or any WebTransport browser via send.telemic.app: ${browserSupport}. Note: iOS Safari stops recording when locked or backgrounded.`,
  },
  { term: "Network", text: "Network-transparent: Tailscale, local Wi-Fi or Ethernet, or any reachable IP or hostname. Tailscale is optional." },
  {
    term: "Latency",
    text: "Single-layer adaptive jitter buffer in the Rust core with a minimal ~10 ms driver prebuffer. Actual delay depends on network round-trip time, frame size (10 ms native, 20 ms default in browsers), and jitter.",
  },
  { term: "Privacy", text: "Encrypted in transit with QUIC/TLS 1.3 and pinned certificates. Only senders you pair via QR/token or allow can stream." },
  { term: "Receiver & price", text: `Receiver runs on ${platforms}. Free and open source (MIT license) with automatic updates.` },
];

// The setup AI assistants most often suggest for this job, and the one Telemic replaced.
// SonoBus facts are from its user guide (sonobus.net/sonobus_userguide.pdf).
export const comparison = {
  title: "Telemic vs. SonoBus + BlackHole",
  intro:
    "We used SonoBus with BlackHole for this before. It worked, but setup was slow, reconnecting was manual, and remote desktop sent our own voice back to us.",
  rows: [
    { label: "Install", telemic: "Mac app on the receiver; Mac app or browser (send.telemic.app) on the sender", other: "SonoBus on both, plus BlackHole on the receiver" },
    { label: "Set up", telemic: "Install the driver, then scan a QR code or pick the receiver", other: "Join a group on both, route SonoBus to BlackHole, choose BlackHole as the mic" },
    { label: "Finding the other computer", telemic: "QR code / pairing link, automatic on LAN or tailnet, or any IP", other: "A group name, or an IP address and port" },
    { label: "After sleep or a network change", telemic: "Reconnects automatically", other: "Rejoin by hand" },
    { label: "Echo in remote desktop", telemic: "None: nothing is played on the receiver", other: "Your voice plays into BlackHole, and a remote desktop app can send it back" },
    { label: "Encryption", telemic: "QUIC/TLS 1.3 with certificate pinning and sender approval", other: "None" },
  ],
};

export const faq = [
  {
    q: "Can I use my iPhone, Windows PC or Linux laptop as a microphone?",
    a: `Yes. Open Telemic in Receive mode on your Mac and scan its QR code (or copy its pairing link) to open send.telemic.app in ${browserSupport}. Nothing needs to be installed on the sending device. On iPhone, keep Safari open and unlocked while speaking: iOS Safari stops recording when the screen locks or Safari moves to the background.`,
  },
  {
    q: "Can I use my MacBook's microphone on my Mac mini?",
    a: "Yes. Install Telemic on the Mac mini in Receive mode, then either install Telemic on the MacBook in Send mode or scan the QR code from a browser. The Mac mini gets a microphone called Telemic that works in every app, over the same Wi-Fi, Tailscale, or any reachable IP.",
  },
  {
    q: "How do I use my microphone in a remote desktop session?",
    a: "Run Telemic in Receive mode on the remote Mac, send from your local Mac or browser next to your remote desktop app, and choose the Telemic microphone on the remote Mac. It works with any remote desktop app, such as Screen Sharing, Jump Desktop or Parsec.",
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
    a: "No. Protocol v2 is network-transparent: on the same Wi-Fi or Ethernet network Telemic works without Tailscale. Tailscale (or another VPN/reachable IP) is only needed to reach a Mac on another network.",
  },
  {
    q: "Can I send my microphone over Tailscale?",
    a: "Yes. Telemic works directly over Tailscale for both Mac senders and browser senders, as long as the sending device can reach the receiver's Tailscale IP and UDP port. The receiver can also limit access to tailnet devices.",
  },
  {
    q: "Will there be an echo?",
    a: "No. Telemic never plays your voice on the receiving Mac; it goes straight to the virtual microphone, so a remote desktop app has nothing to send back.",
  },
  {
    q: "How is Telemic different from SonoBus with BlackHole?",
    a: "With SonoBus and BlackHole you set up two apps, route the audio yourself and rejoin after a disconnect, and the audio isn't encrypted. Telemic has its own virtual microphone, lets you send from a Mac or a browser via QR code, reconnects automatically and encrypts everything over QUIC/TLS 1.3.",
  },
  {
    q: "How is Telemic different from Jump Desktop's microphone forwarding?",
    a: "Jump Desktop forwards your microphone only during its own sessions. Telemic works with any remote desktop app, or with none, such as a Mac mini on your desk, and accepts audio from browsers too. It is also free and open source.",
  },
  {
    q: "How does Telemic handle latency and packet loss?",
    a: "Telemic uses WebTransport datagrams over QUIC with 3x frame redundancy, a single-layer adaptive jitter buffer in its shared Rust core, and a minimal ~10 ms safety prebuffer in the Core Audio driver. Actual end-to-end delay depends on your network round-trip time, jitter, and Opus frame size (10 ms default on native senders, 20 ms default with a 10 ms option in browsers).",
  },
  {
    q: "Is my audio private?",
    a: "Yes. All audio and control traffic is encrypted with QUIC/TLS 1.3. Self-signed receiver certificates are pinned by SHA-256 hash, and pairing URL parameters stay in the URL fragment so they are never sent to send.telemic.app. Only senders paired by QR/token or explicitly allowed on the receiver can stream.",
  },
  {
    q: "Is Telemic free, and what does it run on?",
    a: `Telemic is free and open source under the MIT license. The receiving Mac needs ${platforms}. You can send from another Mac running ${os}, or from ${browserSupport} via send.telemic.app.`,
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
    text: "Protocol v2 over WebTransport/QUIC, the shared Rust core, browser sending, single-layer adaptive buffering and the virtual microphone driver.",
  },
];
