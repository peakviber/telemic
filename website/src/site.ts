// What the site says about Telemic. The page, its structured data (JSON-LD) and /llms.txt
// all read from here, so they can't disagree. Keep answers plain text: search engines require
// FAQ structured data to match the visible page word for word.

export const url = "https://telemic.app";
export const repo = "https://github.com/peakviber/telemic";
// Redirects to the newest release's DMG; see public/_redirects.
export const download = "/download";
export const brew = "brew install --cask peakviber/tap/telemic";

export const title = "Telemic: Use your microphone on another computer";
export const description =
  "Free, open-source virtual microphone over Tailscale or your local network. Use your laptop's mic in remote desktop sessions and on computers without one, like a Mac mini.";
export const summary =
  "Telemic sends your microphone to another computer over Tailscale or your local network. There it shows up as a virtual microphone that any app can use.";

// Platform facts live here only, so adding a platform means editing this block.
export const os = "macOS 26 or later";
export const platforms = `${os}, Apple silicon or Intel`;
export const downloadLabel = "Download for macOS";

export const uses = [
  {
    title: "Your mic, across your tailnet",
    text: "Use your laptop's microphone on any computer in your tailnet, in the next room or in another city, with latency low enough for calls. Telemic finds your devices through Tailscale, and works on a plain local network too.",
  },
  {
    title: "A mic for remote desktop",
    text: "Remote desktop apps bring the remote computer's sound to you, but often not your voice back to it. Telemic gives the remote computer its own microphone, so calls and dictation work there. No microphone forwarding needed, and no echo.",
  },
  {
    title: "A mic for computers without one",
    text: "A Mac mini, Mac Studio or Mac Pro has no built-in microphone. Instead of buying one, lend it the microphone of the laptop next to it.",
  },
];

export const steps = [
  "On the computer that needs a mic, choose Receive, then Install driver. A microphone called Telemic appears.",
  "On the computer with the mic, choose Send, pick the receiver from Nearby receivers (or type its address), and turn the mic on.",
  "On the receiver, click Allow. Then choose Telemic as the microphone in any app.",
];

export const facts = [
  { term: "Works with", text: "Any app that uses a microphone: Zoom, Google Meet, Microsoft Teams, FaceTime, Discord, dictation, and more." },
  { term: "Network", text: "Tailscale or a local network. Devices are found automatically, or connect by address." },
  { term: "Latency", text: "About 30–100 ms, depending on the network. Lost packets are recovered, so speech stays clear." },
  { term: "Privacy", text: "End-to-end encrypted. A sender must be allowed on the receiver first." },
  { term: "Runs on", text: `${platforms}, on both computers.` },
  { term: "Price", text: "Free and open source (MIT license). Updates install automatically." },
];

// The setup AI assistants most often suggest for this job, and the one Telemic replaced.
// SonoBus facts are from its user guide (sonobus.net/sonobus_userguide.pdf).
export const comparison = {
  title: "Telemic vs. SonoBus + BlackHole",
  intro:
    "We built Telemic after using SonoBus with BlackHole for this. It worked, but it took a while to set up, needed reconnecting by hand, and in remote desktop sessions it sent our own voice back to us.",
  rows: [
    { label: "Install", telemic: "Telemic on both computers", other: "SonoBus on both, plus BlackHole on the receiving one" },
    { label: "Set up", telemic: "Install the driver once, pick the receiver, click Allow", other: "Join the same group on both, send SonoBus's output to BlackHole, choose BlackHole as the mic" },
    { label: "Finding the other computer", telemic: "Automatic, over Tailscale or a local network", other: "A group name on SonoBus's server, or an IP address and port" },
    { label: "After sleep or a network change", telemic: "Reconnects by itself", other: "Rejoin the group yourself" },
    { label: "Echo in remote desktop", telemic: "None: nothing is played on the receiving computer", other: "Your voice plays into BlackHole, where a remote desktop app can send it back" },
    { label: "Encryption", telemic: "End-to-end, and only senders you allow", other: "None" },
  ],
};

export const faq = [
  {
    q: "Can I use my MacBook's microphone on my Mac mini?",
    a: "Yes. Install Telemic on both, set the Mac mini to Receive and the MacBook to Send. The Mac mini gets a microphone called Telemic that works in every app. The two can share a Wi-Fi network or be connected through Tailscale.",
  },
  {
    q: "How do I use my microphone in a remote desktop session?",
    a: "Run Telemic on both computers alongside your remote desktop app. Your voice goes to the remote computer, where it shows up as a microphone called Telemic; choose it in the call or dictation settings there. Telemic doesn't rely on the remote desktop app to forward your microphone, so it works with any of them, such as Screen Sharing, Jump Desktop or Parsec.",
  },
  {
    q: "Can I send my microphone over Tailscale?",
    a: "Yes. Telemic finds the other computers in your tailnet by itself and streams your microphone over Tailscale with about 30–100 ms of latency, so it works across cities as well as across a room. The receiver can be set to accept only devices in your tailnet.",
  },
  {
    q: "Will there be an echo?",
    a: "No. Telemic never plays your voice on the receiving computer; it hands it straight to the virtual microphone. A remote desktop app that captures the remote computer's sound has nothing to send back to you.",
  },
  {
    q: "How is Telemic different from SonoBus with BlackHole?",
    a: "That combination works, but you set up two apps, route the audio yourself and rejoin after a disconnect. SonoBus also plays the sound into BlackHole on the remote computer, where a remote desktop app can pick it up and send it back as an echo, and it doesn't encrypt audio. Telemic is one app with its own virtual microphone: it finds your computers, reconnects by itself, encrypts everything and plays nothing.",
  },
  {
    q: "How is Telemic different from Jump Desktop's microphone forwarding?",
    a: "Jump Desktop forwards your microphone during its own remote sessions. Telemic works on its own: next to any remote desktop app, or with none at all, such as a Mac mini on your desk that has no microphone. It is also free and open source.",
  },
  {
    q: "How much latency is there?",
    a: "About 30–100 ms, depending on the network. That is fine for calls and dictation.",
  },
  {
    q: "Is my audio private?",
    a: "Yes. Audio is end-to-end encrypted between the two computers. A new sender isn't heard until you click Allow on the receiver, and both sides show a fingerprint you can compare.",
  },
  {
    q: "Is Telemic free, and what does it run on?",
    a: `Telemic is free and open source under the MIT license. It currently runs on ${platforms}, and both computers need it.`,
  },
  {
    q: "Why isn't Telemic in the App Store?",
    a: "Telemic installs a small audio driver to create its virtual microphone, which App Store apps aren't allowed to do. It is signed with a Developer ID and notarized by Apple, and installing the driver asks for your password once.",
  },
];
