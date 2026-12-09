// Telemic 1.0 production browser sender (Protocol v2).
// Pipeline: mic -> AudioWorklet -> WebCodecs Opus -> WebTransport datagrams + NDJSON control stream.

import {
  STANDARD_REDUNDANCY_COUNT,
  buildPairingFragment,
  buildSessionUrl,
  createControlLineDecoder,
  decodeBase64Url,
  decodeDatagram,
  encodeAudioDatagram,
  encodeControlMessage,
  encodePing,
  normalizeCertHashes,
  pairingExpired,
  parsePairingUrl,
  truncateUtf8,
} from "./protocol.js";

const CLIENT_VERSION = "1.0.0";
const STORAGE_KEYS = {
  deviceId: "telemic.device_id",
  receiver: "telemic.receiver",
  deviceName: "telemic.device_name",
  lang: "telemic.lang",
  settings: "telemic.settings",
};

const $ = (id) => document.getElementById(id);

const I18N = {
  en: {
    subtitle: "Remote microphone for your computer",
    langToggle: "中文",
    unsupportedTitle: "Browser not supported",
    unsupportedBody: (list) =>
      `This browser is missing: ${list}. Use Chrome, Edge, Firefox, or Safari 26.4+ over HTTPS.`,
    iosTitle: "Keep this screen open on iOS",
    iosBody:
      "iOS Safari pauses microphone capture when the screen locks or Safari moves to the background.",
    pairTitle: "Connect to your computer",
    pairPrompt:
      "Open Telemic on your computer, then paste its pairing link or scan its QR code.",
    connectLink: "Connect",
    or: "or",
    scanQr: "Scan QR code",
    cancel: "Cancel",
    pairInvalid: "Please enter a valid Telemic pairing link.",
    scannerPoint: "Point your camera at the QR code in Telemic.",
    scannerNotTelemic: "Not a Telemic QR code — keep scanning…",
    scannerNoCamera: "No camera available on this device. Paste the pairing link instead.",
    scannerPermDenied: "Camera permission was denied. Allow camera access or paste the pairing link.",
    scannerError: (msg) => `Camera error: ${msg}`,
    unnamedReceiver: "Telemic Receiver",
    pairedTag: "Paired",
    readySub: "Ready to stream",
    switchReceiver: "Switch",
    clearReceiver: "Forget receiver",
    start: "Start microphone",
    stop: "Stop",
    advanced: "Advanced",
    sectionAudio: "Audio & Device",
    sectionDiagnostics: "Connection diagnostics",
    sectionNotes: "Notes",
    deviceName: "Device name",
    frameSize: "Frame size",
    noiseSuppression: "Noise suppression",
    autoGain: "Auto gain",
    statReceiverAddr: "Receiver address",
    statRtt: "Round trip (ping)",
    statQuicRtt: "Receiver QUIC RTT",
    statSent: "Sent packets",
    statReceived: "Received by receiver",
    statRecovered: "Recovered (redundancy)",
    statConcealed: "Concealed (lost)",
    statLate: "Late / resyncs",
    statJitter: "Jitter / buffer",
    statEncoder: "Encoder",
    tipLna:
      "Chrome asks for Local Network Access the first time it connects to a LAN or Tailscale IP — click Allow.",
    tipIos:
      "iOS Safari stops mic capture when the screen is locked or Safari is backgrounded.",
    tipDirect:
      "Audio streams directly to your computer over QUIC/TLS 1.3 and never passes through this site.",
    footerNote: "Audio streams directly to your computer.",
    lnaHint:
      "If Chrome shows a Local Network Access prompt, click Allow so this page can reach your computer.",
    rescanHint:
      "If the receiver Mac was reinstalled or offline for a long time, scan its pairing code again.",
    pairingExpired: "Pairing expired. Scan the pairing code on the receiver Mac again.",
    badgeIdle: "Ready",
    badgeConnecting: "Connecting",
    badgePending: "Pending approval",
    badgeActive: "Live",
    badgeStandby: "Standby",
    badgeReconnecting: "Reconnecting",
    badgeDenied: "Denied",
    badgeError: "Error",
    statusOpeningMic: "Opening microphone…",
    statusConnecting: (name) => `Connecting to ${name}…`,
    statusPending: (name) => `Waiting for approval on ${name}…`,
    statusActive: (name) => `Streaming microphone to ${name}`,
    statusStandby: (name) => `Connected to ${name} (standby — another mic is active)`,
    statusDenied: (name) => `Connection denied by ${name}.`,
    statusReconnecting: (sec) => `Connection lost. Reconnecting in ${sec}s…`,
    statusStopped: "Stopped.",
    statusUnreachable:
      "Can't reach your computer. Make sure Telemic is open, the link is current, and Local Network Access is allowed.",
    statusMicError: (msg) => `Microphone error: ${msg}`,
    statusEncoderError: (msg) => `Encoder error: ${msg}`,
    statusError: (msg) => `Error: ${msg}`,
    encSummary: (frameMs, hasOpusCfg) =>
      `Opus ${hasOpusCfg ? `${frameMs} ms` : "default"}, 32 kbit/s`,
    missingHttps: "HTTPS (secure context)",
    missingWebTransport: "WebTransport",
    missingWebCodecs: "WebCodecs AudioEncoder",
    missingMic: "microphone access",
  },
  zh: {
    subtitle: "将此设备用作远程电脑的麦克风",
    langToggle: "EN",
    unsupportedTitle: "当前浏览器不支持",
    unsupportedBody: (list) =>
      `当前浏览器缺少：${list}。请在 HTTPS 下使用 Chrome、Edge、Firefox 或 Safari 26.4+。`,
    iosTitle: "iOS 请保持屏幕常亮",
    iosBody: "锁屏或切换后台时，iOS Safari 会暂停采集麦克风。",
    pairTitle: "连接到你的电脑",
    pairPrompt: "在电脑上打开 Telemic，粘贴配对链接或扫描二维码。",
    connectLink: "连接",
    or: "或",
    scanQr: "扫描二维码",
    cancel: "取消",
    pairInvalid: "请输入有效的 Telemic 配对链接。",
    scannerPoint: "将摄像头对准 Telemic 中的二维码。",
    scannerNotTelemic: "不是 Telemic 配对二维码，请继续扫描…",
    scannerNoCamera: "此设备没有可用摄像头，请改为粘贴配对链接。",
    scannerPermDenied: "摄像头权限被拒绝，请允许访问或改为粘贴配对链接。",
    scannerError: (msg) => `摄像头错误：${msg}`,
    unnamedReceiver: "Telemic 接收端",
    pairedTag: "已配对",
    readySub: "准备就绪",
    switchReceiver: "切换",
    clearReceiver: "忘记此接收端",
    start: "开始使用麦克风",
    stop: "停止",
    advanced: "高级设置与诊断",
    sectionAudio: "音频与设备",
    sectionDiagnostics: "连接诊断",
    sectionNotes: "使用说明",
    deviceName: "设备名称",
    frameSize: "帧时长",
    noiseSuppression: "降噪",
    autoGain: "自动增益",
    statReceiverAddr: "接收端地址",
    statRtt: "往返延迟 (Ping)",
    statQuicRtt: "接收端 QUIC RTT",
    statSent: "已发送数据包",
    statReceived: "接收端收到",
    statRecovered: "冗余恢复",
    statConcealed: "丢包补偿",
    statLate: "迟到 / 重同步",
    statJitter: "抖动 / 缓冲",
    statEncoder: "编码器",
    tipLna:
      "Chrome 首次连接局域网或 Tailscale IP 时会请求「本地网络访问」权限，请点击允许。",
    tipIos: "锁屏或切换后台时，iOS Safari 会停止采集麦克风。",
    tipDirect: "音频通过 QUIC/TLS 1.3 直连你的电脑，不会经过此网站服务器。",
    footerNote: "音频直连你的电脑，不经过任何中转服务器。",
    lnaHint:
      "如果 Chrome 弹出「本地网络访问」提示，请点击允许以连接到你的电脑。",
    rescanHint:
      "如果接收端 Mac 重装过系统或长时间离线，请重新扫描它的配对码。",
    pairingExpired: "配对已过期，请重新扫描接收端 Mac 上的配对码。",
    badgeIdle: "就绪",
    badgeConnecting: "连接中",
    badgePending: "等待批准",
    badgeActive: "传输中",
    badgeStandby: "待机",
    badgeReconnecting: "重连中",
    badgeDenied: "已拒绝",
    badgeError: "错误",
    statusOpeningMic: "正在打开麦克风…",
    statusConnecting: (name) => `正在连接 ${name}…`,
    statusPending: (name) => `正在等待 ${name} 批准连接…`,
    statusActive: (name) => `正在向 ${name} 传输麦克风音频`,
    statusStandby: (name) => `已连接到 ${name}（待机中——当前有其他麦克风活跃）`,
    statusDenied: (name) => `${name} 拒绝了此次连接。`,
    statusReconnecting: (sec) => `连接断开，${sec} 秒后自动重连…`,
    statusStopped: "已停止。",
    statusUnreachable:
      "无法连接到电脑。请确认 Telemic 已打开、链接未过期，并在 Chrome 中允许「本地网络访问」。",
    statusMicError: (msg) => `麦克风错误：${msg}`,
    statusEncoderError: (msg) => `编码器错误：${msg}`,
    statusError: (msg) => `错误：${msg}`,
    encSummary: (frameMs, hasOpusCfg) =>
      `Opus ${hasOpusCfg ? `${frameMs} ms` : "默认帧"}, 32 kbit/s`,
    missingHttps: "HTTPS 安全上下文",
    missingWebTransport: "WebTransport",
    missingWebCodecs: "WebCodecs AudioEncoder",
    missingMic: "麦克风访问权限",
  },
};

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function storageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

function generateUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getOrCreateDeviceId() {
  let id = storageGet(STORAGE_KEYS.deviceId);
  if (!id) {
    id = generateUuid();
    storageSet(STORAGE_KEYS.deviceId, id);
  }
  return id;
}

function defaultDeviceName() {
  const ua = navigator.userAgent || "";
  let browser = "Browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua) || /CriOS\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";

  let os = "";
  if (/iPhone/.test(ua)) os = "iPhone";
  else if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    os = "iPad";
  } else if (/Android/.test(ua)) os = "Android";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "Mac";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Linux/.test(ua)) os = "Linux";

  return truncateUtf8(os ? `${browser} on ${os}` : browser);
}

function isIosSafari() {
  const ua = navigator.userAgent || "";
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function detectLanguage() {
  const saved = storageGet(STORAGE_KEYS.lang);
  if (saved === "en" || saved === "zh") return saved;
  const nav = (navigator.language || "en").toLowerCase();
  return nav.startsWith("zh") ? "zh" : "en";
}

function loadSavedReceiver() {
  const raw = storageGet(STORAGE_KEYS.receiver);
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj.addr !== "string" || (!obj.token && !obj.deviceToken)) {
      return null;
    }
    let certHashes = normalizeCertHashes(obj.certHashes);
    let certHashB64Url = obj.certHashB64Url || certHashes[0] || null;
    if (!certHashes.length && certHashB64Url) {
      certHashes = normalizeCertHashes([certHashB64Url]);
      if (!certHashes.length) return null;
    } else if (certHashB64Url && !normalizeCertHashes([certHashB64Url]).length) {
      certHashB64Url = certHashes[0] || null;
    }
    const certHash = certHashes.length ? decodeBase64Url(certHashes[0]) : null;
    return {
      addr: obj.addr,
      token: obj.token || "",
      certHashB64Url,
      certHash,
      certHashes,
      certHashesValidUntil:
        Number.isSafeInteger(obj.certHashesValidUntil) && obj.certHashesValidUntil >= 0
          ? obj.certHashesValidUntil
          : null,
      name: obj.name || null,
      deviceToken: obj.deviceToken || null,
    };
  } catch {
    return null;
  }
}

