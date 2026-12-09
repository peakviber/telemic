# Telemic Protocol v2

Protocol v2 is the wire protocol for Telemic 1.0+. It replaces the v0.x raw-UDP + ChaCha20-Poly1305 protocol (`RMC2`) with a single transport shared by both native senders and browser senders (`send.telemic.app`).

Protocol v2 is **not** wire-compatible with v0.x.

## 1. Transport & Addressing

- **Transport**: WebTransport over HTTP/3 (QUIC, TLS 1.3).
- **Encryption & integrity**: Provided by QUIC/TLS 1.3. There is no application-layer encryption.
- **Network transparency**: Senders connect directly to any reachable IP or hostname (Tailscale, LAN, VPN). The protocol makes no assumptions about the underlying network.
- **Default UDP port**: `47810`. Receivers bind the first free port in `[47810, 47812..=47819]`. Port `47811` is reserved for the local macOS Core Audio driver loopback.

### Certificates & Pinning

- A receiver persists its receiver identity and pairing token when configured with a state directory. It keeps `current` and `next` self-signed ECDSA P-256 certificates, each valid for 14 days (the WebTransport `serverCertificateHashes` maximum).
- The receiver promotes `next` to `current` once it has been advertised for 6 days. Each certificate remains served until it is 12 days old; if rotation is missed until `next` reaches that age (for example, the receiver is offline for more than 12 days), the receiver generates a fresh pair and senders may need to scan again.
- Receivers advertise both certificate hashes in `cert_hashes`. Senders SHOULD save every hash from the latest status and pin all of them in WebTransport `serverCertificateHashes` (browsers) or the TLS certificate verifier (native).
- `cert_hashes_valid_until` is the Unix time in seconds after which none of the currently advertised hashes will be served. Senders offline for roughly 6–12 days may need to re-scan if they have no currently served pin.
- Senders connecting to a receiver with a publicly trusted certificate (e.g. Tailscale HTTPS `*.ts.net`) omit `serverCertificateHashes`.

## 2. Pairing URL & Session Paths

### Pairing URL

Displayed as a QR code or copyable link by the receiver:

```text
https://send.telemic.app/#a=<host:port>&t=<pairing_token>&h=<cert_sha256>[&n=<name>]
```

The parameters live in the URL fragment (`#...`) so they are never sent to the static hosting server.

| Parameter | Required | Encoding | Meaning |
|---|---|---|---|
| `a` | yes | `host:port` (IPv6 bracketed, e.g. `[fd7a::1]:47810`) | Receiver address and UDP port |
| `t` | yes | base64url (no padding), 16 random bytes | Receiver's current pairing token |
| `h` | no | base64url (no padding), 32 bytes | SHA-256 digest of receiver's TLS certificate (required for self-signed certs) |
| `n` | no | UTF-8 percent-encoded | Receiver display name (for UI preview before connecting) |

### WebTransport Session Paths

Senders open a WebTransport session to `https://<host:port><path>`:

| Path | Who uses it | Receiver behavior |
|---|---|---|
| `/v2/t/<pairing_token>` | Browser or native sender with a QR/link | Accept if `<pairing_token>` matches the receiver's active pairing token; otherwise reject with HTTP `403`. Session is immediately approved. |
| `/v2/d/<device_token>` | Previously approved sender reconnecting | Accept if `<device_token>` is in the receiver's allowlist; otherwise reject with HTTP `403`. Session is immediately approved. |
| `/v2/pair` | Unpaired native sender (e.g. LAN/Tailnet discovery) | Accept session; wait for `hello` on the control stream; place sender in `pending` state until the receiver user approves or denies. Audio datagrams are dropped while not approved. |

## 3. Datagrams (Latency-Sensitive)

All multi-byte integers are **big-endian**. Every datagram begins with:

```text
byte 0: version = 0x02
byte 1: kind    (0x01 = AUDIO, 0x02 = PING, 0x03 = PONG)
```

Datagrams with an unknown `version` or `kind`, or truncated length, MUST be ignored.

### 3.1 `AUDIO` (`version = 0x02`, `kind = 0x01`)

```text
offset  size   field
0       1      version = 0x02
1       1      kind = 0x01
2       1      frame_ms      (10 or 20; 48 kHz mono -> 480 or 960 samples)
3       1      count         (1..=4, number of Opus frames in this datagram)
4       4      seq           (u32 BE; sequence number of frames[0], starts at 0, wraps mod 2^32)
8       4      timestamp_ms  (u32 BE; sender monotonic clock in ms, wraps mod 2^32)
12      ...    count entries of:
                 len(u16 BE) | opus_payload(len bytes)
```

- `frames[0]` is the newest frame (`seq`), `frames[1]` is `seq - 1`, ..., `frames[i]` is `seq.wrapping_sub(i)`.
- Standard redundancy is `count = 3` (newest frame + 2 previous frames), allowing exact recovery of up to 2 consecutive lost datagrams. On the first 1–2 packets of a stream, `count` is 1 then 2.
- `len` MUST be `> 0`. Receivers ignore malformed packets whose declared lengths exceed the datagram size.
- Total datagram size MUST stay within the connection's `max_datagram_size` (typically ~1200 bytes; at 32 kbit/s, 3 × 20 ms frames is ~260 bytes).

