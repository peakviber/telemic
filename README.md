<p align="center">
  <img src="brand/logo.png" width="96" alt="Telemic icon">
</p>

<h1 align="center">Telemic</h1>

<p align="center"><b>Use any browser's or Mac's microphone on a remote Mac</b>, over Tailscale, your local network, or any reachable IP.</p>

Telemic is a free, open-source microphone forwarding tool for macOS. The remote Mac gets a virtual microphone called **Telemic** that any app can use: Zoom, Google Meet, FaceTime, Discord, dictation. Send audio from another Mac, or scan a QR code from any supported browser on a phone, Windows PC, or Linux machine.

- **Any browser as a microphone.** Scan the receiver's QR code to open [`send.telemic.app`](https://send.telemic.app) with nothing to install on the sending device. Works in Chrome, Edge, Firefox, and Safari 26.4+ (including iPhone). *(Note: iOS Safari stops recording when the screen locks or Safari moves to the background.)*
- **A mic for remote desktop.** Screen Sharing, VNC and many other remote desktop apps don't carry your voice to the remote Mac. Telemic runs next to any of them and gives that Mac its own microphone, with no echo.
- **A mic for a Mac without one.** A Mac mini, Mac Studio or Mac Pro has no built-in microphone. Lend it your laptop's or phone's.
- **Nothing else to install on the receiver.** The virtual microphone is built in: no BlackHole, no Loopback, no audio routing.
- **Network-transparent.** Works over Tailscale, your local network, or any reachable IP or hostname. Tailscale is optional.
- **Private.** Encrypted in transit with QUIC/TLS 1.3 and certificate pinning. A receiver only hears senders paired by QR/token or explicitly allowed.

## Install

On the **receiving Mac** (and optionally on a sending Mac — macOS 26+, Apple silicon or Intel):

```bash
brew install --cask peakviber/tap/telemic
```