function saveReceiver(r) {
  if (!r) {
    storageRemove(STORAGE_KEYS.receiver);
    return;
  }
  storageSet(
    STORAGE_KEYS.receiver,
    JSON.stringify({
      addr: r.addr,
      token: r.token || "",
      certHashB64Url: r.certHashB64Url || null,
      certHashes: normalizeCertHashes(r.certHashes),
      certHashesValidUntil:
        Number.isSafeInteger(r.certHashesValidUntil) && r.certHashesValidUntil >= 0
          ? r.certHashesValidUntil
          : null,
      name: r.name || null,
      deviceToken: r.deviceToken || null,
    }),
  );
}

function loadSettings() {
  try {
    const obj = JSON.parse(storageGet(STORAGE_KEYS.settings) || "{}");
    return {
      frameMs: obj.frameMs === 10 ? 10 : 20,
      ns: Boolean(obj.ns),
      agc: Boolean(obj.agc),
    };
  } catch {
    return { frameMs: 20, ns: false, agc: false };
  }
}

function saveSettings(s) {
  storageSet(STORAGE_KEYS.settings, JSON.stringify(s));
}

// Application state
let lang = detectLanguage();
const deviceId = getOrCreateDeviceId();
let target = null; // { addr, token, certHashB64Url, certHashes, certHashesValidUntil, name, deviceToken }
let showPairCard = false;
let currentState = "idle";
let statusState = { key: null, args: [], level: "" };
let scannerStatusKey = "scannerPoint";
let scannerErrorState = null; // { key, args }
let pairErrorVisible = false;
let pairErrorKey = "pairInvalid";
let reconnectRescanHintVisible = false;
let encoderInfo = null; // { frameMs, hasOpusCfg }
let activeSession = null;

// QR scanner state
let qrScanState = null; // { stream, rafId, cancelled }
let jsqrLoadPromise = null;

function t(key, ...args) {
  const dict = I18N[lang] || I18N.en;
  const val = dict[key];
  return typeof val === "function" ? val(...args) : val;
}

function updateReconnectHintText() {
  const base = t("lnaHint");
  $("lnaHint").textContent = reconnectRescanHintVisible
    ? `${base} ${t("rescanHint")}`
    : base;
}

function missingFeatures() {
  const m = [];
  if (!window.isSecureContext) m.push(t("missingHttps"));
  if (!("WebTransport" in window)) m.push(t("missingWebTransport"));
  if (!("AudioEncoder" in window)) m.push(t("missingWebCodecs"));
  if (!navigator.mediaDevices?.getUserMedia) m.push(t("missingMic"));
  return m;
}

function receiverDisplayName() {
  if (!target) return t("unnamedReceiver");
  return target.name || target.addr;
}

function setStatus(key, args = [], level = "") {
  statusState = { key, args, level };
  const el = $("status");
  el.textContent = key ? t(key, ...args) : "";
  el.className = level;
}

function setStateBadge(state) {
  currentState = state;
  const badge = $("stateBadge");
  const map = {
    idle: "badgeIdle",
    connecting: "badgeConnecting",
    pending: "badgePending",
    active: "badgeActive",
    standby: "badgeStandby",
    reconnecting: "badgeReconnecting",
    denied: "badgeDenied",
    error: "badgeError",
  };
  badge.textContent = t(map[state] || "badgeIdle");
  badge.className = `badge ${state}`;
}

function renderReceiver() {
  const hasTarget = Boolean(target);
  const showingPair = !hasTarget || showPairCard;

  $("pairCard").classList.toggle("hidden", !showingPair);
  $("micCard").classList.toggle("hidden", showingPair);
  $("cancelPairBtn").classList.toggle("hidden", !hasTarget);
  $("clearBtn").classList.toggle("hidden", !hasTarget);

  if (hasTarget) {
    $("targetName").textContent = receiverDisplayName();
    $("targetSub").textContent = target.deviceToken ? t("pairedTag") : t("readySub");
    $("targetAddr").textContent = target.addr;
  } else {
    $("targetAddr").textContent = "–";
  }

  updateControlsDisabled();
}

