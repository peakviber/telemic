import { pages } from "../site";
import type { SiteLocale } from "./types";

const osZh = "macOS 26 及以上";
const platformsZh = `${osZh}（Apple Silicon 或 Intel）`;
const browserSupportZh = "Chrome、Edge、Firefox 以及 Safari 26.4+（含 iPhone）";

export const zh: SiteLocale = {
  code: "zh",
  htmlLang: "zh-Hans",
  ogLocale: "zh_CN",
  label: "简体中文",
  homePath: "/zh/",
  altPath: "/",
  title: "Telemic：把任何浏览器或 Mac 变成远程 Mac 的麦克风",
  description:
    "免费开源的 macOS 麦克风转发工具。从另一台 Mac 或任意现代浏览器（含 iPhone）经由局域网、Tailscale 或任意可达 IP 发送语音，内置虚拟麦克风，无需 BlackHole。",
  summary:
    "Telemic 是一款免费开源的 macOS 应用，能把另一台 Mac 或任意受支持的浏览器（通过 send.telemic.app）变成远程 Mac 的麦克风。接收端自带虚拟麦克风，所有应用即选即用，不需要 BlackHole，也不用折腾音频路由。",
  os: osZh,
  platforms: platformsZh,
  browserSupport: browserSupportZh,
  downloadLabel: "下载 macOS 版",
  menu: {
    brand: "Telemic",
    overview: "概览",
    browserSend: "浏览器发送",
    setup: "安装步骤",
    guide: "远程桌面",
    compare: "方案对比",
    howItWorks: "工作原理",
    faq: "常见问题",
    github: "GitHub",
    download: "下载",
    language: "语言",
    togglePopover: "打开或收起 Telemic 菜单栏弹窗",
    openMenu: "打开菜单",
  },
  desktopIcons: {
    overview: "Telemic.app",
    browserSend: "浏览器发送",
    setup: "安装步骤",
    guide: "远程桌面",
    compare: "对比 SonoBus",
    howItWorks: "工作原理",
    faq: "常见问题 (14)",
  },
  hero: {
    windowTitle: "Telemic — macOS 远程麦克风",
    badge: "免费开源 · macOS 26+",
    headlineLine1: "你的麦克风，",
    headlineLine2: "在另一台 Mac 上。",
    lead: "用任意浏览器扫一下二维码，或用另一台 Mac 直连。远程 Mac 会多出一个真正的虚拟麦克风，任何软件直接选用——无需 BlackHole，无需路由，没有回声。",
    primaryCta: "下载 macOS 版",
    secondaryCta: "从浏览器发送",
    fine: `接收端：${platformsZh} · 发送端：Mac 应用或 ${browserSupportZh}`,
    brewHint: "也可以用 Homebrew 安装",
    copy: "复制",
    copied: "已复制",
    highlights: [
      {
        title: "浏览器扫码即发，零安装",
        text: "iPhone、Windows、Linux 或另一台 Mac，扫二维码打开 send.telemic.app 就能直接说话。",
      },
      {
        title: "自带虚拟麦克风驱动",
        text: "内置 Core Audio 驱动，安装后在 Zoom、Meet、Teams、Discord 或听写里直接选 Telemic。",
      },
      {
        title: "端到端加密，网络透明",
        text: "基于 QUIC/TLS 1.3 与证书固定，局域网、Tailscale 或任意可达 IP 都能直连。",
      },
    ],
  },
  popover: {
    appName: "Telemic",
    modeReceive: "接收",
    modeSend: "发送",
    statusLive: "实时传输",
    statusReady: "就绪",
    statusMicLive: "本机麦克风 · 实时",
    subtitleReceive: "虚拟麦克风已就绪",
    subtitleSend: "把这台 Mac 的声音发给另一台 Mac",
    qrToggleShow: "显示二维码",
    qrToggleHide: "收起二维码",
    qrCaption: "用 iPhone、Android 或任意浏览器扫码",
    senderDeviceDemo: "iPhone 16 Pro · Safari",
    senderDeviceMic: "当前浏览器 · 本机麦克风",
    senderMetaDemo: "延迟 18 ms · 丢包 0.0% · QUIC/TLS 1.3",
    senderMetaMic: "本地 Web Audio · 声音不离开浏览器",
    inputLevel: "Telemic 虚拟麦克风",
    tryMic: "用你的麦克风试一下",
    stopMic: "停止试玩",
    micDenied: "麦克风权限被拒绝，已切换回模拟演示。",
    micHint: "纯本地检测音量，声音不会上传到任何服务器。",
    demoTag: "演示",
    openSendApp: "打开 send.telemic.app",
    systemInputLabel: "系统输入设备",
    systemInputName: "Telemic",
    sendModeNote: "在局域网或 Tailscale 中选择接收端 Mac，或粘贴配对链接。",
  },
  browserSend: {
    windowTitle: "send.telemic.app — 浏览器发送端",
    kicker: "发送端零安装",
    heading: "扫个码，点开始，直接说话。",
    lead: `支持 ${browserSupportZh}。配对参数保存在 URL 的 # 片段里，你的地址和配对令牌永远不会发给我们的服务器。`,
    iosNote: "在 iPhone 上说话时请保持 Safari 在前台且不要锁屏：iOS 锁屏或切到后台后会停止录音。",
    openCta: "打开 send.telemic.app",
    cardReceiver: "Studio Mac mini",
    cardStatus: "传输中",
    cardStop: "停止",
    cardStats: "延迟 18 ms · 丢包 0.0%",
    cardDeviceLabel: "此设备",
    cardDeviceName: "iPhone 16 Pro",
    steps: [
      { title: "1. 在 Mac 上展开二维码", text: "点开菜单栏里的 Telemic，展开配对二维码。" },
      { title: "2. 任意设备扫码", text: "打开 send.telemic.app，证书指纹通过 URL 片段传入。" },
      { title: "3. 点开始说话", text: "音频直连传到远程 Mac 的 Telemic 虚拟麦克风。" },
    ],
  },
  setup: {
    windowTitle: "安装步骤 — 三步完成",
    heading: "三步完成配置",
    lead: "在需要麦克风的 Mac 上通过 DMG 或 Homebrew 安装 Telemic，再用浏览器或另一台 Mac 连接即可。",
    steps: [
      {
        title: "接收端安装",
        text: "在需要麦克风的 Mac 上安装 Telemic，选择「接收」，点「安装驱动」，系统里就会出现名为 Telemic 的麦克风。",
        detail: "一键安装 Core Audio 驱动 · Apple 签名公证",
      },
      {
        title: "发起连接",
        text: "用任意现代浏览器扫接收端二维码打开 send.telemic.app，或在另一台 Mac 的 Telemic 里选「发送」。",
        detail: "局域网、Tailscale、VPN 或任意可达 IP 均可",
      },
      {
        title: "开始通话",
        text: "扫码配对的浏览器会直接连上；新的 Mac 发送端在接收端点一次「允许」即可。之后在任何 App 里把输入设备选成 Telemic。",
        detail: "休眠唤醒或切换网络后自动重连",
      },
    ],
  },
  rdp: {
    windowTitle: "远程桌面麦克风",
    heading: "远程桌面传画面，但传不了你的声音。",
    lead: "Apple 屏幕共享、VNC、Parsec、Chrome 远程桌面通常不带麦克风转发。Telemic 在旁边独立运行，给远程 Mac 一个没有回声的真实麦克风。",
    points: [
      "兼容所有远程桌面软件，也可以不开远程桌面（例如给桌上的 Mac mini 补一个麦克风）。",
      "零回声：Telemic 不会在远程 Mac 的扬声器里播放你的声音，远程桌面不会把你的声音录回来。",
      "Rust 共享核心的单层自适应抖动缓冲 + WebTransport/QUIC，保持自然低延迟。",
    ],
    readGuide: "阅读完整远程桌面指南（英文）",
    diagramLocal: "本地设备（Mac 或浏览器）",
    diagramRemote: "远程 Mac → Telemic 虚拟麦克风",
    diagramTunnel: "QUIC/TLS 1.3 · 48 kHz Opus",
  },
  compare: {
    windowTitle: "Telemic 对比 SonoBus + BlackHole",
    title: "Telemic 对比 SonoBus + BlackHole",
    intro: "我们以前也用 SonoBus 加 BlackHole 干这件事：能用，但配置繁琐、断线要手动重连，开远程桌面还会把自己的声音回传回来。",
    colTelemic: "Telemic",
    colOther: "SonoBus + BlackHole",
    rows: [
      {
        label: "安装",
        telemic: "接收端装 Mac 应用；发送端用 Mac 应用或浏览器（send.telemic.app）",
        other: "两端都要装 SonoBus，接收端还要再装 BlackHole",
      },
      {
        label: "配置",
        telemic: "装好驱动后，扫码或选接收端即可",
        other: "两端加入同一个群组，把 SonoBus 输出路由到 BlackHole，再选 BlackHole 当麦克风",
      },
      {
        label: "发现设备",
        telemic: "二维码 / 配对链接，局域网和 Tailscale 自动发现，也支持任意 IP",
        other: "手动填群组名，或手动填 IP 和端口",
      },
      {
        label: "休眠或换网后",
        telemic: "自动重连",
        other: "手动重新加入",
      },
      {
        label: "远程桌面回声",
        telemic: "无：声音直接进虚拟麦克风，不在接收端播放",
        other: "声音放进 BlackHole，远程桌面可能把你的声音再传回来",
      },
      {
        label: "加密",
        telemic: "QUIC/TLS 1.3、证书指纹固定与发送端审批",
        other: "无",
      },
    ],
    fullLink: "查看两套方案逐步对比（英文）",
  },
  faq: {
    windowTitle: "常见问题（FAQ）",
    heading: "常见问题",
    items: [
      {
        q: "可以用 iPhone、Windows 电脑或 Linux 笔记本做麦克风吗？",
        a: `可以。在 Mac 上以接收模式打开 Telemic，用 ${browserSupportZh} 扫二维码或打开配对链接进入 send.telemic.app 即可，发送端不需要安装任何软件。在 iPhone 上说话时请保持 Safari 打开且屏幕未锁定，因为 iOS Safari 在锁屏或退到后台后会停止录音。`,
      },
      {
        q: "可以把 MacBook 的麦克风给 Mac mini 用吗？",
        a: "可以。在 Mac mini 上以接收模式安装 Telemic，然后在 MacBook 上用发送模式或直接用浏览器扫码。Mac mini 上会出现名为 Telemic 的麦克风，同一 Wi-Fi、Tailscale 或任意可达 IP 下所有应用都能用。",
      },
      {
        q: "远程桌面时怎么用本地麦克风？",
        a: "在远程 Mac 上用接收模式运行 Telemic，本地电脑开着远程桌面软件的同时用 Telemic（或浏览器）发送语音，并在远程 Mac 里选择 Telemic 麦克风。兼容屏幕共享、Jump Desktop、Parsec 等任意远程桌面。",
      },
      {
        q: "支持 Apple 屏幕共享、VNC 或 Chrome 远程桌面吗？",
        a: "支持。Telemic 独立运行，不依赖远程桌面软件自带的音频通道；即使不用远程桌面也可以单独使用。",
      },
      {
        q: "还需要装 BlackHole、Loopback 或其他虚拟声卡吗？",
        a: "不需要。Telemic 会在接收端 Mac 上安装自己的虚拟麦克风驱动，不需要任何路由设置，所有 App 直接看到名为 Telemic 的麦克风。",
      },
      {
        q: "必须用 Tailscale 吗？",
        a: "不必。Protocol v2 对网络环境透明：在同一个 Wi-Fi 或有线局域网内直接就能用。只有跨网络访问另一台 Mac 时才需要 Tailscale、其他 VPN 或可达 IP。",
      },
      {
        q: "可以通过 Tailscale 传声音吗？",
        a: "可以。Mac 发送端和浏览器发送端都支持直接走 Tailscale，只要能访问到接收端的 Tailscale IP 和 UDP 端口即可。接收端也可以限制只接受同一 tailnet 内的设备。",
      },
      {
        q: "会有回声吗？",
        a: "不会。Telemic 从不在接收端 Mac 上播放你的声音，而是直接送进虚拟麦克风，远程桌面软件没有声音可以回传。",
      },
      {
        q: "Telemic 和 SonoBus + BlackHole 有什么区别？",
        a: "SonoBus 加 BlackHole 要装两个软件、手动路由、断线手动重连且不加密。Telemic 自带虚拟麦克风，支持 Mac 或浏览器扫码直连，自动重连，并且全程 QUIC/TLS 1.3 加密。",
      },
      {
        q: "和 Jump Desktop 自带的麦克风转发有什么区别？",
        a: "Jump Desktop 只在它自己的远程会话里转发麦克风。Telemic 适用于任何远程桌面，也适用于没有远程桌面的场景（比如桌上的 Mac mini），还支持浏览器发送，而且免费开源。",
      },
      {
        q: "延迟和丢包是怎么处理的？",
        a: "Telemic 使用 QUIC 上的 WebTransport 数据报，带 3 倍帧冗余、Rust 共享核心的单层自适应抖动缓冲，以及 Core Audio 驱动里约 10 ms 的极小安全预缓冲。实际端到端延迟取决于网络 RTT、抖动和 Opus 帧长（原生默认 10 ms，浏览器默认 20 ms 并可选 10 ms）。",
      },
      {
        q: "我的语音隐私安全吗？",
        a: "安全。所有音频和控制信令都经 QUIC/TLS 1.3 加密，接收端自签名证书通过 SHA-256 指纹固定，配对参数留在 URL 的 # 片段中不会发往 send.telemic.app。只有扫码配对或经接收端明确允许的设备才能发送声音。",
      },
      {
        q: "Telemic 免费吗？支持哪些系统？",
        a: `Telemic 以 MIT 协议免费开源。接收端需要 ${platformsZh}；发送端可以是另一台 ${osZh} 的 Mac，或运行 ${browserSupportZh} 的任意设备（通过 send.telemic.app）。`,
      },
      {
        q: "为什么不在 Mac App Store 上架？",
        a: "Telemic 需要安装一个轻量的 Core Audio 虚拟麦克风驱动，App Store 沙盒不允许应用安装音频驱动。我们的安装包经过 Apple Developer ID 签名和公证。",
      },
    ],
  },
  articles: {
    backToDesktop: "返回桌面",
    tryTitle: "试试 Telemic",
    tryText: "免费开源。在接收端 Mac 上安装，然后用另一台 Mac 或任意浏览器即可发送语音。",
    viewSource: "查看源码",
    englishOnlyNote: "本文目前仅提供英文版。",
  },
  pages: [
    { ...pages[0], title: "如何在远程 Mac 上使用本地麦克风（英文）", shortTitle: "远程桌面指南" },
    { ...pages[1], title: "Telemic 对比 SonoBus + BlackHole（英文）", shortTitle: "对比 SonoBus" },
    { ...pages[2], title: "Telemic 工作原理（英文）", shortTitle: "工作原理" },
  ],
  footer: {
    copyright: "Telemic",
    releases: "版本发布",
    license: "开源协议",
  },
};
