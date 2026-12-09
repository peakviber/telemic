import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import {
  PROTOCOL_VERSION,
  buildPairingFragment,
  buildSessionUrl,
  createControlLineDecoder,
  decodeBase64Url,
  decodeDatagram,
  encodeAudioDatagram,
  encodeBase64Url,
  encodeControlMessage,
  encodePing,
  encodePong,
  mergeReceiverTarget,
  normalizeCertHashes,
  pairingExpired,
  parsePairingUrl,
  truncateUtf8,
  type ParsedPairingTarget,
} from "../src/lib/protocol";

const __dirname = dirname(fileURLToPath(import.meta.url));
const vectorsPath = resolve(__dirname, "../../../docs/vectors/protocol-v2.json");
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8"));

function hexToBytes(hex: string): Uint8Array {
  if (hex.length === 0) return new Uint8Array(0);
  assert.equal(hex.length % 2, 0);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseRequired(input: string): ParsedPairingTarget {
  const parsed = parsePairingUrl(input);
  assert.ok(parsed);
  return parsed;
}

describe("Protocol v2 audio datagrams (vectors)", () => {
  for (const vec of vectors.audio_datagrams) {
    it(`encodes and decodes ${vec.name}`, () => {
      const frames = vec.frames_hex.map(hexToBytes);
      const encoded = encodeAudioDatagram({
        frameMs: vec.frame_ms,
        seq: vec.seq,
        timestampMs: vec.timestamp_ms,
        frames,
      });
      assert.equal(bytesToHex(encoded), vec.datagram_hex);

      const decoded = decodeDatagram(hexToBytes(vec.datagram_hex));
      assert.ok(decoded && decoded.kind === "audio", "expected valid audio datagram");
      assert.equal(decoded.kind, "audio");
      assert.equal(decoded.version, PROTOCOL_VERSION);
      assert.equal(decoded.frameMs, vec.frame_ms);
      assert.equal(decoded.count, vec.frames_hex.length);
      assert.equal(decoded.seq, vec.seq);
      assert.equal(decoded.timestampMs, vec.timestamp_ms);
      assert.deepEqual(
        decoded.frames.map(bytesToHex),
        vec.frames_hex,
      );
    });
  }

  it("trims redundant frames to respect maxDatagramSize", () => {
    const frames = [
      new Uint8Array(100).fill(1),
      new Uint8Array(100).fill(2),
      new Uint8Array(100).fill(3),
    ];
    // 12 header + 2 * (2 + 100) = 216 bytes; 3 frames would be 318 bytes.
    const encoded = encodeAudioDatagram({
      frameMs: 20,
      seq: 5,
      timestampMs: 500,
      frames,
      maxDatagramSize: 250,
    });
    const decoded = decodeDatagram(encoded);
    assert.ok(decoded && decoded.kind === "audio");
    assert.equal(decoded.count, 2);
    assert.equal(decoded.frames.length, 2);
    assert.equal(decoded.frames[0]?.[0], 1);
    assert.equal(decoded.frames[1]?.[0], 2);
  });
});

describe("Protocol v2 invalid datagrams (vectors + edge cases)", () => {
  for (const vec of vectors.invalid_datagrams) {
    it(`rejects ${vec.name}`, () => {
      const decoded = decodeDatagram(hexToBytes(vec.datagram_hex));
      assert.equal(decoded, null);
    });
  }

  it("rejects unsupported frame_ms, count > 4, trailing bytes, and oversized ping", () => {
    // frame_ms = 15 (0x0f)
    assert.equal(decodeDatagram(hexToBytes("02010f0100000000000000000001aa")), null);
    // count = 5
    assert.equal(decodeDatagram(hexToBytes("0201140500000000000000000001aa0001bb0001cc0001dd0001ee")), null);
    // trailing garbage byte after valid audio datagram
    assert.equal(decodeDatagram(hexToBytes("0201140100000000000003e80004fc010203ff")), null);
    // ping with extra byte (15 bytes instead of 14)
    assert.equal(decodeDatagram(hexToBytes("020200000007000462d53c8abac000")), null);
  });
});

describe("Protocol v2 ping/pong datagrams (vectors)", () => {
  for (const vec of vectors.ping_pong) {
    it(`round-trips ${vec.name}`, () => {
      const ping = encodePing(vec.ping_id, BigInt(vec.sent_us));
      assert.equal(bytesToHex(ping), vec.ping_hex);

      const pong = encodePong(vec.ping_id, BigInt(vec.sent_us));
      assert.equal(bytesToHex(pong), vec.pong_hex);

      const decodedPing = decodeDatagram(ping);
      assert.deepEqual(decodedPing, {
        kind: "ping",
        version: PROTOCOL_VERSION,
        pingId: vec.ping_id,
        sentUs: BigInt(vec.sent_us),
      });

      const decodedPong = decodeDatagram(pong);
      assert.deepEqual(decodedPong, {
        kind: "pong",
        version: PROTOCOL_VERSION,
        pingId: vec.ping_id,
        sentUs: BigInt(vec.sent_us),
      });
    });
  }
});

describe("Protocol v2 pairing URLs (vectors + edge cases)", () => {
  for (const vec of vectors.pairing_urls) {
    it(`parses ${vec.addr}`, () => {
      const parsed = parsePairingUrl(vec.url);
      assert.ok(parsed, `expected valid pairing URL: ${vec.url}`);
      assert.equal(parsed.addr, vec.addr);
      assert.equal(parsed.token, vec.token);
      assert.equal(parsed.certHashB64Url, vec.cert_hash_b64url);
      assert.deepEqual(
        parsed.certHashes,
        vec.cert_hash_b64url ? [vec.cert_hash_b64url] : [],
      );
      assert.equal(parsed.name, vec.name);

      if (vec.cert_hash_b64url) {
        assert.ok(parsed.certHash instanceof Uint8Array);
        assert.equal(parsed.certHash.length, 32);
        assert.deepEqual(decodeBase64Url(encodeBase64Url(parsed.certHash)), parsed.certHash);
      } else {
        assert.equal(parsed.certHash, null);
      }

      // Round-trip via buildPairingFragment
      const reparsed = parsePairingUrl(buildPairingFragment(parsed));
      assert.ok(reparsed);
      assert.equal(reparsed.addr, parsed.addr);
      assert.equal(reparsed.token, parsed.token);
      assert.equal(reparsed.certHashB64Url, parsed.certHashB64Url);
      assert.equal(reparsed.name, parsed.name);
    });
  }

  it("rejects malformed pairing URLs and cert hashes", () => {
    assert.equal(parsePairingUrl(""), null);
    assert.equal(parsePairingUrl("https://send.telemic.app/"), null);
    assert.equal(parsePairingUrl("#a=100.98.70.33:47810"), null); // missing t
    assert.equal(parsePairingUrl("#t=M7DFGcYahX9Hw16_bRNm6A"), null); // missing a
    assert.equal(parsePairingUrl("#a=100.98.70.33&t=abc"), null); // missing port
    assert.equal(parsePairingUrl("#a=100.98.70.33:99999&t=abc"), null); // invalid port
    assert.equal(parsePairingUrl("#a=100.98.70.33:47810&t=abc&h=AAAA"), null); // hash != 32 bytes
    assert.equal(parsePairingUrl("#a=100.98.70.33:47810&t=abc&h=not+valid+b64url!"), null);
    assert.equal(decodeBase64Url("abc="), null);
  });

  it("builds v2 session URLs preferring device_token over pairing_token", () => {
    assert.equal(
      buildSessionUrl("100.98.70.33:47810", { deviceToken: "devTok", pairingToken: "pairTok" }),
      "https://100.98.70.33:47810/v2/d/devTok",
    );
    assert.equal(
      buildSessionUrl("[fd7a::1]:47810", { deviceToken: null, pairingToken: "pairTok" }),
      "https://[fd7a::1]:47810/v2/t/pairTok",
    );
  });
});

describe("certificate hash and pairing expiry helpers", () => {
  const hash1 = encodeBase64Url(new Uint8Array(32).fill(1));
  const hash2 = encodeBase64Url(new Uint8Array(32).fill(2));

  it("normalizes valid certificate hash lists and removes duplicates", () => {
    assert.deepEqual(normalizeCertHashes([hash1, hash2, hash1]), [hash1, hash2]);
    assert.deepEqual(normalizeCertHashes([]), []);
    assert.deepEqual(normalizeCertHashes(null), []);
  });

  it("rejects the whole list if any certificate hash is invalid", () => {
    assert.deepEqual(normalizeCertHashes([hash1, "not-a-hash"]), []);
    assert.deepEqual(normalizeCertHashes([hash1, encodeBase64Url(new Uint8Array(31))]), []);
  });

  it("preserves saved receiver state when reapplying the same pairing link", () => {
    const parsed = parseRequired(`#a=100.98.70.33:47810&t=pair-token&h=${hash1}`);
    const saved = {
      ...mergeReceiverTarget(null, parsed),
      certHashes: [hash1, hash2],
      certHashesValidUntil: 200,
      deviceToken: "saved-device-token",
    };

    const merged = mergeReceiverTarget(saved, parsed);
    assert.deepEqual(merged.certHashes, [hash1, hash2]);
    assert.equal(merged.certHashesValidUntil, 200);
    assert.equal(merged.deviceToken, "saved-device-token");
  });

  it("preserves saved receiver state when the persistent token matches a stale link hash", () => {
    const parsed = parseRequired(`#a=100.98.70.33:47810&t=pair-token&h=${hash1}`);
    const saved = {
      ...mergeReceiverTarget(null, parsed),
      certHashes: [hash1, hash2],
      certHashesValidUntil: 200,
      deviceToken: "saved-device-token",
      name: "Saved Receiver",
    };
    const staleHash = encodeBase64Url(new Uint8Array(32).fill(3));
    const staleLink = parseRequired(
      `#a=100.98.70.33:47810&t=pair-token&h=${staleHash}`,
    );

    const merged = mergeReceiverTarget(saved, staleLink);
    assert.deepEqual(merged.certHashes, [hash1, hash2, staleHash]);
    assert.equal(merged.certHashesValidUntil, 200);
    assert.equal(merged.deviceToken, "saved-device-token");
    assert.equal(merged.name, "Saved Receiver");
    assert.equal(merged.certHashB64Url, hash1);
    assert.deepEqual(merged.certHash, decodeBase64Url(hash1));
  });

  it("drops saved receiver state for an unknown hash and different token at the same address", () => {
    const previous = {
      ...mergeReceiverTarget(
        null,
        parseRequired(`#a=100.98.70.33:47810&t=old-token&h=${hash1}`),
      ),
      certHashes: [hash1, hash2],
      certHashesValidUntil: 200,
      deviceToken: "saved-device-token",
    };
    const parsed = parseRequired(`#a=100.98.70.33:47810&t=new-token&h=${encodeBase64Url(new Uint8Array(32).fill(3))}`);

    const merged = mergeReceiverTarget(previous, parsed);
    assert.deepEqual(merged.certHashes, [parsed.certHashB64Url]);
    assert.equal(merged.certHashesValidUntil, null);
    assert.equal(merged.deviceToken, null);
  });

  it("treats a different address as a fresh receiver pairing", () => {
    const previous = {
      ...mergeReceiverTarget(
        null,
        parseRequired(`#a=100.98.70.33:47810&t=old-token&h=${hash1}`),
      ),
      certHashes: [hash1, hash2],
      certHashesValidUntil: 200,
      deviceToken: "saved-device-token",
    };
    const parsed = parseRequired(`#a=100.98.70.34:47810&t=new-token&h=${hash1}`);

    const merged = mergeReceiverTarget(previous, parsed);
    assert.deepEqual(merged.certHashes, [hash1]);
    assert.equal(merged.certHashesValidUntil, null);
    assert.equal(merged.deviceToken, null);
  });

  it("treats expiration as strictly after the advertised Unix timestamp", () => {
    assert.equal(pairingExpired(100, 100), false);
    assert.equal(pairingExpired(100, 100.1), true);
    assert.equal(pairingExpired(null, 101), false);
    assert.equal(pairingExpired(100, Number.NaN), false);
  });
});

describe("Control stream NDJSON framing and UTF-8 helpers", () => {
  it("encodes and decodes chunked NDJSON messages", () => {
    const received: Record<string, unknown>[] = [];
    const dec = createControlLineDecoder((msg) => received.push(msg));

    const m1 = encodeControlMessage({ type: "status", state: "active", device_token: "tok1" });
    const m2 = encodeControlMessage({ type: "stats", packets: 42, jitter_ms: 3.5 });

    // Split across arbitrary byte boundaries
    const combined = new Uint8Array(m1.length + m2.length);
    combined.set(m1, 0);
    combined.set(m2, m1.length);

    dec.push(combined.subarray(0, 10));
    dec.push(combined.subarray(10, m1.length + 5));
    dec.push(combined.subarray(m1.length + 5));

    assert.equal(received.length, 2);
    assert.equal(received[0]?.type, "status");
    assert.equal(received[0]?.device_token, "tok1");
    assert.equal(received[1]?.type, "stats");
    assert.equal(received[1]?.packets, 42);
  });

  it("ignores oversized and malformed lines without breaking subsequent messages", () => {
    const received: Record<string, unknown>[] = [];
    const dec = createControlLineDecoder((msg) => received.push(msg), 64);
    const enc = new TextEncoder();

    dec.push(enc.encode(`{"type":"huge","pad":"${"x".repeat(100)}"}\n`));
    dec.push(enc.encode("not-json\n"));
    dec.push(encodeControlMessage({ type: "status", state: "standby" }));

    assert.equal(received.length, 1);
    assert.equal(received[0]?.state, "standby");
  });

  it("truncates UTF-8 device names without splitting multi-byte characters", () => {
    const chinese = "我的远程麦克风设备名称非常长需要被安全截断到六十四字节以内";
    const truncated = truncateUtf8(chinese, 64);
    assert.ok(new TextEncoder().encode(truncated).length <= 64);
    assert.equal(truncated, chinese.slice(0, truncated.length));
  });
});