function updateControlsDisabled() {
  const unsupported = missingFeatures().length > 0;
  const running = Boolean(activeSession);
  $("go").disabled = unsupported || (!target && !running);
  $("go").textContent = running ? t("stop") : t("start");
  $("go").classList.toggle("on", running);
  $("frame").disabled = running;
  $("ns").disabled = running;
  $("agc").disabled = running;
  $("deviceName").disabled = running;
  $("switchBtn").disabled = running;
  $("clearBtn").disabled = running;
}

function renderUnsupported() {
  const missing = missingFeatures();
  const banner = $("unsupportedBanner");
  if (missing.length > 0) {
    banner.classList.remove("hidden");
    $("unsupportedDetail").textContent = t("unsupportedBody", missing.join(", "));
  } else {
    banner.classList.add("hidden");
  }
}

function renderAllText() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  $("langToggle").textContent = t("langToggle");
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.getAttribute("data-i18n"));
  }
  renderUnsupported();
  $("iosBanner").classList.toggle("hidden", !isIosSafari());
  renderReceiver();
  setStateBadge(currentState);
  if (statusState.key) {
    $("status").textContent = t(statusState.key, ...statusState.args);
  }
  if (pairErrorVisible) {
    $("pairError").textContent = t(pairErrorKey);
  }
  updateReconnectHintText();
  $("scannerStatus").textContent = t(scannerStatusKey);
  if (scannerErrorState) {
    $("scannerError").textContent = t(scannerErrorState.key, ...scannerErrorState.args);
  }
  if (encoderInfo) {
    $("enc").textContent = t("encSummary", encoderInfo.frameMs, encoderInfo.hasOpusCfg);
  }
}

function resetStats() {
  for (const id of ["rtt", "qrtt", "sent", "rpk", "rrec", "rcon", "rlate", "rjit", "enc"]) {
    $(id).textContent = "–";
  }
  encoderInfo = null;
  $("level").style.width = "0";
}

function applyParsedReceiver(parsed, { updateHash = true } = {}) {
  stopQrScanner();
  const prev = target;
  const sameAddr = prev && prev.addr === parsed.addr;
  target = {
    addr: parsed.addr,
    token: parsed.token,
    certHashB64Url: parsed.certHashB64Url,
    certHash: parsed.certHash,
    certHashes: normalizeCertHashes(parsed.certHashes),
    certHashesValidUntil: null,
    name: parsed.name || (sameAddr ? prev.name : null),
    deviceToken: sameAddr ? prev.deviceToken : null,
  };
  saveReceiver(target);
  showPairCard = false;
  pairErrorVisible = false;
  pairErrorKey = "pairInvalid";
  reconnectRescanHintVisible = false;
  updateReconnectHintText();
  $("pairError").classList.add("hidden");
  $("link").value = "";
  if (updateHash) {
    history.replaceState(null, "", buildPairingFragment(target));
  }
  setStatus(null);
  setStateBadge("idle");
  $("lnaHint").classList.add("hidden");
  renderReceiver();
}

function clearReceiver() {
  stopQrScanner();
  target = null;
  saveReceiver(null);
  showPairCard = true;
  pairErrorVisible = false;
  pairErrorKey = "pairInvalid";
  if (location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  setStatus(null);
  setStateBadge("idle");
  $("lnaHint").classList.add("hidden");
  renderReceiver();
}

// --- QR Code Scanner (native BarcodeDetector with lazy-loaded jsQR fallback) ---

function loadJsQr() {
  if (typeof window.jsQR === "function") {
    return Promise.resolve(window.jsQR);
  }
  if (!jsqrLoadPromise) {
    jsqrLoadPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "./vendor/jsqr.js";
      s.onload = () => {
        if (typeof window.jsQR === "function") resolve(window.jsQR);
        else {
          jsqrLoadPromise = null;
          reject(new Error("QR decoder failed to initialize"));
        }
      };
      s.onerror = () => {
        jsqrLoadPromise = null;
        s.remove();
        reject(new Error("Failed to load QR decoder"));
      };
      document.head.appendChild(s);
    });
  }
  return jsqrLoadPromise;
}

async function createQrDetector() {
  if ("BarcodeDetector" in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes("qr_code")) {
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        return async (video) => {
          const codes = await detector.detect(video);
          return codes.map((c) => c.rawValue).filter(Boolean);
        };
      }
    } catch {
      // Fall back to jsQR below.
    }
  }

  const jsQR = await loadJsQr();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return async (video) => {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h || !ctx) return [];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const hit = jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
    return hit && hit.data ? [hit.data] : [];
  };
}

function setScannerError(key, args = []) {
  scannerErrorState = key ? { key, args } : null;
  const el = $("scannerError");
  if (key) {
    el.textContent = t(key, ...args);
    el.classList.remove("hidden");
  } else {
    el.textContent = "";
    el.classList.add("hidden");
  }
}

function stopQrScanner() {
  if (!qrScanState) return;
  const st = qrScanState;
  qrScanState = null;
  st.cancelled = true;
  if (st.rafId) cancelAnimationFrame(st.rafId);
  if (st.stream) {
    st.stream.getTracks().forEach((tr) => tr.stop());
  }
  const video = $("qrVideo");
  video.srcObject = null;
  $("scannerBox").classList.add("hidden");
  $("scanQrBtn").classList.remove("hidden");
}

