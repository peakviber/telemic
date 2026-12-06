# send.telemic.app (prototype)

A static page that turns any browser into a Telemic sender:
microphone → AudioWorklet → WebCodecs Opus → WebTransport datagrams → receiver.

The page holds no server code and audio never passes through it. The link
(from the receiver's QR code) carries the receiver address, a session token and
the SHA-256 hash of the receiver's self-signed certificate, so the browser can
connect straight to a Tailscale or LAN IP (`serverCertificateHashes`).

Receiver: [`proto/webrecv`](../proto/webrecv).

Needs WebTransport + WebCodecs: Chrome/Edge, Firefox, Safari 26.4+.
Chrome asks for **local network access** the first time it connects to a
private address; allow it.

## Datagrams

| Type | Direction | Body |
|---|---|---|
| 1 audio | page → receiver | `n(u8) seq(u32 BE, newest)` then `n × [len(u16 BE) opus]`, newest first (2 previous frames as redundancy) |
| 2 ping | page → receiver | any; echoed back as type 3 |
| 4 stats | receiver → page | UTF-8 JSON, once a second |

## Deploy

Assets-only Worker `telemic-send` on `send.telemic.app`:

```sh
npm install
CF_SEND_TELEMETRY=false npx cf deploy ./public
```
