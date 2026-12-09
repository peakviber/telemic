const en = {
  subtitle: "Remote microphone for your computer",
  languageMenu: "Choose language",
  settings: "Settings",
  unsupportedTitle: "Browser not supported",
  unsupportedBody: (features: string) =>
    `This browser is missing: ${features}. Use Chrome, Edge, Firefox, or Safari 26.4+ over HTTPS.`,
  iosTitle: "Keep this screen open on iOS",
  iosBody:
    "iOS Safari pauses microphone capture when the screen locks or Safari moves to the background.",
  pairTitle: "Connect to your computer",
  pairPrompt:
    "Open Telemic on your computer, then paste its pairing link or scan its QR code.",
  pairLinkLabel: "Pairing link",
  pairLinkPlaceholder: "https://send.telemic.app/#a=…&t=…",
  connectLink: "Connect",
  or: "or",
  scanQr: "Scan QR code",
  cancel: "Cancel",
  close: "Close",
  pairInvalid: "Please enter a valid Telemic pairing link.",
  scannerPoint: "Point your camera at the QR code in Telemic.",
  scannerNotTelemic: "Not a Telemic QR code — keep scanning…",
  scannerNoCamera: "No camera available on this device. Paste the pairing link instead.",
  scannerPermDenied: "Camera permission was denied. Allow camera access or paste the pairing link.",
  scannerError: (message: string) => `Camera error: ${message}`,
  unnamedReceiver: "Telemic Receiver",
  ready: "Ready",
  connecting: "Connecting",
  waitingApproval: "Waiting for approval",
  live: "Live",
  reconnecting: "Reconnecting",
  denied: "Denied",
  expired: "Expired",
  standby: "Standby",
  receiverActions: "Receiver options",
  microphoneLevel: "Microphone level",
  switchReceiver: "Switch receiver",
  forgetReceiver: "Forget receiver",
  start: "Start microphone",
  stop: "Stop",
  statusOpeningMic: "Opening microphone…",
  statusConnecting: (name: string) => `Connecting to ${name}…`,
  statusPending: (name: string) => `Waiting for approval on ${name}…`,
  statusActive: (name: string) => `Streaming microphone to ${name}`,
  statusStandby: (name: string) => `Connected to ${name} (standby — another mic is active)`,
  statusDenied: (name: string) => `Connection denied by ${name}.`,
  statusReconnecting: (seconds: number) => `Connection lost. Reconnecting in ${seconds}s…`,
  statusStopped: "Stopped.",
  statusUnreachable:
    "Can't reach your computer. Make sure Telemic is open, the link is current, and Local Network Access is allowed.",
  statusMicError: (message: string) => `Microphone error: ${message}`,
  statusEncoderError: (message: string) => `Encoder error: ${message}`,
  statusError: (message: string) => `Error: ${message}`,
  localNetworkHint:
    "If Chrome shows a Local Network Access prompt, click Allow so this page can reach your computer.",
  rescanHint:
    "If the receiver Mac was reinstalled or offline for a long time, scan its pairing code again.",
  pairingExpired: "Pairing expired. Scan the pairing code on the receiver Mac again.",
  latencyLoss: (latency: number | null, loss: number | null) => {
    const parts: string[] = [];
    if (latency !== null) parts.push(`Latency ${latency.toFixed(0)} ms`);
    if (loss !== null) parts.push(`Loss ${loss.toFixed(1)}%`);
    return parts.join(" · ");
  },
  thisDevice: "This device",
  deviceName: "Device name",
  editDeviceName: "Edit device name",
  save: "Save",
  appliesNextConnection: "Applies on next connection",
  sectionAudio: "Audio",
  noiseSuppression: "Noise suppression",
  autoGain: "Auto gain",
  lowLatency: "Low latency mode",
  sectionAbout: "About",
  receiverAddress: "Receiver address",
  clientVersion: "Client version",
  sectionTips: "Usage tips",
  tipLna:
    "Chrome asks for Local Network Access the first time it connects to a LAN or Tailscale IP — click Allow.",
  tipIos:
    "iOS Safari stops mic capture when the screen is locked or Safari is backgrounded.",
  tipDirect:
    "Audio streams directly to your computer over QUIC/TLS 1.3 and never passes through this site.",
  footerNote: "Audio streams directly to your computer.",
  missingHttps: "HTTPS (secure context)",
  missingWebTransport: "WebTransport",
  missingWebCodecs: "WebCodecs AudioEncoder",
  missingMic: "microphone access",
};

export type Messages = typeof en;

