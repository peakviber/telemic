import {
  decodeBase64Url,
  normalizeCertHashes,
  truncateUtf8,
  type ReceiverTarget,
} from "./protocol";
import type { LocaleCode } from "./i18n";

export const STORAGE_KEYS = {
  deviceId: "telemic.device_id",
  receiver: "telemic.receiver",
  deviceName: "telemic.device_name",
  lang: "telemic.lang",
  settings: "telemic.settings",
} as const;

export interface AudioSettings {
  frameMs: 10 | 20;
  ns: boolean;
  agc: boolean;
}

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getOrCreateDeviceId(): string {
  let id = storageGet(STORAGE_KEYS.deviceId);
  if (!id) {
    id = generateUuid();
    storageSet(STORAGE_KEYS.deviceId, id);
  }
  return id;
}

export function defaultDeviceName(): string {
  const ua = navigator.userAgent || "";
  let browser = "Browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua) || /CriOS\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";

  let os = "";
  if (/iPhone/.test(ua)) os = "iPhone";
  else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    os = "iPad";
  } else if (/Android/.test(ua)) os = "Android";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "Mac";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Linux/.test(ua)) os = "Linux";

  return truncateUtf8(os ? `${browser} on ${os}` : browser);
}

export function isIosSafari(): boolean {
  const ua = navigator.userAgent || "";
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  );
}

export function getSavedLanguage(): string | null {
  return storageGet(STORAGE_KEYS.lang);
}

export function saveLanguage(language: LocaleCode): void {
  storageSet(STORAGE_KEYS.lang, language);
}

export function getStoredDeviceName(): string | null {
  return storageGet(STORAGE_KEYS.deviceName);
}

export function saveDeviceName(name: string): void {
  storageSet(STORAGE_KEYS.deviceName, name);
}

export function loadSavedReceiver(): ReceiverTarget | null {
  const raw = storageGet(STORAGE_KEYS.receiver);
  if (!raw) return null;
  try {
    const obj: unknown = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return null;
    const saved = obj as Record<string, unknown>;
    if (
      typeof saved.addr !== "string" ||
      (!saved.token && !saved.deviceToken)
    ) {
      return null;
    }
    let certHashes = normalizeCertHashes(saved.certHashes);
    let certHashB64Url =
      (typeof saved.certHashB64Url === "string" && saved.certHashB64Url) ||
      certHashes[0] ||
      null;
    if (!certHashes.length && certHashB64Url) {
      certHashes = normalizeCertHashes([certHashB64Url]);
      if (!certHashes.length) return null;
    } else if (
      certHashB64Url &&
      normalizeCertHashes([certHashB64Url]).length === 0
    ) {
      certHashB64Url = certHashes[0] || null;
    }
    if (certHashes.length > 0 && !certHashes.includes(certHashB64Url || "")) {
      certHashB64Url = certHashes[0] || null;
    }
    const firstHash = certHashes[0];
    return {
      addr: saved.addr,
      token: typeof saved.token === "string" ? saved.token : "",
      certHashB64Url,
      certHash: firstHash ? decodeBase64Url(firstHash) : null,
      certHashes,
      certHashesValidUntil:
        Number.isSafeInteger(saved.certHashesValidUntil) &&
        (saved.certHashesValidUntil as number) >= 0
          ? (saved.certHashesValidUntil as number)
          : null,
      name: typeof saved.name === "string" && saved.name ? saved.name : null,
      deviceToken:
        typeof saved.deviceToken === "string" && saved.deviceToken ? saved.deviceToken : null,
    };
  } catch {
    return null;
  }
}

export function saveReceiver(receiver: ReceiverTarget | null): void {
  if (!receiver) {
    storageRemove(STORAGE_KEYS.receiver);
    return;
  }
  storageSet(
    STORAGE_KEYS.receiver,
    JSON.stringify({
      addr: receiver.addr,
      token: receiver.token || "",
      certHashB64Url: receiver.certHashB64Url || null,
      certHashes: normalizeCertHashes(receiver.certHashes),
      certHashesValidUntil:
        typeof receiver.certHashesValidUntil === "number" &&
        Number.isSafeInteger(receiver.certHashesValidUntil) &&
        receiver.certHashesValidUntil >= 0
          ? receiver.certHashesValidUntil
          : null,
      name: receiver.name || null,
      deviceToken: receiver.deviceToken || null,
    }),
  );
}

export function loadAudioSettings(): AudioSettings {
  try {
    const saved: unknown = JSON.parse(storageGet(STORAGE_KEYS.settings) || "{}");
    if (!saved || typeof saved !== "object") return { frameMs: 20, ns: false, agc: false };
    const value = saved as Record<string, unknown>;
    return {
      frameMs: value.frameMs === 10 ? 10 : 20,
      ns: Boolean(value.ns),
      agc: Boolean(value.agc),
    };
  } catch {
    return { frameMs: 20, ns: false, agc: false };
  }
}

export function saveAudioSettings(settings: AudioSettings): void {
  storageSet(STORAGE_KEYS.settings, JSON.stringify(settings));
}