### 3.2 `PING` (`kind = 0x02`) and `PONG` (`kind = 0x03`)

```text
offset  size   field
0       1      version = 0x02
1       1      kind = 0x02 (PING) or 0x03 (PONG)
2       4      ping_id (u32 BE)
6       8      sent_us (u64 BE; sender monotonic microseconds)
```

Fixed length: **14 bytes**. Upon receiving a valid `PING`, the receiver immediately sends a `PONG` with `kind = 0x03` and bytes `2..14` copied verbatim.

## 4. Control Stream (Reliable)

Immediately after the WebTransport session is ready, the sender opens **one client-initiated bidirectional stream**.

- Framing: newline-delimited UTF-8 JSON (`\n`, `0x0A`), maximum **4096 bytes** per line.
- Unknown fields MUST be ignored for forward compatibility.
- Senders MAY stream audio without opening the control stream only for minimal debugging; 1.0 clients MUST open it.

### 4.1 Client → Receiver Messages

#### `hello`
Sent once after opening the control stream.

```json
{"type":"hello","device_id":"550e8400-e29b-41d4-a716-446655440000","name":"Ning's iPhone","client":"web","version":"1.0.0"}
```

- `device_id`: persistent UUID generated by the client (stored in `localStorage` for web, Keychain/UserDefaults for native).
- `name`: human-readable device name (max 64 UTF-8 bytes).
- `client`: `"web"`, `"macos"`, `"windows"`, `"ios"`, `"android"`, `"linux"`, or `"cli"`.
- `version`: client version string.

#### `bye`
Sent before a graceful disconnect.

```json
{"type":"bye","reason":"user_stop"}
```

### 4.2 Receiver → Client Messages

#### `status`
Sent immediately after `hello` and whenever the sender's state changes.

```json
{"type":"status","state":"active","receiver_name":"Mac Studio","receiver_version":"1.0.0","cert_hashes":["<current-sha256>","<next-sha256>"],"cert_hashes_valid_until":1735689600,"device_token":"..."}
```

- `state`:
  - `"pending"`: waiting for receiver user approval.
  - `"active"`: approved and currently feeding the virtual microphone.
  - `"standby"`: approved, but another sender is currently active (receiver is not routing this sender's audio).
  - `"denied"`: rejected by the receiver user; receiver closes the session shortly after.
- `receiver_version`: version string reported by the host receiver application.
- `cert_hashes` (optional): base64url SHA-256 hashes for the current and next server certificates. Senders SHOULD persist the full list and pin every hash.
- `cert_hashes_valid_until` (optional): Unix timestamp in seconds after which none of the hashes in `cert_hashes` will be served. Older receivers may omit it.
- `device_token` (optional): 16-byte base64url token issued when a sender is approved, so it can reconnect via `/v2/d/<device_token>` without scanning a new QR code.

#### `stats`
Sent once per second while the sender is `active`.

```json
{"type":"stats","packets":250,"frames":250,"recovered":1,"concealed":0,"late":0,"resyncs":0,"jitter_ms":4.2,"buffer_ms":28.5,"quic_rtt_ms":10.6,"peak":0.24}
```

## 5. Audio Codec Parameters

- **Codec**: Opus
- **Sample rate**: `48000 Hz`
- **Channels**: `1` (mono)
- **Frame duration**: `10 ms` (480 samples) or `20 ms` (960 samples). Native senders default to `10 ms`; browser senders default to `20 ms` with a `10 ms` option.
- **Bitrate**: `32000 bit/s`
- **DTX**: disabled (`usedtx = false`), so speech onset is not clipped during dictation.
- **In-band FEC**: disabled (`useinbandfec = false`), since packet-level redundancy (`count = 3`) recovers full-quality frames.
- **Decoded output**: 48 kHz mono `float32` PCM (`[-1.0, 1.0]`).

## 6. Receiver Playback Rules

- **Single active sender by default**: when a newly approved sender starts sending audio, the receiver may either switch to it or hold it in `standby` according to user policy. Streams MUST NOT interleave unmixed into the virtual mic.
- **Reorder & loss recovery**:
  - Maintain `play_seq` (next expected sequence number) and a small reorder map.
  - If a frame arrives via `frames[i]` (`i > 0`) before `play_seq` has passed it, store it and count it as `recovered` when played.
  - If `highest_seq - play_seq >= loss_wait` (default `3`), advance `play_seq` and invoke Opus PLC (`concealed`).
  - If `seq` jumps ahead by more than `resync_gap` (default `50` frames), reset the jitter buffer to `seq`.
- **Single-layer adaptive playout**:
  - Jitter buffering and gentle clock-drift resampling (±0.1%) live in `telemic-core`.
  - Platform virtual microphone drivers keep only a minimal safety prebuffer (~10 ms) rather than stacking a second large buffer.

## 7. Test Vectors

Machine-readable test vectors for datagram encoding/decoding, pairing URL parsing, and control JSON messages live in [`docs/vectors/protocol-v2.json`](vectors/protocol-v2.json). Both `core/` (Rust) and `clients/web-send/` (JS) test suites MUST verify against this file.