async function startQrScanner() {
  if (qrScanState) return;
  setScannerError(null);

  if (!navigator.mediaDevices?.getUserMedia) {
    setScannerError("scannerNoCamera");
    return;
  }

  const st = { stream: null, rafId: 0, cancelled: false };
  qrScanState = st;
  scannerStatusKey = "scannerPoint";
  $("scannerStatus").textContent = t(scannerStatusKey);
  $("scanQrBtn").classList.add("hidden");
  $("scannerBox").classList.remove("hidden");

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });

    if (st.cancelled) {
      stream.getTracks().forEach((tr) => tr.stop());
      return;
    }

    st.stream = stream;
    const detect = await createQrDetector();
    if (st.cancelled) {
      stopQrScanner();
      return;
    }

    const video = $("qrVideo");
    video.srcObject = stream;
    await video.play();

    if (st.cancelled) {
      stopQrScanner();
      return;
    }

    let lastScan = 0;
    const tick = async (now) => {
      if (st.cancelled) return;
      if (now - lastScan >= 120 && video.readyState >= video.HAVE_CURRENT_DATA) {
        lastScan = now;
        try {
          const values = await detect(video);
          if (st.cancelled) return;
          if (values.length > 0) {
            for (const raw of values) {
              const parsed = parsePairingUrl(raw);
              if (parsed) {
                applyParsedReceiver(parsed, { updateHash: true });
                return;
              }
            }
            scannerStatusKey = "scannerNotTelemic";
            $("scannerStatus").textContent = t(scannerStatusKey);
          }
        } catch {
          // Ignore single-frame decode errors.
        }
      }
      if (!st.cancelled) {
        st.rafId = requestAnimationFrame(tick);
      }
    };
    st.rafId = requestAnimationFrame(tick);
  } catch (e) {
    stopQrScanner();
    if (e?.name === "NotAllowedError" || e?.name === "PermissionDeniedError") {
      setScannerError("scannerPermDenied");
    } else if (e?.name === "NotFoundError" || e?.name === "DevicesNotFoundError") {
      setScannerError("scannerNoCamera");
    } else {
      setScannerError("scannerError", [e?.message || e?.name || String(e)]);
    }
  }
}

// --- WebTransport Audio Sender Session ---