Or download the [DMG](https://telemic.app/download) and drag Telemic to Applications. It lives in the menu bar. Browser senders need nothing installed — just open [`send.telemic.app`](https://send.telemic.app) via the receiver's QR code or pairing link.

## Use it in 3 steps

1. **Receiver** (the Mac that gets the mic): open Telemic, choose **Receive**, then **Install driver**. A new microphone called **Telemic** appears.
2. **Sender**:
   - **From any browser or phone:** scan the receiver's QR code (or open its pairing link) to launch `send.telemic.app`, then tap to start sending.
   - **From another Mac:** open Telemic, choose **Send**, pick the receiver from **Nearby receivers** (or enter its address), and turn the mic on.
3. **Approve & use:** QR/link senders are approved immediately by the pairing token; unpaired native senders wait for you to click **Allow** on the receiver. Pick **Telemic** as the input in any app.

## FAQ

- **Which browsers work as a microphone?** Chrome, Edge, Firefox, and Safari 26.4+ (including iPhone) via [`send.telemic.app`](https://send.telemic.app). On iPhone, iOS Safari stops capturing microphone audio when the screen is locked or Safari is backgrounded.
- **Tailscale or local network?** Either — Protocol v2 is network-transparent. On the same Wi-Fi or Ethernet it works directly; across networks, use Tailscale or any reachable IP/hostname.
- **Latency?** Latency depends on your network round-trip time, Opus frame size (10 ms default on native senders; 20 ms default with a 10 ms option in browsers), and the single-layer adaptive jitter buffer in `telemic-core` (the Core Audio driver keeps only a minimal ~10 ms safety prebuffer). Designed for live calls and dictation.
- **Privacy?** All audio and control messages are encrypted with QUIC/TLS 1.3. Self-signed receiver certificates are pinned by SHA-256 hash (`serverCertificateHashes` in browsers, TLS verifier in native clients). Pairing link parameters live in the URL `#` fragment so they are never sent to `send.telemic.app`.
- **Updates?** Automatic via Sparkle, or **⋯ → Check for Updates…**

## How it works

```text
Sender (Mac app or send.telemic.app)           Receiver Mac
microphone                                     apps (Zoom, dictation, ...)
  → 48 kHz mono                                  ↑ microphone "Telemic"
  → Opus (10 ms native / 20 ms web)            Telemic driver (Core Audio HAL plug-in, ~10 ms prebuffer)
  → Protocol v2 datagrams (3× redundancy)        ↑ PCM over 127.0.0.1
  → ──────── WebTransport / QUIC (TLS 1.3) ──→ telemic-core: reorder, adaptive jitter buffer, decode
```

| | |
|---|---|
| Core | Shared Rust core (`core/`) handling Protocol v2, WebTransport/QUIC, single-layer adaptive jitter buffering, Opus, clock-drift resampling, and device allowlist, exposed via C FFI |
| Audio | 48 kHz mono, Opus at 32 kbit/s; 10 ms frames default on native senders, 20 ms default (10 ms option) in browsers; DTX and in-band FEC disabled |
| Transport | [Protocol v2](docs/protocol-v2.md) over WebTransport / HTTP/3 (QUIC, TLS 1.3), default UDP port 47810 (fallback 47812–47819). Audio travels in unreliable datagrams with 3× frame redundancy (newest frame + 2 previous frames); control messages (`hello`, `status`, `stats`, `bye`) use a reliable bidirectional JSON stream |
| Buffering | Single-layer adaptive jitter buffer + gentle clock-drift resampling (±0.1%) in `core/`. The Core Audio driver keeps only a minimal ~10 ms safety prebuffer |
| Encryption & auth | QUIC/TLS 1.3. Self-signed ECDSA P-256 certificates (valid ≤14 days, rotated automatically) are pinned by 32-byte SHA-256 hash; publicly trusted certs (e.g. Tailscale HTTPS) omit pinning. Senders connect via QR pairing token, saved device token, or interactive Allow/Deny |
| Network | Network-transparent: connects directly over Tailscale, LAN, or any reachable IP or hostname |
| Virtual microphone | Input-only Core Audio HAL plug-in ([TelemicDriver.c](clients/macos/Driver/TelemicDriver.c)). Nothing is played on the receiver, so remote desktop apps can't echo your voice back |

More detail: [How Telemic works](https://telemic.app/how-it-works/) and [Protocol v2 specification](docs/protocol-v2.md).

## Repository layout

- [`core/`](core/) — Shared Rust core (`telemic-core`): Protocol v2 over WebTransport/QUIC, single-layer adaptive jitter buffer, Opus codec, clock-drift correction, device allowlist, and C FFI
- [`clients/macos/`](clients/macos/) — macOS menu bar app and Core Audio HAL virtual microphone driver
- [`clients/web-send/`](clients/web-send/) — Static browser sender deployed to `send.telemic.app`
- [`clients/cli/`](clients/cli/) — Headless CLI receiver/sender for debugging and automated end-to-end tests
- [`website/`](website/) — Astro site for `telemic.app`
- [`docs/protocol-v2.md`](docs/protocol-v2.md) — Protocol v2 wire specification (with test vectors in `docs/vectors/protocol-v2.json`)
- [`docs/roadmap.md`](docs/roadmap.md) — Scope boundary between 1.0 and post-1.0 releases

## Telemic vs. SonoBus + BlackHole

SonoBus with BlackHole is the usual suggestion for a remote microphone on macOS, and what we used before.

| | Telemic | SonoBus + BlackHole |
|---|---|---|
| Install | Mac app on the receiver; Mac app or any supported browser on the sender | SonoBus on both, plus BlackHole on the receiver |
| Finding the other computer | QR code / pairing link, automatic on LAN/tailnet, or any IP | A group name, or an IP address and port |
| After sleep or a network change | Reconnects automatically | Rejoin by hand |
| Echo in remote desktop | None: nothing is played on the receiver | Your voice plays into BlackHole, and a remote desktop app can send it back |
| Encryption | QUIC/TLS 1.3 with certificate pinning and sender approval | None |
| Audio | Voice: mono | Mono, stereo or more; suited to music |
| Runs on | Receiver: macOS 26+. Sender: macOS 26+ app, or any WebTransport browser (Chrome, Edge, Firefox, Safari 26.4+ including iPhone) | SonoBus: macOS, Windows, Linux, iOS, Android. BlackHole: macOS |

Use SonoBus + BlackHole if the receiving computer isn't a Mac, you need background capture on iOS, or you need stereo/music-quality audio. [Full comparison](https://telemic.app/compare/sonobus-blackhole/).

## Troubleshooting

- **No Telemic microphone on the receiver:** open Telemic there and click **Install driver** (asks for an administrator password).
- **The sender keeps waiting:** click **Allow** in Telemic on the receiver (or pair using the receiver's QR code / link).
- **Browser can't reach a local IP:** allow local network access if your browser prompts for it (Chrome enforces local network access checks for private IPs).
- **iPhone stops sending when locked:** iOS Safari suspends microphone capture when the screen locks or Safari moves to the background; keep Safari in the foreground while speaking.
- **The app hears nothing:** check that the app's microphone is **Telemic** and that the mic is on in the sender.
- **You hear yourself in a remote desktop session:** turn off the remote desktop app's own microphone feature, so only Telemic carries your voice.

## Limits

- The **receiver** must be a Mac (macOS 26+). Windows/Linux receivers and native mobile senders are on the [roadmap](docs/roadmap.md).
- Browser senders require WebTransport support (Chrome, Edge, Firefox, Safari 26.4+); on iPhone, iOS Safari stops recording when locked or backgrounded.
- Mono, tuned for speech rather than music.
- Not in the Mac App Store, because App Store apps can't install an audio driver. Releases are signed with a Developer ID and notarized.

## More

- Guide: [How to use your local microphone on a remote Mac](https://telemic.app/guides/remote-desktop-microphone-mac/)
- Protocol: [Protocol v2 specification](docs/protocol-v2.md)
- Roadmap: [1.0 and post-1.0 roadmap](docs/roadmap.md)
- Releases: [How to ship a macOS release](docs/releasing.md)
- Website: [telemic.app](https://telemic.app)
- License: [MIT](LICENSE)
