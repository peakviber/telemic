// Telemic Protocol v2 wire codec, pairing URL parser, and control stream framing.
// Pure ES module with zero external dependencies (runs in browsers and Node 24+).

export const PROTOCOL_VERSION = 0x02;
export const KIND_AUDIO = 0x01;
export const KIND_PING = 0x02;
export const KIND_PONG = 0x03;

export const AUDIO_HEADER_SIZE = 12;
export const PING_PONG_SIZE = 14;
export const MAX_AUDIO_FRAMES = 4;
export const STANDARD_REDUNDANCY_COUNT = 3;
export const MAX_CONTROL_LINE_BYTES = 4096;
export const MAX_DEVICE_NAME_BYTES = 64;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const ADDR_RE = /^(?:\[[0-9a-fA-F:]+\]|[^:\s/]+):(\d{1,5})$/;

export interface ParsedPairingTarget {
  addr: string;
  token: string;
  certHashB64Url: string | null;
  certHash: Uint8Array | null;
  certHashes: string[];
  name: string | null;
}

export interface ReceiverTarget extends ParsedPairingTarget {
  certHashesValidUntil: number | null;
  deviceToken: string | null;
}

export interface AudioDatagramInput {
  frameMs: number;
  seq: number;
  timestampMs: number;
  frames: Uint8Array[];
  maxDatagramSize?: number;
}

export type DecodedDatagram =
  | {
      kind: "audio";
      version: number;
      frameMs: number;
      count: number;
      seq: number;
      timestampMs: number;
      frames: Uint8Array[];
    }
  | {
      kind: "ping" | "pong";
      version: number;
      pingId: number;
      sentUs: bigint;
    };