function createSenderSession() {
  const frameMs = Number($("frame").value) === 10 ? 10 : 20;
  const frameSamples = 48 * frameMs;
  const ns = $("ns").checked;
  const agc = $("agc").checked;
  const deviceName = truncateUtf8($("deviceName").value.trim() || defaultDeviceName());

  let wantRunning = true;
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectFailures = 0;
  let reconnectTimer = null;
  let reconnectCountdownTimer = null;

  // Audio pipeline resources (kept alive across transient reconnects)
  let stream = null;
  let audioCtx = null;
  let workletNode = null;
  let encoder = null;
  let wakeLock = null;

  // Per-connection transport resources
  let activeTransport = null;
  let totalSent = 0;

  function clearReconnectTimers() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (reconnectCountdownTimer) {
      clearInterval(reconnectCountdownTimer);
      reconnectCountdownTimer = null;
    }
  }

  async function closeTransport(conn, { sendBye = false, reason = "user_stop" } = {}) {
    if (!conn || conn.closed) return;
    conn.closed = true;
    if (conn.pinger) clearInterval(conn.pinger);
    if (activeTransport === conn) activeTransport = null;

    if (sendBye && conn.ctrlWriter) {
      try {
        await Promise.race([
          conn.ctrlWriter.write(encodeControlMessage({ type: "bye", reason })),
          new Promise((r) => setTimeout(r, 300)),
        ]);
        await Promise.race([
          conn.ctrlWriter.close(),
          new Promise((r) => setTimeout(r, 200)),
        ]);
      } catch {
        // Best-effort graceful bye.
      }
    }
    try { conn.dgWriter?.releaseLock(); } catch {}
    try { conn.ctrlWriter?.releaseLock(); } catch {}
    try { conn.wt.close(); } catch {}
  }

  async function releaseAudioResources() {
    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode = null;
    }
    if (stream) {
      stream.getTracks().forEach((tr) => tr.stop());
      stream = null;
    }
    if (encoder) {
      try { encoder.close(); } catch {}
      encoder = null;
    }
    if (audioCtx) {
      try { await audioCtx.close(); } catch {}
      audioCtx = null;
    }
    if (wakeLock) {
      try { await wakeLock.release(); } catch {}
      wakeLock = null;
    }
    $("level").style.width = "0";
  }

  async function stopAll({ sendBye = true, keepStatus = false } = {}) {
    if (stopped) return;
    stopped = true;
    wantRunning = false;
    clearReconnectTimers();
    reconnectFailures = 0;
    reconnectRescanHintVisible = false;
    updateReconnectHintText();

    const conn = activeTransport;
    await closeTransport(conn, { sendBye });
    await releaseAudioResources();

    if (activeSession === session) {
      activeSession = null;
    }
    if (!keepStatus) {
      setStateBadge("idle");
      setStatus("statusStopped");
    }
    updateControlsDisabled();
  }

  async function setupAudio() {
    setStateBadge("connecting");
    setStatus("statusOpeningMic");

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: ns,
          autoGainControl: agc,
        },
      });
    } catch (e) {
      if (stopped || !wantRunning) return;
      setStateBadge("error");
      setStatus("statusMicError", [e.message || e.name], "err");
      throw e;
    }
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }

    audioCtx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    if (audioCtx.state === "suspended") {
      await audioCtx.resume();
    }
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }
    await audioCtx.audioWorklet.addModule("worklet.js");
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }
    const src = audioCtx.createMediaStreamSource(stream);
    workletNode = new AudioWorkletNode(audioCtx, "capture", {
      processorOptions: { frame: frameSamples },
    });
    const mute = audioCtx.createGain();
    mute.gain.value = 0;
    src.connect(workletNode).connect(mute).connect(audioCtx.destination);

    encoder = new AudioEncoder({
      output(chunk) {
        const conn = activeTransport;
        if (!conn || conn.closed) return;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        conn.history.unshift(data);
        if (conn.history.length > STANDARD_REDUNDANCY_COUNT) {
          conn.history.length = STANDARD_REDUNDANCY_COUNT;
        }
        const pkt = encodeAudioDatagram({
          frameMs,
          seq: conn.seq,
          timestampMs: Math.floor(performance.now()) >>> 0,
          frames: conn.history,
          maxDatagramSize: conn.maxDatagramSize,
        });
        conn.seq = (conn.seq + 1) >>> 0;
        totalSent++;
        conn.dgWriter.write(pkt).catch(() => {});
      },
      error(e) {
        setStateBadge("error");
        setStatus("statusEncoderError", [e.message || String(e)], "err");
      },
    });

    let cfg = {
      codec: "opus",
      sampleRate: 48000,
      numberOfChannels: 1,
      bitrate: 32000,
      opus: {
        frameDuration: frameMs * 1000,
        complexity: 9,
        usedtx: false,
        useinbandfec: false,
      },
    };
    const supported = await AudioEncoder.isConfigSupported(cfg);
    if (stopped || !wantRunning) {
      await releaseAudioResources();
      return;
    }
    if (!supported.supported) {
      cfg = {
        codec: "opus",
        sampleRate: 48000,
        numberOfChannels: 1,
        bitrate: 32000,
      };
    }
    encoder.configure(cfg);
    encoderInfo = { frameMs, hasOpusCfg: Boolean(cfg.opus) };
    $("enc").textContent = t("encSummary", frameMs, Boolean(cfg.opus));

    let tsUs = 0;
    workletNode.port.onmessage = ({ data: pcm }) => {
      let peak = 0;
      for (let i = 0; i < pcm.length; i++) {
        const a = Math.abs(pcm[i]);
        if (a > peak) peak = a;
      }
      $("level").style.width = `${Math.min(100, peak * 140)}%`;
      if (!encoder || encoder.state !== "configured") return;
      const ad = new AudioData({
        format: "f32",
        sampleRate: 48000,
        numberOfFrames: pcm.length,
        numberOfChannels: 1,
        timestamp: tsUs,
        data: pcm,
      });
      tsUs += Math.round((pcm.length / 48000) * 1e6);
      encoder.encode(ad);
      ad.close();
    };

    try {
      wakeLock = await navigator.wakeLock?.request("screen");
    } catch {
      // Wake lock is best-effort.
    }
    if (stopped || !wantRunning) {
      await releaseAudioResources();
    }
  }

  async function openWebTransport() {
    const opts = { congestionControl: "low-latency" };
    const certHashes = normalizeCertHashes(target.certHashes);
    if (certHashes.length) {
      opts.serverCertificateHashes = certHashes.map((hash) => ({
        algorithm: "sha-256",
        value: decodeBase64Url(hash),
      }));
    }

    const triedDeviceToken = target.deviceToken || null;
    if (triedDeviceToken) {
      const url = buildSessionUrl(target.addr, { deviceToken: triedDeviceToken });
      const wt = new WebTransport(url, opts);
      try {
        await wt.ready;
        if (stopped || !wantRunning) {
          try { wt.close(); } catch {}
          return null;
        }
        return wt;
      } catch (e) {
        try { wt.close(); } catch {}
        if (stopped || !wantRunning) return null;
        if (!target.token) throw e;
      }
    }

    const url = buildSessionUrl(target.addr, { pairingToken: target.token });
    const wt = new WebTransport(url, opts);
    await wt.ready;
    if (stopped || !wantRunning) {
      try { wt.close(); } catch {}
      return null;
    }
    if (triedDeviceToken && target.deviceToken === triedDeviceToken) {
      target.deviceToken = null;
      saveReceiver(target);
      renderReceiver();
    }
    return wt;
  }

  function handleControlMessage(msg) {
    if (msg.type === "status") {
      let targetChanged = false;
      const certHashes = normalizeCertHashes(msg.cert_hashes);
      if (
        certHashes.length &&
        JSON.stringify(certHashes) !== JSON.stringify(target.certHashes || [])
      ) {
        target.certHashes = certHashes;
        target.certHashB64Url = certHashes[0];
        target.certHash = decodeBase64Url(certHashes[0]);
        targetChanged = true;
      }
      if (
        Number.isSafeInteger(msg.cert_hashes_valid_until) &&
        msg.cert_hashes_valid_until >= 0 &&
        target.certHashesValidUntil !== msg.cert_hashes_valid_until
      ) {
        target.certHashesValidUntil = msg.cert_hashes_valid_until;
        targetChanged = true;
      }
      if (typeof msg.receiver_name === "string" && msg.receiver_name) {
        if (target.name !== msg.receiver_name) {
          target.name = msg.receiver_name;
          targetChanged = true;
        }
      }
      if (typeof msg.device_token === "string" && msg.device_token) {
        if (target.deviceToken !== msg.device_token) {
          target.deviceToken = msg.device_token;
          targetChanged = true;
        }
      }
      if (targetChanged) {
        saveReceiver(target);
        renderReceiver();
      }

      const name = receiverDisplayName();
      switch (msg.state) {
        case "pending":
          setStateBadge("pending");
          setStatus("statusPending", [name], "warn");
          break;
        case "active":
          setStateBadge("active");
          setStatus("statusActive", [name], "ok");
          $("lnaHint").classList.add("hidden");
          break;
        case "standby":
          setStateBadge("standby");
          setStatus("statusStandby", [name], "warn");
          $("lnaHint").classList.add("hidden");
          break;
        case "denied":
          setStateBadge("denied");
          setStatus("statusDenied", [name], "err");
          stopAll({ sendBye: false, keepStatus: true });
          break;
        default:
          break;
      }
      return;
    }

    if (msg.type === "stats") {
      if (typeof msg.packets === "number") $("rpk").textContent = String(msg.packets);
      if (typeof msg.recovered === "number") $("rrec").textContent = String(msg.recovered);
      if (typeof msg.concealed === "number") $("rcon").textContent = String(msg.concealed);
      if (typeof msg.late === "number") {
        const resyncs = typeof msg.resyncs === "number" ? msg.resyncs : 0;
        $("rlate").textContent = `${msg.late} / ${resyncs}`;
      }
      if (typeof msg.jitter_ms === "number" && typeof msg.buffer_ms === "number") {
        $("rjit").textContent = `${msg.jitter_ms.toFixed(1)} / ${msg.buffer_ms.toFixed(1)} ms`;
      }
      if (typeof msg.quic_rtt_ms === "number") {
        $("qrtt").textContent = `${msg.quic_rtt_ms.toFixed(1)} ms`;
      }
    }
  }

  function scheduleReconnect({ failedAttempt = false } = {}) {
    if (!wantRunning || stopped) return;
    clearReconnectTimers();
    if (failedAttempt) {
      reconnectFailures++;
      if (reconnectFailures >= 3) {
        reconnectRescanHintVisible = true;
        updateReconnectHintText();
      }
    }
    const delayMs = Math.min(15000, 1000 * 2 ** reconnectAttempt);
    reconnectAttempt++;
    let remainingSec = Math.ceil(delayMs / 1000);

    setStateBadge("reconnecting");
    setStatus("statusReconnecting", [remainingSec], "warn");
    $("lnaHint").classList.remove("hidden");

    reconnectCountdownTimer = setInterval(() => {
      remainingSec = Math.max(1, remainingSec - 1);
      if (wantRunning && !stopped) {
        setStatus("statusReconnecting", [remainingSec], "warn");
      }
    }, 1000);

    reconnectTimer = setTimeout(() => {
      clearReconnectTimers();
      if (wantRunning && !stopped) {
        connectTransport();
      }
    }, delayMs);
  }

  async function expirePairing() {
    await stopAll({ sendBye: false, keepStatus: true });
    saveReceiver(target);
    showPairCard = true;
    pairErrorVisible = true;
    pairErrorKey = "pairingExpired";
    $("pairError").textContent = t(pairErrorKey);
    $("pairError").classList.remove("hidden");
    setStatus(null);
    setStateBadge("idle");
    renderReceiver();
  }

  async function connectTransport() {
    if (!wantRunning || stopped) return;
    setStateBadge("connecting");
    setStatus("statusConnecting", [receiverDisplayName()]);

    let wt;
    try {
      wt = await openWebTransport();
    } catch (e) {
      if (!wantRunning || stopped) return;
      if (pairingExpired(target.certHashesValidUntil, Date.now() / 1000)) {
        await expirePairing();
        return;
      }
      if (e?.name === "WebTransportError") {
        $("lnaHint").classList.remove("hidden");
        setStatus("statusUnreachable", [], "err");
      } else {
        setStatus("statusError", [e?.message || String(e)], "err");
      }
      scheduleReconnect({ failedAttempt: true });
      return;
    }

    if (!wt || !wantRunning || stopped) {
      try { wt?.close(); } catch {}
      return;
    }

    reconnectAttempt = 0;
    reconnectFailures = 0;
    reconnectRescanHintVisible = false;
    updateReconnectHintText();

    // Safari 26.4+ implements datagrams.createWritable(); Chrome/Firefox use datagrams.writable.
    const dg = wt.datagrams;
    const dgWriter = (dg.createWritable ? dg.createWritable() : dg.writable).getWriter();

    let ctrlWriter = null;
    let ctrlReadable = null;
    try {
      const ctrl = await wt.createBidirectionalStream();
      ctrlWriter = ctrl.writable.getWriter();
      ctrlReadable = ctrl.readable;
      await ctrlWriter.write(
        encodeControlMessage({
          type: "hello",
          device_id: deviceId,
          name: deviceName,
          client: "web",
          version: CLIENT_VERSION,
        }),
      );
    } catch (e) {
      try { dgWriter.releaseLock(); } catch {}
      try { wt.close(); } catch {}
      if (!wantRunning || stopped) return;
      if (pairingExpired(target.certHashesValidUntil, Date.now() / 1000)) {
        await expirePairing();
        return;
      }
      setStatus("statusError", [e?.message || String(e)], "err");
      scheduleReconnect({ failedAttempt: true });
      return;
    }

    const conn = {
      wt,
      dgWriter,
      ctrlWriter,
      pinger: null,
      seq: 0,
      history: [],
      maxDatagramSize: typeof dg.maxDatagramSize === "number" ? dg.maxDatagramSize : undefined,
      closed: false,
    };
    activeTransport = conn;

    (async () => {
      const reader = ctrlReadable.getReader();
      const decoder = createControlLineDecoder(handleControlMessage);
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          decoder.push(value);
        }
      } catch {
        // Stream closed on disconnect.
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    })();

    let pingId = 0;
    conn.pinger = setInterval(() => {
      if (conn.closed) return;
      pingId = (pingId + 1) >>> 0;
      const sentUs = BigInt(Math.round(performance.now() * 1000));
      conn.dgWriter.write(encodePing(pingId, sentUs)).catch(() => {});
      $("sent").textContent = String(totalSent);
    }, 1000);

    (async () => {
      const reader = wt.datagrams.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const decoded = decodeDatagram(value);
          if (decoded && decoded.kind === "pong") {
            const nowUs = BigInt(Math.round(performance.now() * 1000));
            const rttMs = Number(nowUs - decoded.sentUs) / 1000;
            if (rttMs >= 0 && rttMs < 60000) {
              $("rtt").textContent = `${rttMs.toFixed(1)} ms`;
            }
          }
        }
      } catch {
        // Datagram reader closed on disconnect.
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    })();

    wt.closed.then(
      () => {
        closeTransport(conn, { sendBye: false });
        if (wantRunning && !stopped) scheduleReconnect();
      },
      () => {
        closeTransport(conn, { sendBye: false });
        if (wantRunning && !stopped) scheduleReconnect();
      },
    );
  }

  const session = {
    async start() {
      resetStats();
      try {
        await setupAudio();
      } catch (e) {
        if (currentState !== "error") {
          setStateBadge("error");
          setStatus("statusError", [e?.message || String(e)], "err");
        }
        await stopAll({ sendBye: false, keepStatus: true });
        throw e;
      }
      if (!wantRunning || stopped) return;
      connectTransport();
    },
    stop: () => stopAll({ sendBye: true, keepStatus: false }),
  };

  return session;
}

