# send.telemic.app

Production browser sender for Telemic 1.0 (Protocol v2).

Captures microphone audio via AudioWorklet, encodes 48 kHz mono Opus via WebCodecs `AudioEncoder`, and streams directly to a Telemic receiver over WebTransport (HTTP/3 / QUIC). The page is static assets only: pairing parameters stay in the URL fragment (`#...`), and audio never passes through the hosting server.

## Requirements

- **Browsers**: Chrome, Edge, Firefox, or Safari 26.4+ (requires WebTransport and WebCodecs `AudioEncoder` in a secure context).
- **Chrome Local Network Access**: Chrome prompts for local network access the first time it connects to a LAN or Tailscale IP; click Allow.
- **iOS Safari**: iOS stops browser microphone capture when the screen locks or Safari is backgrounded.

## Local Development

Serve `public/` locally (Node 24+):

```sh
npm run dev
```

Note that `WebTransport` and `getUserMedia` require `https://` or `http://localhost`.

## Tests

Protocol v2 unit tests run with Node's built-in test runner against `../../docs/vectors/protocol-v2.json` (no `npm install` required):

```sh
npm test
```

## Deployment (Cloudflare Workers Builds)

This project is an assets-only Cloudflare Worker (`telemic-send`) mapped to `send.telemic.app` via `cloudflare.config.ts`.

### Git Integration Settings

Configure Cloudflare Workers Builds on the `peakviber/telemic` repository with:

- **Root directory**: `clients/web-send`
- **Build command**: *(leave empty or `npm test`)*
- **Deploy command**: `npx cf deploy ./public`

### Manual Deploy

```sh
npm install
CF_SEND_TELEMETRY=false npx cf deploy ./public
```