export function decodeBase64Url(str: unknown): Uint8Array | null {
  if (typeof str !== "string" || str.length === 0 || !B64URL_RE.test(str)) {
    return null;
  }
  if (str.length % 4 === 1) {
    return null;
  }
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function encodeBase64Url(bytes: ArrayLike<number>): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function normalizeCertHashes(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const hashes: string[] = [];
  for (const hash of value as unknown[]) {
    const decoded = decodeBase64Url(hash);
    if (typeof hash !== "string" || !decoded || decoded.length !== 32) return [];
    if (!hashes.includes(hash)) hashes.push(hash);
  }
  return hashes;
}

export function mergeReceiverTarget(
  prev: ReceiverTarget | null | undefined,
  parsed: ParsedPairingTarget,
): ReceiverTarget {
  const certHashB64Url = parsed.certHashB64Url ?? null;
  const prevHashes = normalizeCertHashes(prev?.certHashes);
  const sameReceiver = Boolean(
    prev &&
      prev.addr === parsed.addr &&
      ((certHashB64Url && prevHashes.includes(certHashB64Url)) ||
        (parsed.token && parsed.token === prev.token)),
  );
  const certHashes = sameReceiver
    ? prevHashes
    : normalizeCertHashes(certHashB64Url ? [certHashB64Url] : []);
  if (sameReceiver && certHashB64Url && !certHashes.includes(certHashB64Url)) {
    certHashes.push(certHashB64Url);
  }
  const targetCertHashB64Url = sameReceiver ? (certHashes[0] ?? null) : certHashB64Url;

  return {
    addr: parsed.addr,
    token: parsed.token,
    certHashB64Url: targetCertHashB64Url,
    certHash: targetCertHashB64Url ? decodeBase64Url(targetCertHashB64Url) : null,
    certHashes,
    certHashesValidUntil: sameReceiver ? (prev?.certHashesValidUntil ?? null) : null,
    name: parsed.name || (sameReceiver ? (prev?.name ?? null) : null),
    deviceToken: sameReceiver ? (prev?.deviceToken ?? null) : null,
  };
}

export function pairingExpired(validUntil: unknown, nowSec: unknown): boolean {
  return (
    typeof validUntil === "number" &&
    Number.isFinite(validUntil) &&
    typeof nowSec === "number" &&
    Number.isFinite(nowSec) &&
    nowSec > validUntil
  );
}

export function isValidAddr(addr: unknown): boolean {
  if (typeof addr !== "string") return false;
  const m = ADDR_RE.exec(addr);
  if (!m) return false;
  const port = Number(m[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * Parse a Telemic v2 pairing URL or fragment:
 *   https://send.telemic.app/#a=<host:port>&t=<token>[&h=<sha256>][&n=<name>]
 */
export function parsePairingUrl(input: unknown): ParsedPairingTarget | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let fragment: string;
  const hashIdx = trimmed.indexOf("#");
  if (hashIdx >= 0) {
    fragment = trimmed.slice(hashIdx + 1);
  } else if (trimmed.includes("://")) {
    return null;
  } else {
    fragment = trimmed;
  }

  if (!fragment) return null;

  const params = new Map<string, string>();
  for (const part of fragment.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const rawKey = part.slice(0, eq);
    const rawVal = part.slice(eq + 1);
    let key: string;
    let val: string;
    try {
      key = decodeURIComponent(rawKey);
      val = decodeURIComponent(rawVal);
    } catch {
      return null;
    }
    if (!params.has(key)) {
      params.set(key, val);
    }
  }

  const addr = params.get("a") || "";
  const token = params.get("t") || "";
  const certHashB64Url = params.get("h") || null;
  const name = params.get("n") || null;

  if (!isValidAddr(addr) || !token) {
    return null;
  }

  let certHash: Uint8Array | null = null;
  if (certHashB64Url !== null) {
    certHash = decodeBase64Url(certHashB64Url);
    if (!certHash || certHash.length !== 32) {
      return null;
    }
  }

  return {
    addr,
    token,
    certHashB64Url,
    certHash,
    certHashes: normalizeCertHashes(certHashB64Url ? [certHashB64Url] : []),
    name,
  };
}

export function buildPairingFragment({
  addr,
  token,
  certHashB64Url,
  name,
}: Pick<ParsedPairingTarget, "addr" | "token" | "certHashB64Url" | "name">): string {
  const parts = [`a=${addr}`, `t=${token}`];
  if (certHashB64Url) parts.push(`h=${certHashB64Url}`);
  if (name) parts.push(`n=${encodeURIComponent(name)}`);
  return `#${parts.join("&")}`;
}

export function buildSessionUrl(
  addr: string,
  { deviceToken, pairingToken }: { deviceToken?: string | null; pairingToken?: string | null },
): string {
  if (deviceToken) {
    return `https://${addr}/v2/d/${encodeURIComponent(deviceToken)}`;
  }
  return `https://${addr}/v2/t/${encodeURIComponent(pairingToken as string)}`;
}

function audioFrame(frames: Uint8Array[], index: number): Uint8Array {
  const frame = frames[index];
  if (!frame) throw new RangeError(`Invalid Opus frame at index ${index}`);
  return frame;
}

export function encodeAudioDatagram({
  frameMs,
  seq,
  timestampMs,
  frames,
  maxDatagramSize,
}: AudioDatagramInput): Uint8Array {
  if (frameMs !== 10 && frameMs !== 20) {
    throw new RangeError(`Invalid frameMs: ${frameMs} (expected 10 or 20)`);
  }
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > MAX_AUDIO_FRAMES) {
    throw new RangeError(`Invalid frame count: ${frames?.length} (expected 1..${MAX_AUDIO_FRAMES})`);
  }

  let count = frames.length;
  for (let i = 0; i < count; i++) {
    const f = audioFrame(frames, i);
    if (!(f instanceof Uint8Array) || f.length === 0 || f.length > 0xffff) {
      throw new RangeError(`Invalid Opus frame at index ${i}`);
    }
  }

  let size = AUDIO_HEADER_SIZE;
  for (let i = 0; i < count; i++) {
    size += 2 + audioFrame(frames, i).length;
  }

  if (typeof maxDatagramSize === "number" && maxDatagramSize > 0) {
    while (count > 1 && size > maxDatagramSize) {
      count--;
      size -= 2 + audioFrame(frames, count).length;
    }
  }

  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  out[0] = PROTOCOL_VERSION;
  out[1] = KIND_AUDIO;
  out[2] = frameMs;
  out[3] = count;
  dv.setUint32(4, seq >>> 0, false);
  dv.setUint32(8, timestampMs >>> 0, false);

  let off = AUDIO_HEADER_SIZE;
  for (let i = 0; i < count; i++) {
    const f = audioFrame(frames, i);
    dv.setUint16(off, f.length, false);
    out.set(f, off + 2);
    off += 2 + f.length;
  }
  return out;
}

function encodePingPong(kind: number, pingId: number, sentUs: bigint | number | string): Uint8Array {
  const out = new Uint8Array(PING_PONG_SIZE);
  const dv = new DataView(out.buffer);
  out[0] = PROTOCOL_VERSION;
  out[1] = kind;
  dv.setUint32(2, pingId >>> 0, false);
  dv.setBigUint64(6, BigInt(sentUs), false);
  return out;
}

export function encodePing(pingId: number, sentUs: bigint | number | string): Uint8Array {
  return encodePingPong(KIND_PING, pingId, sentUs);
}

export function encodePong(pingId: number, sentUs: bigint | number | string): Uint8Array {
  return encodePingPong(KIND_PONG, pingId, sentUs);
}

export function decodeDatagram(input: Uint8Array | ArrayBuffer | ArrayLike<number>): DecodedDatagram | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 2 || bytes[0] !== PROTOCOL_VERSION) {
    return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = bytes[1] ?? 0;

  if (kind === KIND_AUDIO) {
    if (bytes.length < AUDIO_HEADER_SIZE) return null;
    const frameMs = bytes[2] ?? 0;
    if (frameMs !== 10 && frameMs !== 20) return null;
    const count = bytes[3] ?? 0;
    if (count < 1 || count > MAX_AUDIO_FRAMES) return null;
    const seq = dv.getUint32(4, false);
    const timestampMs = dv.getUint32(8, false);
    const frames: Uint8Array[] = [];
    let off = AUDIO_HEADER_SIZE;
    for (let i = 0; i < count; i++) {
      if (off + 2 > bytes.length) return null;
      const len = dv.getUint16(off, false);
      if (len === 0 || off + 2 + len > bytes.length) return null;
      frames.push(bytes.subarray(off + 2, off + 2 + len));
      off += 2 + len;
    }
    if (off !== bytes.length) return null;
    return {
      kind: "audio",
      version: PROTOCOL_VERSION,
      frameMs,
      count,
      seq,
      timestampMs,
      frames,
    };
  }

  if (kind === KIND_PING || kind === KIND_PONG) {
    if (bytes.length !== PING_PONG_SIZE) return null;
    return {
      kind: kind === KIND_PING ? "ping" : "pong",
      version: PROTOCOL_VERSION,
      pingId: dv.getUint32(2, false),
      sentUs: dv.getBigUint64(6, false),
    };
  }

  return null;
}

export function truncateUtf8(str: unknown, maxBytes = MAX_DEVICE_NAME_BYTES): string {
  if (typeof str !== "string") return "";
  let out = "";
  let used = 0;
  for (const ch of str) {
    const len = textEncoder.encode(ch).length;
    if (used + len > maxBytes) break;
    out += ch;
    used += len;
  }
  return out;
}

export function encodeControlMessage(msg: unknown): Uint8Array {
  const line = `${JSON.stringify(msg)}\n`;
  const bytes = textEncoder.encode(line);
  if (bytes.length > MAX_CONTROL_LINE_BYTES) {
    throw new RangeError(`Control message exceeds ${MAX_CONTROL_LINE_BYTES} bytes`);
  }
  return bytes;
}

/**
 * Stateful newline-delimited JSON decoder for a control stream.
 * Calls `onMessage(parsedObj)` for each valid JSON line.
 */
export function createControlLineDecoder(
  onMessage: (msg: Record<string, unknown>) => void,
  maxLineBytes = MAX_CONTROL_LINE_BYTES,
): { push(chunk: Uint8Array | ArrayBuffer | ArrayLike<number>): void } {
  let buf = new Uint8Array(0);
  let discardUntilNewline = false;

  return {
    push(chunk) {
      const incoming = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      if (incoming.length === 0) return;

      const merged = new Uint8Array(buf.length + incoming.length);
      merged.set(buf, 0);
      merged.set(incoming, buf.length);

      let start = 0;
      for (let i = 0; i < merged.length; i++) {
        if (merged[i] === 0x0a) {
          const lineBytes = merged.subarray(start, i);
          start = i + 1;
          if (discardUntilNewline) {
            discardUntilNewline = false;
            continue;
          }
          if (lineBytes.length === 0 || lineBytes.length > maxLineBytes) {
            continue;
          }
          const text = textDecoder.decode(lineBytes).trim();
          if (!text) continue;
          try {
            const obj = JSON.parse(text);
            if (obj && typeof obj === "object") {
              onMessage(obj as Record<string, unknown>);
            }
          } catch {
            // Ignore malformed JSON lines.
          }
        }
      }

      const remaining = merged.subarray(start);
      if (discardUntilNewline || remaining.length > maxLineBytes) {
        buf = new Uint8Array(0);
        discardUntilNewline = true;
      } else {
        buf = remaining.slice();
      }
    },
  };
}
