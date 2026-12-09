# send.telemic.app

Astro static browser sender for Telemic 1.0 (Protocol v2), deployed to Cloudflare Workers Builds as `send.telemic.app`.

The sender captures microphone audio with an AudioWorklet, encodes 48 kHz mono Opus with WebCodecs `AudioEncoder`, and streams directly to a Telemic receiver over WebTransport (HTTP/3 / QUIC). Pairing parameters stay in the URL fragment (`#...`); audio never passes through the hosting server.

## Requirements

- **Browsers**: Chrome, Edge, Firefox, or Safari 26.4+ (requires WebTransport and WebCodecs `AudioEncoder` in a secure context).
- **Chrome Local Network Access**: Chrome prompts for local network access the first time it connects to a LAN or Tailscale IP; click Allow.
- **iOS Safari**: iOS stops browser microphone capture when the screen locks or Safari is backgrounded.

## Local development

Use Node 24+:

```sh
npm ci
npm run dev
```

WebTransport and microphone access require a secure context (`https://` or `http://localhost`).
To preview the built site locally, run `npm run build` followed by `npm run preview`.

## Tests

```sh
npm run lint
npm test
npm run build
```

Protocol tests read shared vectors from `../../docs/vectors/protocol-v2.json`.

## Deployment (Cloudflare Workers Builds)

This is a static Astro site deployed as an assets-only Cloudflare Worker (`telemic-send`) mapped to `send.telemic.app` via `cloudflare.config.ts`.

### Git Integration Settings

Configure Cloudflare Workers Builds on the `peakviber/telemic` repository with:

- **Root directory**: `clients/web-send`
- **Build command**: `npm run build`
- **Deploy command**: `npx cf deploy ./dist`
- **Preview command**: `npx cf previews deploy ./dist`
- **Build variable**: `CF_SEND_TELEMETRY=false`

### Manual Deploy

```sh
npm ci
npm run deploy
```