// Event wiring
$("langToggle").onclick = () => {
  lang = lang === "en" ? "zh" : "en";
  storageSet(STORAGE_KEYS.lang, lang);
  renderAllText();
};

$("go").onclick = async () => {
  if (activeSession) {
    await activeSession.stop();
    return;
  }
  if (!target) return;
  stopQrScanner();
  const session = createSenderSession();
  activeSession = session;
  updateControlsDisabled();
  try {
    await session.start();
  } catch {
    // Error status already displayed and resources cleaned up by session.start().
  }
};

$("switchBtn").onclick = () => {
  showPairCard = true;
  setScannerError(null);
  pairErrorVisible = false;
  pairErrorKey = "pairInvalid";
  $("pairError").classList.add("hidden");
  renderReceiver();
};

$("cancelPairBtn").onclick = () => {
  stopQrScanner();
  showPairCard = false;
  pairErrorVisible = false;
  pairErrorKey = "pairInvalid";
  $("pairError").classList.add("hidden");
  setScannerError(null);
  renderReceiver();
};

$("clearBtn").onclick = () => {
  clearReceiver();
};

$("pairForm").onsubmit = (e) => {
  e.preventDefault();
  const raw = $("link").value.trim();
  const parsed = parsePairingUrl(raw);
  if (parsed) {
    applyParsedReceiver(parsed, { updateHash: true });
  } else {
    pairErrorVisible = true;
    pairErrorKey = "pairInvalid";
    $("pairError").textContent = t(pairErrorKey);
    $("pairError").classList.remove("hidden");
  }
};

