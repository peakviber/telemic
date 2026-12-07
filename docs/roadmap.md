# Telemic Roadmap

Scope boundary between **1.0** and later releases.

## 1.0 (in progress)

- **Shared Rust core (`core/`)**: Protocol v2 over WebTransport/QUIC, single-layer adaptive jitter buffer + Opus + clock-drift correction, device allowlist, C FFI.
- **macOS client (`clients/macos`)**: menu bar app backed by `core/`, QR pairing for browser/phone senders, reduced driver prebuffer, 0.8 settings migration, version bump to `1.0.0`.
- **Web sender (`clients/web-send`, `send.telemic.app`)**: production static page speaking Protocol v2 (remember last receiver, auto-reconnect, browser/local-network guidance, i18n, Cloudflare Git deploys).
- **CLI client (`clients/cli`)**: headless receiver/sender for debugging and automated end-to-end tests.
- **Website & docs (`website/`, `README.md`)**: updated for 1.0 architecture and browser-sender workflow.

## Deferred (post-1.0)

### Clients & Drivers
- **Windows receiver (`clients/windows`)**: virtual microphone kernel driver (based on Microsoft SYSVAD) + EV code signing & Microsoft Partner Center attestation + tray app linked to `core/`.
- **Native mobile senders (`clients/ios-send`, `clients/android-send`)**: background audio capture (unlike iOS Safari, which stops recording when locked/backgrounded), low-latency native capture, App Store / Play Store distribution.
- **Linux client (`clients/linux`)**: native sender (and optional PipeWire/PulseAudio virtual source receiver).

### Networking & Pairing
- **Tailscale HTTPS (`*.ts.net`) certificates**: optional public-CA cert mode for receivers with Tailscale HTTPS enabled, eliminating the 14-day self-signed certificate rotation and re-scanning for browser senders.
- **No-Tailscale cross-network relay / NAT traversal**:
  - **Tailcat** (`tailscale/tailcat`) once it exposes a datagram/UDP API (currently TCP-only, browser demo is DERP-only).
  - **WebRTC fallback** with a lightweight rendezvous/signaling worker + TURN, only if we decide to support zero-VPN cross-network browser sessions.
- **Embedded Tailscale node (`tsnet`)**: only if users ask to run Telemic without installing the Tailscale app on the host.
- **Tailscale WhoIs auto-approval**: optional auto-approve for devices on the same tailnet account.

### Audio & Diagnostics
- **End-to-end latency measurement tool**: automated loopback/acoustic impulse probe so latency claims are measured rather than estimated.
- **Multi-sender mixing**: simultaneous audio from multiple approved senders (1.0 uses single active sender + standby).
