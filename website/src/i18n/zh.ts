import type { SiteCopy } from "./types";

export const zh: SiteCopy = {
  locale: "zh",
  htmlLang: "zh-Hans",
  ogLocale: "zh_CN",
  title: "Telemic：把任何浏览器或 Mac 变成远程 Mac 的麦克风",
  description:
    "免费开源的 macOS 远程麦克风工具。支持通过浏览器（iPhone、Android、Windows、Mac）或 macOS 客户端，经由 Tailscale 或局域网将麦克风直连到远程 Mac。内置虚拟麦克风驱动，无需 BlackHole。",
  summary:
    "Telemic 是一款免费开源的 macOS 应用，可通过 Tailscale 或局域网把任意浏览器或另一台 Mac 的麦克风变成远程 Mac 的虚拟麦克风。内置 Core Audio 驱动，无需安装 BlackHole，也无需手动配置音频路由。",
  nav: {
    byline: "by peakviber",
    howTo: "三步上手",
    compare: "方案对比",
    faq: "常见问题",
    howItWorks: "工作原理",
    github: "GitHub",
    languageLabel: "切换语言",
    menuLabel: "展开或收起导航菜单",
  },
  hero: {
    headlineTop: "把你的麦克风",
    headlineAccent: "用在另一台 Mac 上",
    lead: "通过任意现代浏览器或 macOS 原生应用，经由 Tailscale 或局域网将麦克风直连到远程 Mac。接收端直接出现名为 Telemic 的系统虚拟麦克风，无需 BlackHole 和音频路由。",
    downloadCta: "下载 macOS 版",
    browserCta: "打开网页发送端",
    copyBrew: "复制",
    copiedBrew: "已复制",
    finePrint: "免费开源（MIT）· 接收端需 macOS 26 及以上（Apple Silicon / Intel）",
    flowAriaLabel:
      "从 macOS、Windows、iPhone 或 Android 经由 Tailscale 或局域网发送麦克风到运行 Telemic 的 Mac。",
    sendTitle: "发送端",
    sendPlatforms: [
      { device: "macOS", method: "原生 App 或浏览器" },
      { device: "Windows", method: "浏览器" },
      { device: "iPhone", method: "浏览器*", note: "需保持亮屏解锁" },
      { device: "Android", method: "浏览器" },
    ],
    sendFootnote: "* iPhone 浏览器在锁屏后会暂停麦克风采集，使用时需保持解锁亮屏。",
    networkTitle: "网络",
    networkItems: ["Tailscale（Tailnet）", "局域网（LAN）", "点对点加密直连，无云端中转"],
    receiveTitle: "接收端",
    receiveItems: ["macOS 原生应用", "内置虚拟麦克风驱动", "所有 macOS 应用通用"],
    screenshotAlt: "Telemic macOS 菜单栏接收端弹窗界面，正在实时接收发送端音频并显示电平条",
    screenshotCaption: "Telemic 正在 macOS 上实时接收麦克风音频——无需 BlackHole 或音频路由。",
  },
  applications: {
    heading: "适用场景",
    items: [
      {
        icon: "screen",
        title: "远程桌面办公",
        text: "Screen Sharing、VNC、Moonlight、RustDesk、Parsec 往往不回传麦克风。Telemic 独立运行在旁，直接给远程 Mac 提供无回声麦克风。",
        linkHref: "/guides/remote-desktop-microphone-mac/",
        linkLabel: "远程桌面指南（英文）",
      },
      {
        icon: "macmini",
        title: "没有内置麦克风的 Mac mini",
        text: "Mac mini、Mac Studio 和 Mac Pro 没有自带麦克风，几秒钟就能把笔记本或手机的麦克风借给它用。",
      },
      {
        icon: "globe",
        title: "任意设备，跨 Tailnet 直连",
        text: "无论是 Windows、iPhone、Android 还是另一台 Mac，只要在同一个 Tailnet 或局域网，扫码就能说话，发送端零安装。",
      },
    ],
  },
  howTo: {
    heading: "三步上手",
    sub: "在接收端 Mac 上通过 DMG 安装包或 Homebrew 安装 Telemic：",
    steps: [
      {
        title: "接收端安装应用与驱动",
        text: "在需要麦克风的 Mac 上打开 Telemic，选择接收（Receive），点击安装驱动，系统里就会出现名为 Telemic 的麦克风。",
      },
      {
        title: "通过 Tailnet 或局域网配对",
        text: "用手机或电脑浏览器扫描二维码或打开配对链接（send.telemic.app），或在另一台 Mac 的 Telemic 应用里直接选择接收端。",
      },
      {
        title: "选择 “Telemic” 作为麦克风",
        text: "在接收端点击允许（Allow），然后在 Zoom、Google Meet、Teams、Discord、FaceTime 或系统听写中选择 Telemic 即可。",
      },
    ],
  },
  compare: {
    heading: "Telemic 对比 SonoBus + BlackHole",
    intro:
      "SonoBus 同样免费开源，非常适合多人多轨音乐协作。Telemic 只专注把一个麦克风干净地接到远程 Mac，省去所有虚拟声卡与路由配置。",
    telemicCol: "Telemic",
    otherCol: "SonoBus + BlackHole",
    rows: [
      {
        label: "安装步骤",
        telemic: "接收端单 App 自带虚拟麦克风驱动；浏览器发送端无需安装",
        other: "两端安装 SonoBus，接收端还需另装 BlackHole",
      },
      {
        label: "音频路由",
        telemic: "零配置——系统里直接出现名为 Telemic 的麦克风",
        other: "需手动把 SonoBus 输出路由到 BlackHole，再选为输入",
      },
      {
        label: "发送端支持",
        telemic: "macOS 原生 App 或任意现代浏览器（Windows、Android、iPhone*）",
        other: "每台发送设备都需要安装原生应用",
      },
      {
        label: "发现与配对",
        telemic: "扫码、复制配对链接，或 Tailnet / 局域网自动发现",
        other: "手动输入群组名，或填写 IP 与端口",
      },
      {
        label: "休眠或切网后",
        telemic: "自动重连",
        other: "需要手动重新加入",
      },
      {
        label: "远程桌面回声",
        telemic: "无回声——音频直达虚拟麦克风，不经过系统播放输出",
        other: "音频经由 BlackHole 播放，远程桌面可能将其回传产生回声",
      },
      {
        label: "加密与授权",
        telemic: "TLS 1.3 端到端加密并固定证书指纹；新发送端需接收端手动允许",
        other: "点对点音频不加密",
      },
    ],
    fullComparisonLabel: "查看完整分步对比（英文）",
  },
  faq: {
    heading: "常见问题",
    items: [
      {
        q: "支持 Tailscale 和局域网 Wi-Fi 吗？",
        a: "都支持。在同一个 Wi-Fi 或有线局域网下开箱即用；要跨网段连接远程 Mac，把两端连进同一个 Tailscale（Tailnet）即可直接点对点传输，不经过云端中转。",
      },
      {
        q: "还需要安装 BlackHole 或 Loopback 吗？",
        a: "不需要。Telemic 在接收端自带并一键安装 Core Audio 虚拟麦克风驱动，不需要配置任何路由，所有应用直接看到名为 Telemic 的麦克风。",
      },
      {
        q: "支持从 iPhone、Android 或 Windows 发送吗？",
        a: "支持。直接用浏览器扫描接收端二维码或打开配对链接（send.telemic.app）即可发送，发送端无需安装任何软件。注意 iPhone 浏览器在锁屏后会暂停麦克风采集，使用时需保持屏幕解锁亮屏。",
      },
      {
        q: "支持哪些 macOS 软件？",
        a: "所有调用系统麦克风的软件都支持：Zoom、Google Meet、Microsoft Teams、FaceTime、Discord、Slack、OBS 以及 macOS 听写；可搭配任意远程桌面软件使用，也可单独使用。",
      },
      {
        q: "延迟和隐私怎么样？",
        a: "音频以 48 kHz Opus 通过加密的 QUIC/TLS 1.3（带证书指纹固定）在你的设备间直连传输，不经过任何第三方服务器。延迟通常在 30–100 ms 左右，且新发送端必须经接收端点击允许后才会出声。",
      },
      {
        q: "是否免费？对 Mac 系统有什么要求？",
        a: "Telemic 基于 MIT 协议免费开源。macOS 应用支持 macOS 26 及以上（Apple Silicon 与 Intel 均支持），经过 Apple Developer ID 签名与公证；因内置 Core Audio 驱动而未上架 Mac App Store。",
      },
    ],
  },
  guides: {
    heading: "深入了解（英文）",
    items: [
      {
        path: "/guides/remote-desktop-microphone-mac/",
        title: "在远程 Mac 上使用本地麦克风",
        text: "为什么远程桌面常常没有麦克风声音，以及几种实用解决方式。",
      },
      {
        path: "/compare/sonobus-blackhole/",
        title: "Telemic 对比 SonoBus + BlackHole",
        text: "两套方案的完整配置步骤，以及各自适合什么场景。",
      },
      {
        path: "/how-it-works/",
        title: "Telemic 的工作原理",
        text: "音频格式、WebTransport/QUIC 协议、证书固定与 Core Audio 虚拟麦克风驱动。",
      },
    ],
  },
  closing: {
    heading: "开始使用 Telemic",
    text: "免费开源。在接收端 Mac 安装后，即可从任意浏览器或 Mac 发送麦克风。",
    downloadCta: "下载 macOS 版",
    browserCta: "打开网页发送端",
  },
  footer: {
    releases: "版本发布",
    license: "开源协议",
    sendApp: "网页发送端",
  },
};
