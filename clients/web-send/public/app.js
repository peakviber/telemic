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
    subtitle: "Use this device's microphone as the Telemic mic on your remote computer.",
    langToggle: "中文",
    unsupportedTitle: "Browser not supported",
    unsupportedBody: (list) =>
      `This browser is missing: ${list}. Use Chrome, Edge, Firefox, or Safari 26.4+ over HTTPS.`,
    iosTitle: "iOS Safari background limit",
    iosBody:
      "iOS Safari stops microphone capture when the screen locks or Safari moves to the background. Keep this page open while speaking.",
    pairPrompt:
      "Open Telemic on your remote computer, then scan its QR code or paste its pairing link here.",
    pairInvalid: "Invalid pairing link. Expected a Telemic link containing #a=host:port&t=token.",
    noReceiver: "No receiver configured",
    unnamedReceiver: "Telemic Receiver",
    pairedTag: "Paired",
    switchReceiver: "Switch receiver",
    clearReceiver: "Forget",
    start: "Start",
    stop: "Stop",
    deviceName: "Device name",
    frameSize: "Frame size",
    noiseSuppression: "Noise suppression",
    autoGain: "Auto gain",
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
    lnaHint:
      "If Chrome shows a Local Network Access prompt, click Allow so this page can reach your receiver.",
    badgeIdle: "Idle",
    badgeConnecting: "Connecting",
    badgePending: "Pending approval",
    badgeActive: "Active",
    badgeStandby: "Standby",
    badgeReconnecting: "Reconnecting",
    badgeDenied: "Denied",
    badgeError: "Error",
    statusOpeningMic: "Opening microphone…",
    statusConnecting: (addr) => `Connecting to ${addr}…`,
    statusPending: (name) => `Waiting for approval on ${name}…`,
    statusActive: (name) => `Sending audio to ${name}`,
    statusStandby: (name) => `Connected to ${name} (standby — another sender is active)`,
    statusDenied: (name) => `Connection denied by ${name}.`,
    statusReconnecting: (sec) => `Connection lost. Reconnecting in ${sec}s…`,
    statusStopped: "Stopped.",
    statusUnreachable:
      "Can't reach the receiver. Make sure Telemic is running, the link is current, and Local Network Access is allowed in Chrome.",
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
    subtitle: "将当前设备的麦克风作为远程电脑上的 Telemic 麦克风使用。",
    langToggle: "EN",
    unsupportedTitle: "当前浏览器不支持",
    unsupportedBody: (list) =>
      `当前浏览器缺少：${list}。请在 HTTPS 下使用 Chrome、Edge、Firefox 或 Safari 26.4+。`,
    iosTitle: "iOS Safari 后台限制",
    iosBody:
      "锁屏或切换后台时，iOS Safari 会停止采集麦克风。说话期间请保持此页面在前台且屏幕常亮。",
    pairPrompt:
      "在远程电脑上打开 Telemic，扫描其二维码或将配对链接粘贴到下方。",
    pairInvalid: "配对链接无效，需要包含 #a=host:port&t=token 的 Telemic 链接。",
    noReceiver: "未配置接收端",
    unnamedReceiver: "Telemic 接收端",
    pairedTag: "已配对",
    switchReceiver: "切换接收端",
    clearReceiver: "清除",
    start: "开始",
    stop: "停止",
    deviceName: "设备名称",
    frameSize: "帧时长",
    noiseSuppression: "降噪",
    autoGain: "自动增益",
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
    lnaHint:
      "如果 Chrome 弹出「本地网络访问」提示，请点击允许以连接到你的接收端。",
    badgeIdle: "空闲",
    badgeConnecting: "连接中",
    badgePending: "等待批准",
    badgeActive: "发送中",
    badgeStandby: "待机",
    badgeReconnecting: "重连中",
    badgeDenied: "已拒绝",
    badgeError: "错误",
    statusOpeningMic: "正在打开麦克风…",
    statusConnecting: (addr) => `正在连接 ${addr}…`,
    statusPending: (name) => `正在等待 ${name} 批准连接…`,
    statusActive: (name) => `正在向 ${name} 发送音频`,
    statusStandby: (name) => `已连接到 ${name}（待机中——当前有其他发送端活跃）`,
    statusDenied: (name) => `${name} 拒绝了此次连接。`,
    statusReconnecting: (sec) => `连接断开，${sec} 秒后自动重连…`,
    statusStopped: "已停止。",
    statusUnreachable:
      "无法连接到接收端。请确认 Telemic 正在运行、链接未过期，并在 Chrome 中允许「本地网络访问」。",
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
  const isIos =
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isIos;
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
    let certHash = null;
    if (obj.certHashB64Url) {
      certHash = decodeBase64Url(obj.certHashB64Url);
      if (!certHash || certHash.length !== 32) return null;
    }
    return {
      addr: obj.addr,
      token: obj.token || "",
      certHashB64Url: obj.certHashB64Url || null,
      certHash,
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
let target = null; // { addr, token, certHashB64Url, certHash, name, deviceToken }
let showPairCard = false;
let currentState = "idle"; // idle | connecting | pending | active | standby | reconnecting | denied | error
let statusState = { key: null, args: [], level: "" };
let encoderInfo = null; // { frameMs, hasOpusCfg }
let activeSession = null;

function t(key, ...args) {
  const dict = I18N[lang] || I18N.en;
  const val = dict[key];
  return typeof val === "function" ? val(...args) : val;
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
  if (!target) return t("noReceiver");
  return target.name || t("unnamedReceiver");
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
  $("targetName").textContent = hasTarget ? receiverDisplayName() : t("noReceiver");
  if (hasTarget) {
    const suffix = target.deviceToken ? ` · ${t("pairedTag")}` : "";
    $("targetAddr").textContent = `${target.addr}${suffix}`;
  } else {
    $("targetAddr").textContent = "";
  }
  $("targetActions").classList.toggle("hidden", !hasTarget);
  $("pairCard").classList.toggle("hidden", hasTarget && !showPairCard);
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
  const prev = target;
  const samePairing =
    prev &&
    prev.addr === parsed.addr &&
    prev.certHashB64Url === parsed.certHashB64Url &&
    prev.token === parsed.token;
  target = {
    addr: parsed.addr,
    token: parsed.token,
    certHashB64Url: parsed.certHashB64Url,
    certHash: parsed.certHash,
    name: parsed.name || (samePairing ? prev.name : null),
    deviceToken: samePairing ? prev.deviceToken : null,
  };
  saveReceiver(target);
  showPairCard = false;
  $("pairError").classList.add("hidden");
  $("link").value = "";
  if (updateHash) {
    history.replaceState(null, "", buildPairingFragment(target));
  }
  renderReceiver();
}

function clearReceiver() {
  target = null;
  saveReceiver(null);
  showPairCard = true;
  if (location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  setStatus(null);
  setStateBadge("idle");
  $("lnaHint").classList.add("hidden");
  renderReceiver();
}

function createSenderSession() {
  const frameMs = Number($("frame").value) === 10 ? 10 : 20;
  const frameSamples = 48 * frameMs;
  const ns = $("ns").checked;
  const agc = $("agc").checked;
  const deviceName = truncateUtf8($("deviceName").value.trim() || defaultDeviceName());

  let wantRunning = true;
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let reconnectCountdownTimer = null;

  // Audio pipeline resources (kept alive across transient reconnects)
  let stream = null;
  let audioCtx = null;
  let workletNode = null;
  let encoder = null;
  let wakeLock = null;

  // Per-connection transport resources
  let activeTransport = null; // { wt, dgWriter, ctrlWriter, pinger, seq, history, maxDatagramSize, closed }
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
    if (target.certHash) {
      opts.serverCertificateHashes = [{ algorithm: "sha-256", value: target.certHash }];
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
      // Receiver is reachable via pairing_token, so the previous device_token was rejected.
      target.deviceToken = null;
      saveReceiver(target);
      renderReceiver();
    }
    return wt;
  }

  function handleControlMessage(msg) {
    if (msg.type === "status") {
      if (typeof msg.receiver_name === "string" && msg.receiver_name) {
        target.name = msg.receiver_name;
        saveReceiver(target);
        renderReceiver();
      }
      if (typeof msg.device_token === "string" && msg.device_token) {
        target.deviceToken = msg.device_token;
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

  function scheduleReconnect() {
    if (!wantRunning || stopped) return;
    clearReconnectTimers();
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

  async function connectTransport() {
    if (!wantRunning || stopped) return;
    setStateBadge("connecting");
    setStatus("statusConnecting", [target.addr]);

    let wt;
    try {
      wt = await openWebTransport();
    } catch (e) {
      if (!wantRunning || stopped) return;
      if (e?.name === "WebTransportError") {
        $("lnaHint").classList.remove("hidden");
        setStatus("statusUnreachable", [], "err");
      } else {
        setStatus("statusError", [e?.message || String(e)], "err");
      }
      scheduleReconnect();
      return;
    }

    if (!wt || !wantRunning || stopped) {
      try { wt?.close(); } catch {}
      return;
    }

    reconnectAttempt = 0;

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
      setStatus("statusError", [e?.message || String(e)], "err");
      scheduleReconnect();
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

    // Read NDJSON control messages from receiver.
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

    // Send v2 PING datagrams and measure RTT from PONG responses.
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

    // Wait for transport closure and auto-reconnect if still desired.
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
  showPairCard = !showPairCard;
  renderReceiver();
  if (showPairCard) $("link").focus();
};

$("clearBtn").onclick = () => {
  clearReceiver();
};

$("link").oninput = () => {
  const raw = $("link").value.trim();
  if (!raw) {
    $("pairError").classList.add("hidden");
    return;
  }
  const parsed = parsePairingUrl(raw);
  if (parsed) {
    applyParsedReceiver(parsed, { updateHash: true });
  } else {
    $("pairError").textContent = t("pairInvalid");
    $("pairError").classList.remove("hidden");
  }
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
