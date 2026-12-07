<p align="center">
  <img src="brand/logo.png" width="96" alt="Telemic icon">
</p>

<h1 align="center">Telemic</h1>

<p align="center"><b>Use one Mac's microphone on another Mac</b>, over Tailscale or your local network.</p>

Telemic is a free, open-source macOS app that forwards your local microphone to a remote Mac. The remote Mac gets a virtual microphone called **Telemic** that any app can use: Zoom, Google Meet, FaceTime, Discord, dictation.

- **A mic for remote desktop.** Screen Sharing, VNC and many other remote desktop apps don't carry your voice to the remote Mac. Telemic runs next to any of them and gives that Mac its own microphone, with no echo.
- **A mic for a Mac without one.** A Mac mini, Mac Studio or Mac Pro has no built-in microphone. Lend it your MacBook's.
- **Nothing else to install.** The virtual microphone is built in: no BlackHole, no Loopback, no audio routing.
- **Tailscale or local network.** Receivers are found automatically on both. Tailscale is optional.
- **Private.** Audio is end-to-end encrypted, and a receiver only hears senders you allowed.

## Install

On **both** Macs (macOS 26+, Apple silicon or Intel):

```bash
brew install --cask peakviber/tap/telemic
```

Or download the [DMG](https://telemic.app/download) and drag Telemic to Applications. It lives in the menu bar.

## Use it in 3 steps

1. **Receiver** (the Mac that gets the mic): choose **Receive**, then **Install driver**. A new microphone called **Telemic** appears.
2. **Sender** (the Mac with the real mic): choose **Send**, then pick the receiver from **Nearby receivers** (or type its address). Turn the mic on.
3. **Receiver**: click **Allow** for the new sender. Done — pick **Telemic** as the input in any app.

## FAQ

- **Tailscale or local network?** Either. On the same Wi‑Fi it just works; across networks, use Tailscale. The receiver can limit itself to Tailnet devices (**⋯** menu).
- **Latency?** About 30–100 ms, depending on the network. Fine for calls and dictation.
- **Privacy?** Audio is end-to-end encrypted. A sender only gets in after you allow it; compare the **fingerprint** on both Macs to be sure.
- **Updates?** Automatic. Or **⋯ → Check for Updates…**

## How it works

```
Sender Mac                              Receiver Mac
microphone                              apps (Zoom, dictation, ...)
  → 48 kHz mono                           ↑ microphone "Telemic"
  → Opus, 20 ms frames                  Telemic driver (Core Audio HAL plug-in)
  → ChaCha20-Poly1305     UDP             ↑ PCM over 127.0.0.1
  → ─────────────────────────────────→  Telemic app: decrypt, reorder, decode
```

| | |
|---|---|
| Audio | 48 kHz mono, Opus at 32 kbit/s in 20 ms frames ([Opus.swift](clients/macos/App/Sources/Opus.swift)) |
| Transport | UDP over IPv4, port 47810; each packet repeats the two previous frames to cover packet loss ([Protocol.swift](clients/macos/App/Sources/Protocol.swift)) |
| Encryption | X25519 key agreement, HKDF-SHA256, ChaCha20-Poly1305; the receiver accepts only public keys you allowed ([Protocol.swift](clients/macos/App/Sources/Protocol.swift)) |
| Discovery | Tailscale's local API for the tailnet, UDP broadcast on the local network, or an address you type ([Tailnet.swift](clients/macos/App/Sources/Tailnet.swift), [Sender.swift](clients/macos/App/Sources/Sender.swift)) |
| Virtual microphone | An input-only Core Audio HAL plug-in. Nothing is played on the receiver, so remote desktop apps can't echo your voice back ([TelemicDriver.c](clients/macos/Driver/TelemicDriver.c)) |
| Reconnecting | Automatic after sleep, a network change or a restart of either side ([Sender.swift](clients/macos/App/Sources/Sender.swift)) |

More detail: [How Telemic works](https://telemic.app/how-it-works/).

## Telemic vs. SonoBus + BlackHole

SonoBus with BlackHole is the usual suggestion for a remote microphone on macOS, and what we used before.

| | Telemic | SonoBus + BlackHole |
|---|---|---|
| Install | One app on both Macs | SonoBus on both, plus BlackHole on the receiver |
| Finding the other computer | Automatic | A group name, or an IP address and port |
| After sleep or a network change | Reconnects by itself | Rejoin by hand |
| Echo in remote desktop | None: nothing is played on the receiver | Your voice plays into BlackHole, and a remote desktop app can send it back |
| Encryption | End-to-end, and only senders you allow | None |
| Audio | Voice: mono | Mono, stereo or more; suited to music |
| Runs on | macOS 26+ on both computers | SonoBus: macOS, Windows, Linux, iOS, Android |

Use SonoBus + BlackHole if the sending computer isn't a Mac or you need music-quality audio. [Full comparison](https://telemic.app/compare/sonobus-blackhole/).

## Troubleshooting

- **No Telemic microphone on the receiver:** open Telemic there and click **Install driver** (asks for an administrator password).
- **The sender keeps waiting:** click **Allow** in Telemic on the receiver.
- **The receiver isn't listed:** type its address into the sender; the receiver shows it, ready to copy.
- **The app hears nothing:** check that the app's microphone is **Telemic** and that the mic is on in the sender.
- **You hear yourself in a remote desktop session:** turn off the remote desktop app's own microphone feature, so only Telemic carries your voice.

## Limits

- Both computers must be Macs (macOS 26+). No Windows, Linux, iOS or Android version yet.
- Mono, tuned for speech rather than music.
- Not in the Mac App Store, because App Store apps can't install an audio driver. Releases are signed with a Developer ID and notarized.

## More

- Guide: [How to use your local microphone on a remote Mac](https://telemic.app/guides/remote-desktop-microphone-mac/)

- Website: [telemic.app](https://telemic.app)
- License: [MIT](LICENSE)