const zh = {
  subtitle: "将此设备用作远程电脑的麦克风",
  languageMenu: "选择语言",
  settings: "设置",
  unsupportedTitle: "当前浏览器不支持",
  unsupportedBody: (features: string) =>
    `当前浏览器缺少：${features}。请在 HTTPS 下使用 Chrome、Edge、Firefox 或 Safari 26.4+。`,
  iosTitle: "iOS 请保持屏幕常亮",
  iosBody: "锁屏或切换后台时，iOS Safari 会暂停采集麦克风。",
  pairTitle: "连接到你的电脑",
  pairPrompt: "在电脑上打开 Telemic，粘贴配对链接或扫描二维码。",
  pairLinkLabel: "配对链接",
  pairLinkPlaceholder: "https://send.telemic.app/#a=…&t=…",
  connectLink: "连接",
  or: "或",
  scanQr: "扫描二维码",
  cancel: "取消",
  close: "关闭",
  pairInvalid: "请输入有效的 Telemic 配对链接。",
  scannerPoint: "将摄像头对准 Telemic 中的二维码。",
  scannerNotTelemic: "不是 Telemic 配对二维码，请继续扫描…",
  scannerNoCamera: "此设备没有可用摄像头，请改为粘贴配对链接。",
  scannerPermDenied: "摄像头权限被拒绝，请允许访问或改为粘贴配对链接。",
  scannerError: (message: string) => `摄像头错误：${message}`,
  unnamedReceiver: "Telemic 接收端",
  ready: "就绪",
  connecting: "连接中",
  waitingApproval: "等待批准",
  live: "传输中",
  reconnecting: "重连中",
  denied: "已拒绝",
  expired: "已过期",
  standby: "待机",
  receiverActions: "接收端选项",
  microphoneLevel: "麦克风音量",
  switchReceiver: "切换接收端",
  forgetReceiver: "忘记此接收端",
  start: "开始使用麦克风",
  stop: "停止",
  statusOpeningMic: "正在打开麦克风…",
  statusConnecting: (name: string) => `正在连接 ${name}…`,
  statusPending: (name: string) => `正在等待 ${name} 批准连接…`,
  statusActive: (name: string) => `正在向 ${name} 传输麦克风音频`,
  statusStandby: (name: string) => `已连接到 ${name}（待机中——当前有其他麦克风活跃）`,
  statusDenied: (name: string) => `${name} 拒绝了此次连接。`,
  statusReconnecting: (seconds: number) => `连接断开，${seconds} 秒后自动重连…`,
  statusStopped: "已停止。",
  statusUnreachable:
    "无法连接到电脑。请确认 Telemic 已打开、链接未过期，并在 Chrome 中允许「本地网络访问」。",
  statusMicError: (message: string) => `麦克风错误：${message}`,
  statusEncoderError: (message: string) => `编码器错误：${message}`,
  statusError: (message: string) => `错误：${message}`,
  localNetworkHint:
    "如果 Chrome 弹出「本地网络访问」提示，请点击允许以连接到你的电脑。",
  rescanHint: "如果接收端 Mac 重装过系统或长时间离线，请重新扫描它的配对码。",
  pairingExpired: "配对已过期，请重新扫描接收端 Mac 上的配对码。",
  latencyLoss: (latency: number | null, loss: number | null) => {
    const parts: string[] = [];
    if (latency !== null) parts.push(`延迟 ${latency.toFixed(0)} ms`);
    if (loss !== null) parts.push(`丢失率 ${loss.toFixed(1)}%`);
    return parts.join(" · ");
  },
  thisDevice: "此设备",
  deviceName: "设备名称",
  editDeviceName: "编辑设备名称",
  save: "保存",
  appliesNextConnection: "将在下次连接时生效",
  sectionAudio: "音频",
  noiseSuppression: "降噪",
  autoGain: "自动增益",
  lowLatency: "低延迟模式",
  sectionAbout: "关于",
  receiverAddress: "接收端地址",
  clientVersion: "客户端版本",
  sectionTips: "使用说明",
  tipLna:
    "Chrome 首次连接局域网或 Tailscale IP 时会请求「本地网络访问」权限，请点击允许。",
  tipIos: "锁屏或切换后台时，iOS Safari 会停止采集麦克风。",
  tipDirect: "音频通过 QUIC/TLS 1.3 直连你的电脑，不会经过此网站服务器。",
  footerNote: "音频直连你的电脑，不经过任何中转服务器。",
  missingHttps: "HTTPS 安全上下文",
  missingWebTransport: "WebTransport",
  missingWebCodecs: "WebCodecs AudioEncoder",
  missingMic: "麦克风访问权限",
} satisfies Messages;

export const LOCALES = {
  en: { code: "en", nativeName: "English", messages: en },
  zh: { code: "zh", nativeName: "简体中文", messages: zh },
} as const;

export type LocaleCode = keyof typeof LOCALES;

export function detectLocale(saved: string | null, languages: readonly string[]): LocaleCode {
  if (saved === "en" || saved === "zh") return saved;
  for (const language of languages) {
    const code = language.toLowerCase();
    if (code.startsWith("zh")) return "zh";
    if (code.startsWith("en")) return "en";
  }
  return "en";
}