$("link").oninput = () => {
  if (pairErrorVisible) {
    pairErrorVisible = false;
    pairErrorKey = "pairInvalid";
    $("pairError").classList.add("hidden");
  }
};

$("scanQrBtn").onclick = () => {
  startQrScanner();
};

$("stopScanBtn").onclick = () => {
  stopQrScanner();
};

function persistSettingsFromInputs() {
  saveSettings({
    frameMs: Number($("frame").value) === 10 ? 10 : 20,
    ns: $("ns").checked,
    agc: $("agc").checked,
  });
}

$("frame").onchange = persistSettingsFromInputs;
$("ns").onchange = persistSettingsFromInputs;
$("agc").onchange = persistSettingsFromInputs;
$("deviceName").onchange = () => {
  const clean = truncateUtf8($("deviceName").value.trim() || defaultDeviceName());
  $("deviceName").value = clean;
  storageSet(STORAGE_KEYS.deviceName, clean);
};

window.addEventListener("hashchange", () => {
  if (activeSession) return;
  const parsed = parsePairingUrl(location.hash);
  if (parsed) {
    applyParsedReceiver(parsed, { updateHash: false });
  }
});

window.addEventListener("pagehide", () => {
  stopQrScanner();
  if (activeSession) {
    activeSession.stop();
  }
});

// Initialize UI from saved state and URL hash
const savedSettings = loadSettings();
$("frame").value = String(savedSettings.frameMs);
$("ns").checked = savedSettings.ns;
$("agc").checked = savedSettings.agc;
$("deviceName").value = storageGet(STORAGE_KEYS.deviceName) || defaultDeviceName();

const savedReceiver = loadSavedReceiver();
const hashReceiver = parsePairingUrl(location.hash);
if (hashReceiver) {
  target = savedReceiver;
  applyParsedReceiver(hashReceiver, { updateHash: false });
} else if (savedReceiver) {
  target = savedReceiver;
}

renderAllText();
