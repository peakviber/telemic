import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import QuartzCore
import SwiftUI

// Layout: a title that says what's going on (with its one action on the right), the
// content for this role, and a bottom row with the 发送 | 接收 switch and the ⋯ menu.
// Settings live in ⋯; warnings appear only when something actually needs attention.

struct MenuView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HeaderBar()
            if model.v2NoticePending {
                Notice(icon: "sparkles",
                       text: L("Telemic 1.0 已升级到 Protocol v2，旧设备需要重新配对。",
                               "Telemic 1.0 uses Protocol v2. Existing devices need to be re-paired."),
                       button: L("知道了", "Got it")) { model.dismissV2Notice() }
            }
            switch model.role {
            case nil: RolePicker()
            case .send: SenderView()
            case .receive: ReceiverView()
            }
            if let err = model.loginError { Text(err).font(.caption).foregroundStyle(.red) }
            Footer()
        }
        // Any change in what the panel shows animates (the window follows in FitWindowToContent).
        .animation(PanelAnimation.curve, value: model.layoutKey)
        .padding(14)
        .frame(width: 320)
        .fixedSize(horizontal: false, vertical: true)
        .background(GeometryReader { FitWindowToContent(height: $0.size.height) })
        .background(OnScreenReader { model.setPanelVisible($0) })
        // Pinned to the top: while the window animates to a new height, the content stays put
        // and only the bottom edge moves. minHeight 0 stops AppKit from snapping the window
        // taller on its own before FitWindowToContent can animate it.
        .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
    }
}

/// The menu bar panel's window, once it has been shown (found by FitWindowToContent).
enum PanelWindow {
    static weak var current: NSWindow?
}

/// One timing for every panel transition, so SwiftUI's content and the window's frame
/// (animated by AppKit) move together.
enum PanelAnimation {
    static let duration = 0.22
    static let curve = Animation.easeInOut(duration: duration)
    /// SF Symbol swaps at twice the system's speed (about 0.25 s instead of 0.5), in step
    /// with the rest of the panel.
    static var symbolSwap: ContentTransition { .symbolEffect(.replace, options: .speed(2)) }
}

/// Tells whether the window holding this view is on screen, from AppKit's occlusion state:
/// false when the panel closes (MenuBarExtra only orders it out, keeping its views alive),
/// when it's covered, or when the display sleeps.
private struct OnScreenReader: NSViewRepresentable {
    let onChange: @MainActor (Bool) -> Void

    func makeNSView(context: Context) -> OnScreenView {
        let view = OnScreenView()
        view.onChange = onChange
        return view
    }

    func updateNSView(_ view: OnScreenView, context: Context) { view.onChange = onChange }
}

private final class OnScreenView: NSView {
    var onChange: (@MainActor (Bool) -> Void)?
    private var observer: NSObjectProtocol?
    private var reported: Bool?

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        if let w = window {
            observer = NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification,
                                                              object: w, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.report() }
            }
        }
        report()
    }

    private func report() {
        let visible = window?.occlusionState.contains(.visible) ?? false
        guard visible != reported else { return }
        reported = visible
        onChange?(visible)
    }
}

/// Keeps the menu bar window exactly as tall as its content, top edge in place. MenuBarExtra
/// sizes its window when it first shows it and afterwards only ever grows it (with
/// `minHeight: 0` on MenuView, not even that), so all fitting happens here:
/// - every new content height from SwiftUI: while the panel is open, the window animates to it
///   on the panel's curve;
/// - the window attached, shown again, or resized by anyone else: fitted at once to the last
///   content height, so it can never keep a stale size.
private struct FitWindowToContent: NSViewRepresentable {
    let height: CGFloat

    func makeNSView(context: Context) -> WindowFitter { WindowFitter() }

    func updateNSView(_ view: WindowFitter, context: Context) {
        let height = height
        // Outside SwiftUI's update: resizing the window lays the content out again.
        DispatchQueue.main.async { view.fit(height) }
    }
}

private final class WindowFitter: NSView {
    private var target: CGFloat = 0
    private var shownAt = Date.distantPast
    private var generation = 0         // bumps on every fit, so a finished animation knows it's stale
    private var animating = false
    private var resizing = false       // our own setFrame, as opposed to someone else's resize
    private var observers: [NSObjectProtocol] = []

    func fit(_ height: CGFloat) {
        guard height > 0, height != target else { return }
        target = height
        apply(animated: true)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        guard let w = window else { return }
        PanelWindow.current = w
        shownAt = Date()
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: NSWindow.didBecomeKeyNotification, object: w, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.shownAt = Date()
                self?.apply(animated: false)
            }
        })
        observers.append(center.addObserver(forName: NSWindow.didResizeNotification, object: w, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                if let self, !self.resizing, !self.animating { self.apply(animated: false) }
            }
        })
        apply(animated: false)
    }

    private func apply(animated: Bool) {
        guard target > 0, let w = window else { return }
        let content = w.contentRect(forFrameRect: w.frame)
        guard abs(content.height - target) > 0.5 else { return }
        let fitted = w.frameRect(forContentRect: NSRect(x: content.minX, y: content.maxY - target,
                                                        width: content.width, height: target))
        generation += 1
        // Hidden, just opened, or correcting someone else's resize: at once.
        guard animated, w.isVisible, Date().timeIntervalSince(shownAt) > 0.3 else {
            animating = false
            resizing = true
            w.setFrame(fitted, display: true)
            resizing = false
            return
        }
        // Open: the window follows the content on the same curve.
        let current = generation
        animating = true
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = PanelAnimation.duration
            ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            w.animator().setFrame(fitted, display: true)
        } completionHandler: { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.generation == current else { return }
                self.animating = false
                self.apply(animated: false)   // whatever happened meanwhile, end exactly fitted
            }
        }
    }
}

// MARK: - Header

struct HeaderBar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            // The system's symbol replace effect, in a fixed frame.
            Image(systemName: model.role == .send ? "mic.fill" : (model.role == .receive ? "ear" : "mic.badge.plus"))
                .font(.system(size: 15))
                .contentTransition(PanelAnimation.symbolSwap)
                .frame(width: 18, height: 18)
            // Text swaps blur out and in (the system's blurReplace). Old and new overlap in a
            // ZStack, so the header keeps its height while they cross.
            VStack(alignment: .leading, spacing: 1) {
                ZStack(alignment: .leading) {
                    titleLine
                        .id(model.statusTitle + (model.senderConnected ? "|" + model.targetName : ""))
                        .transition(.blurReplace)
                }
                if let sub = model.statusSubtitle {
                    ZStack(alignment: .leading) {
                        Text(sub).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            .id(sub)
                            .transition(.blurReplace)
                    }
                    .transition(.blurReplace)
                }
            }
            Spacer(minLength: 4)
            // A hidden small button keeps the header as tall with or without an action on the right.
            ZStack(alignment: .trailing) {
                Button(" ") {}.controlSize(.small).hidden().frame(width: 0)
                accessory
            }
        }
    }

    @ViewBuilder private var titleLine: some View {
        if model.senderConnected {
            HStack(spacing: 4) {
                Text(model.statusTitle).font(.headline)
                ReceiverMenu()
            }
        } else {
            // Long Mac names wrap onto a second line instead of being cut off.
            Text(model.statusTitle).font(.headline).lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .help(model.statusTitle)
        }
    }

    /// The one action that belongs to the current state, at the title's right.
    @ViewBuilder private var accessory: some View {
        if model.role == .send, model.sender.target != nil,
           [SenderEngine.Link.connecting, .pending, .noTarget].contains(model.sender.link) {
            Button(L("取消连接", "Cancel")) { model.disconnect() }.controlSize(.small)
        } else if model.receiving {
            Button(L("停止接收", "Stop")) { model.stopReceiving() }.controlSize(.small)
        }
    }
}

/// The receiver's name in the title while connected: switch to a recent receiver, or disconnect.
struct ReceiverMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            let target = model.sender.target
            if let target, !model.sender.saved.contains(where: { $0.addr == target.addr }) {
                Toggle("\(model.targetName) · \(target.host)", isOn: .constant(true))
            }
            ForEach(model.sender.saved) { s in
                Toggle("\(s.name) · \(s.target.host)", isOn: Binding(
                    get: { s.addr == target?.addr },
                    set: { _ in if s.addr != target?.addr { model.connect(s.target) } }))
            }
            Divider()
            Button(L("断开连接", "Disconnect")) { model.disconnect() }
        } label: {
            Text(model.targetName).font(.headline)
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
        .help(L("换一台接收端，或断开连接", "Switch receivers or disconnect"))
    }
}

// MARK: - Footer

struct Footer: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack {
            if let role = model.role {
                // Switching may ask first (an alert), so do it outside the view update.
                Picker("", selection: Binding(get: { model.switchingTo ?? role },
                                              set: { r in DispatchQueue.main.async { model.requestSwitch(to: r) } })) {
                    Text(L("发送", "Send")).tag(Role.send)
                    Text(L("接收", "Receive")).tag(Role.receive)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .controlSize(.small)
                .fixedSize()
            }
            Spacer()
            MoreMenu()
        }
    }
}

struct MoreMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            if model.role == .receive { receiverItems }
            Toggle(L("开机自动打开", "Open at login"),
                   isOn: Binding(get: { model.openAtLogin }, set: { model.setOpenAtLogin($0) }))
            Divider()
            Button(L("复制诊断信息", "Copy diagnostics")) { model.copyDiagnostics() }
            if Updates.shared.available {
                Button(L("检查更新…", "Check for Updates…")) { Updates.shared.checkNow() }
                Toggle(L("自动检查更新", "Check for Updates Automatically"),
                       isOn: Binding(get: { Updates.shared.automaticallyChecks },
                                     set: { Updates.shared.automaticallyChecks = $0 }))
            }
            Text("Telemic \(AppModel.version)")
            Divider()
            Button(L("退出", "Quit")) { model.quit() }.keyboardShortcut("q")
        } label: {
            Image(systemName: "ellipsis.circle").font(.title3)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(L("更多", "More"))
    }

    @ViewBuilder private var receiverItems: some View {
        Menu(L("驱动", "Driver")) {
            Text(driverLine)
            Button(model.driver == .notInstalled ? L("安装", "Install") : L("重新安装", "Reinstall")) { model.installDriver() }
                .disabled(model.driverBusy)
            Button(L("卸载", "Uninstall")) { model.uninstallDriver() }
                .disabled(model.driverBusy || model.driver == .notInstalled)
        }
        Divider()
    }

    private var driverLine: String {
        switch model.driver {
        case .ready(let v): return L("Telemic 驱动 \(v)", "Telemic driver \(v)")
        case .notInstalled: return L("驱动未安装", "Driver not installed")
        case .outdated(let installed, let bundled): return L("驱动需要更新（\(installed) → \(bundled)）", "Driver update available (\(installed) → \(bundled))")
        case .installedButNotLoaded: return L("驱动没有加载", "Driver not loaded")
        }
    }
}

// MARK: - Role picker (first run)

struct RolePicker: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            RoleButton(icon: "mic.fill", title: L("发送", "Send"),
                       detail: L("把这台 Mac 的麦克风送到另一台 Mac", "Send this Mac's microphone to another Mac")) { model.choose(.send) }
            RoleButton(icon: "ear", title: L("接收", "Receive"),
                       detail: L("把收到的声音变成这台 Mac 的 Telemic 麦克风", "Turn incoming audio into this Mac's Telemic microphone")) { model.choose(.receive) }
        }
    }
}

struct RoleButton: View {
    let icon: String, title: String, detail: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon).font(.title2).frame(width: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.body.weight(.semibold))
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
            }
            .padding(10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(0.06)))
    }
}

// MARK: - Receiver
//
// One panel for every state once the driver is ready: alerts (only when present), the
// list of senders, and this Mac's address. Only the title and the checkmark change.

struct ReceiverView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !model.driverReady {
                DriverCard()
            } else if let err = model.receiver.error {
                // Nobody can reach this Mac, so there's no list or address to show.
                Notice(icon: "exclamationmark.triangle.fill", text: err)
            } else {
                let approved = model.approvedPeers
                let online = approved.filter(\.online)
                let pending = model.pendingPeers
                if !online.isEmpty, !model.telemicIsDefault {
                    Notice(icon: "exclamationmark.triangle.fill", text: L("Telemic 不是系统默认输入", "Telemic isn't the default input"),
                           button: L("修复", "Fix")) { model.makeTelemicDefault() }
                }
                ForEach(pending) { p in PendingCard(peer: p) }

                VStack(spacing: 2) {
                    if approved.isEmpty {
                        Text(L("还没有发送端", "No senders yet"))
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 3).padding(.horizontal, 8)
                    }
                    ForEach(online + approved.filter { !$0.online }) { p in PeerRow(peer: p) }
                }
                PairingSection(alwaysShowQR: approved.isEmpty && pending.isEmpty)
            }
        }
    }
}

/// Pairing QR code (for scanning from a phone/browser at send.telemic.app) and one-click Copy Link.
struct PairingSection: View {
    @Environment(AppModel.self) private var model
    let alwaysShowQR: Bool

    private var qrVisible: Bool { alwaysShowQR || model.showQR }

    var body: some View {
        let options = model.pairingOptions
        VStack(alignment: .leading, spacing: 8) {
            Divider()
            if let url = model.activePairingURL {
                if qrVisible, let image = QRCode.image(for: url) {
                    VStack(spacing: 6) {
                        Image(nsImage: image)
                            .interpolation(.none)
                            .resizable()
                            .frame(width: 148, height: 148)
                            .padding(8)
                            .background(RoundedRectangle(cornerRadius: 10).fill(Color.white))
                        Text(L("扫码或打开链接，通过浏览器或另一台设备发送麦克风。",
                               "Scan or open the link to send your mic from a browser or another device."))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 2)
                }
                HStack(spacing: 6) {
                    Button {
                        model.copyPairingLink()
                    } label: {
                        HStack(spacing: 4) {
                            SwapSymbol(model.copiedLink ? "checkmark" : "link", among: ["link", "checkmark"])
                            Text(model.copiedLink ? L("已复制链接", "Link copied") : L("复制配对链接", "Copy Link"))
                        }
                    }
                    .controlSize(.small)
                    if !alwaysShowQR {
                        Button {
                            withAnimation(PanelAnimation.curve) { model.showQR.toggle() }
                        } label: {
                            Image(systemName: "qrcode")
                        }
                        .controlSize(.small)
                        .help(model.showQR ? L("隐藏二维码", "Hide QR code") : L("显示二维码", "Show QR code"))
                    }
                    Spacer()
                    if options.count > 1, let current = model.selectedPairingOption {
                        Menu {
                            ForEach(Array(options.enumerated()), id: \.element.id) { idx, opt in
                                Button {
                                    model.selectedPairingIndex = idx
                                } label: {
                                    Text("\(opt.label) · \(opt.addr)")
                                }
                            }
                        } label: {
                            Text(current.label)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .menuStyle(.borderlessButton)
                        .fixedSize()
                        .help(L("切换配对网络地址（Tailnet / 局域网）", "Switch pairing network address (Tailnet / LAN)"))
                    } else {
                        Text(model.receiverAddress)
                            .font(.system(.caption2, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                HStack(spacing: 4) {
                    Text(L("本机地址", "This Mac")).font(.caption).foregroundStyle(.secondary)
                    Text(model.receiverAddress).font(.system(.caption2, design: .monospaced)).foregroundStyle(.secondary)
                    Spacer()
                }
            }
        }
    }
}

/// Generates a crisp QR code NSImage using CoreImage's `CIQRCodeGenerator`.
enum QRCode {
    private static let context = CIContext()

    static func image(for text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage,
              let cg = context.createCGImage(output, from: output.extent)
        else { return nil }
        return NSImage(cgImage: cg, size: output.extent.size)
    }
}

/// Not installed, outdated, or not loaded: one card, one button, the reason in small text.
struct DriverCard: View {
    @Environment(AppModel.self) private var model

    private var reason: String {
        switch model.driver {
        case .ready: return ""
        case .notInstalled: return L("原因：还没有安装", "Reason: not installed yet")
        case .outdated(let installed, let bundled): return L("原因：需要更新（\(installed) → \(bundled)）", "Reason: update available (\(installed) → \(bundled))")
        case .installedButNotLoaded: return L("原因：已安装但没有加载，安装会重启声音服务", "Reason: installed but not loaded; installing restarts the audio service")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(L("Telemic 驱动需要安装或修复（会请求管理员密码）。",
                   "Telemic's driver needs to be installed or repaired (asks for an administrator password)."))
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
            Text(reason).font(.caption).foregroundStyle(.secondary)
            HStack {
                Button(L("安装驱动", "Install driver")) { model.installDriver() }.disabled(model.driverBusy)
                if model.driverBusy { ProgressView().controlSize(.small) }
            }
            if let err = model.driverError { Text(err).font(.caption).foregroundStyle(.red) }
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.orange.opacity(0.15)))
    }
}

/// A one-line warning with an optional fix button.
struct Notice: View {
    let icon: String
    let text: String
    var button: String? = nil
    var action: () -> Void = {}

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: icon).foregroundStyle(.orange)
            Text(text).font(.caption).fixedSize(horizontal: false, vertical: true)
            Spacer()
            if let button { Button(button, action: action).controlSize(.small) }
        }
        .padding(8)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.orange.opacity(0.12)))
    }
}

struct PendingCard: View {
    @Environment(AppModel.self) private var model
    let peer: ReceiverEngine.PeerView

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(L("\(peer.displayName) 请求连接", "\(peer.displayName) wants to connect")).font(.callout.weight(.medium))
            if !peer.client.isEmpty {
                Text(peer.client).font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Button(L("允许", "Allow")) { model.decide(peer.id, approve: true) }.keyboardShortcut(.defaultAction)
                Button(L("拒绝", "Deny")) { model.decide(peer.id, approve: false) }
            }
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.accentColor.opacity(0.12)))
    }
}

/// One approved sender. Single choice: the one being listened to has the checkmark, the
/// level meter and (on hover, or while muted) its volume; the others show an online dot.
struct PeerRow: View {
    @Environment(AppModel.self) private var model
    let peer: ReceiverEngine.PeerView
    @State private var hovering = false

    /// The one being listened to, or waited for while it's offline: it keeps its meter line
    /// either way, so the row doesn't change height when that sender comes and goes.
    private var selected: Bool { model.receiver.selected == peer.id }

    /// Selected: a light fill. A row you can click shows a lighter one on hover.
    private var rowFill: Double {
        if selected { return 0.08 }
        return peer.online && hovering ? 0.05 : 0
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                Image(systemName: "checkmark")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.accentColor)
                    .opacity(selected ? 1 : 0)
                    .frame(width: 14)
                Text(peer.displayName).lineLimit(1)
                if !selected, let note = peer.version.note(ours: AppModel.version) {
                    Image(systemName: "arrow.triangle.2.circlepath")
                        .font(.caption2).foregroundStyle(.orange)
                        .help(note)
                }
                Spacer(minLength: 4)
                if selected {
                    // Always laid out, only hidden: showing it on hover must not move the name.
                    // (All of this line's controls are 16 pt or less, inside its fixed height.)
                    let visible = hovering || peer.muted
                    VolumeControl(peer: peer, showSlider: hovering)
                        .opacity(visible ? 1 : 0)
                        .allowsHitTesting(visible)
                } else {
                    Circle()
                        .fill(peer.online ? Color.green : Color.secondary.opacity(0.6))
                        .frame(width: 7, height: 7)
                }
            }
            // The name line has the same height and padding whether selected or not, so the
            // name stays put; selecting only adds the lines below it.
            .frame(height: 18)
            if selected {
                PeerMeter(id: peer.id, active: peer.online && !peer.muted).padding(.leading, 20)
                    .transition(.opacity)
                if let note = peer.version.note(ours: AppModel.version) {
                    VersionBadge(note: note).padding(.leading, 20)
                        .transition(.opacity)
                }
            }
        }
        .foregroundStyle(peer.online ? Color.primary : Color.secondary)
        .padding(.vertical, 6)
        .padding(.horizontal, 8)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.primary.opacity(rowFill)))
        // The row grows and shrinks as one piece, its contents moving with it.
        .geometryGroup()
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .onTapGesture { if peer.online, !selected { model.select(peer.id) } }
        .help(peer.online && !selected ? L("点击收听这一台", "Click to listen to this one") : "")
        .contextMenu { SenderContextMenu(peer: peer) }
    }
}

/// Speaker (click to mute this sender) and a short volume slider.
struct VolumeControl: View {
    @Environment(AppModel.self) private var model
    let peer: ReceiverEngine.PeerView
    let showSlider: Bool
    @State private var dragging: Double?

    var body: some View {
        HStack(spacing: 4) {
            Button {
                // Animated: the icon swaps and the slider's knob slides to 0 (or back).
                withAnimation(PanelAnimation.curve) { model.setMuted(peer.id, !peer.muted) }
            } label: {
                SwapSymbol(peer.muted ? "speaker.slash.fill" : "speaker.wave.2.fill",
                           among: ["speaker.wave.2.fill", "speaker.slash.fill"])
                    .foregroundStyle(.secondary)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(peer.muted ? L("取消静音", "Unmute") : L("静音", "Mute"))
            Slider(value: Binding(get: { dragging ?? (peer.muted ? 0 : Double(peer.gain)) },
                                  set: { v in
                                      dragging = v
                                      if peer.muted { model.setMuted(peer.id, false) }
                                      model.setGain(peer.id, Float(v))
                                  }),
                   in: 0...2,
                   onEditingChanged: { editing in if !editing { dragging = nil } })
                .controlSize(.mini)
                .frame(width: 64)
                .opacity(showSlider ? (peer.muted ? 0.5 : 1) : 0)
                .allowsHitTesting(showSlider)
                .help(L("音量", "Volume"))
        }
    }
}

struct SenderContextMenu: View {
    @Environment(AppModel.self) private var model
    let peer: ReceiverEngine.PeerView

    var body: some View {
        Button(L("重命名…", "Rename…")) { model.rename(peer) }
        Divider()
        if !peer.client.isEmpty { Text(L("客户端：\(peer.client)", "Client: \(peer.client)")) }
        if peer.alias != nil { Text(L("原名：\(peer.name)", "Own name: \(peer.name)")) }
        Divider()
        Button(L("移除并撤销授权", "Remove and revoke")) { model.forget(peer.id) }
    }
}

// MARK: - Sender

struct SenderView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if model.sender.target == nil {
                ReceiverPicker()
            } else {
                if model.senderConnected, model.sender.micDenied {
                    Notice(icon: "mic.slash.fill",
                           text: L("没有麦克风权限", "No microphone access"),
                           button: L("打开设置", "Open Settings")) { model.openMicrophoneSettings() }
                }
                if let w = model.sender.warning { Notice(icon: "exclamationmark.triangle.fill", text: w) }
                if model.senderConnected { ConnectedSection() }
            }
        }
    }
}

struct ConnectedSection: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            MicRow()
            SenderMeter(on: model.sender.sending, active: model.sender.link == .active)
            if let note = model.sender.receiverVersion.note(ours: AppModel.version) {
                HStack(spacing: 4) {
                    VersionBadge(note: note)
                    Text(L("· 本机 \(AppModel.version)", "· this Mac \(AppModel.version)"))
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// 「麦克风」, the input device, and the on/off switch on the right.
struct MicRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(spacing: 8) {
            Text(L("麦克风", "Microphone"))
            Picker("", selection: Binding(get: { model.sender.inputUID ?? "" },
                                          set: { model.setInput($0.isEmpty ? nil : $0) })) {
                Text(L("系统默认", "System default")).tag("")
                ForEach(model.inputs, id: \.uid) { Text($0.name).tag($0.uid) }
            }
            .labelsHidden()
            .pickerStyle(.menu)
            .frame(maxWidth: .infinity)
            Button {
                model.setSending(!model.sender.sending)
            } label: {
                Image(systemName: model.sender.sending ? "mic.fill" : "mic.slash")
                    .font(.system(size: 14))
                    .contentTransition(PanelAnimation.symbolSwap)
                    .frame(width: 26, height: 22)
                    .foregroundStyle(model.sender.sending ? Color.accentColor : Color.secondary)
                    .background(RoundedRectangle(cornerRadius: 6)
                        .fill(model.sender.sending ? Color.accentColor.opacity(0.15) : Color.primary.opacity(0.06)))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .animation(PanelAnimation.curve, value: model.sender.sending)
            .help(model.sender.sending ? L("关闭麦克风", "Turn microphone off") : L("打开麦克风", "Turn microphone on"))
        }
        // Devices may have been plugged in or out since the panel was last open.
        .onAppear { model.refreshInputs() }
    }
}

struct ReceiverPicker: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let name = model.sender.deniedBy {
                Notice(icon: "xmark.octagon.fill", text: L("\(name) 拒绝了连接请求", "\(name) declined the request"))
            }
            if !model.sender.saved.isEmpty {
                TitledSection(L("最近连接", "Recent")) {
                    ForEach(model.sender.saved) { s in
                        ReceiverButton(name: s.name, target: s.target) { model.removeSaved(s.addr) }
                    }
                } trailing: {
                    Button(L("清除记录", "Clear")) { model.clearSaved() }
                        .buttonStyle(.plain).font(.caption).foregroundStyle(.secondary)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(L("粘贴接收端的配对链接（或 TLS 域名地址）：",
                       "Paste the receiver's pairing link (or a TLS domain address):"))
                    .font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    TextField("https://send.telemic.app/#…", text: Bindable(model).manualAddress)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { model.connectManual() }
                    Button(L("连接", "Connect")) { model.connectManual() }
                }
                if model.manualError {
                    Text(L("链接或地址格式不对", "That pairing link or address doesn't look right"))
                        .font(.caption).foregroundStyle(.red)
                }
            }
        }
    }
}

struct TitledSection<Content: View, Trailing: View>: View {
    let title: String
    let content: Content
    let trailing: Trailing

    init(_ title: String, @ViewBuilder content: () -> Content, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.content = content()
        self.trailing = trailing()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title).font(.caption).foregroundStyle(.secondary)
                Spacer()
                trailing
            }
            content
        }
    }
}

/// A receiver to connect to. Recent ones show x on hover to remove them from the list.
struct ReceiverButton: View {
    @Environment(AppModel.self) private var model
    let name: String
    let target: PairingTarget
    var onRemove: (() -> Void)? = nil
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 6) {
            Button {
                model.connect(target)
            } label: {
                HStack {
                    Text(name)
                    Spacer()
                    Text(target.host).font(.caption).foregroundStyle(.secondary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if let onRemove {
                // Always laid out, only hidden, so the address doesn't slide over on hover.
                Button(action: onRemove) {
                    Image(systemName: "xmark").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                        .frame(width: 12, height: 12)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .opacity(hovering ? 1 : 0)
                .allowsHitTesting(hovering)
                .help(L("从列表移除", "Remove from list"))
            }
        }
        .padding(.vertical, 5)
        .padding(.horizontal, 8)
        .background(RoundedRectangle(cornerRadius: 6).fill(Color.primary.opacity(hovering ? 0.08 : 0.05)))
        .onHover { hovering = $0 }
    }
}

// MARK: - Symbol swap

/// An SF Symbol that changes with the system's replace effect. It takes the size of the
/// largest symbol it can show (symbols differ in width and height), so a swap never moves
/// anything around it.
struct SwapSymbol: View {
    let name: String
    let all: [String]

    init(_ name: String, among all: [String]) {
        self.name = name
        self.all = all
    }

    var body: some View {
        ZStack {
            ForEach(all, id: \.self) { Image(systemName: $0).hidden() }
            Image(systemName: name).contentTransition(PanelAnimation.symbolSwap)
        }
        .animation(PanelAnimation.curve, value: name)
    }
}

// MARK: - Live meters
//
// These are the only views that read `model.live` (10 updates a second while the panel is
// on screen, none while it's closed), so they're the only ones redrawn that often.
// Everything else, the menu bar icon and menus included, redraws on real events.

struct PeerMeter: View {
    @Environment(AppModel.self) private var model
    let id: String
    let active: Bool

    var body: some View {
        LevelBar(level: model.live.receiver.levels[id] ?? 0, active: active)
        if let left = model.live.receiver.loss[id]?.residual, left > 0.02 {
            Text(L(String(format: "声音断续：补偿后仍丢失 %.0f%%", left * 100),
                   String(format: "Choppy audio: %.0f%% still lost after recovery", left * 100)))
                .font(.caption2).foregroundStyle(.orange)
        }
    }
}

struct SenderMeter: View {
    @Environment(AppModel.self) private var model
    let on: Bool
    let active: Bool

    var body: some View {
        LevelBar(level: on ? model.live.sender.level : 0, active: active)
    }
}

struct MenuBarLabel: View {
    let model: AppModel

    var body: some View {
        Image(nsImage: MenuBarIcon.image(model.menuIcon))
    }
}

/// The menu bar silhouettes from `Contents/Resources/MenuBar`, as template images so
/// macOS tints them for light and dark menu bars.
enum MenuBarIcon {
    private static var cache: [String: NSImage] = [:]

    static func image(_ name: String) -> NSImage {
        if let image = cache[name] { return image }
        // name.png is 1x, name@2x.png is 2x; both go into one image sized in points.
        let reps = ["", "@2x"].compactMap { suffix in
            Bundle.main.url(forResource: name + suffix, withExtension: "png", subdirectory: "MenuBar")
                .flatMap { NSImageRep(contentsOf: $0) }
        }
        let image: NSImage
        if let base = reps.first {
            let size = NSSize(width: base.pixelsWide, height: base.pixelsHigh)
            image = NSImage(size: size)
            for rep in reps { rep.size = size; image.addRepresentation(rep) }
        } else {
            image = NSImage(systemSymbolName: "mic", accessibilityDescription: nil)!
        }
        image.isTemplate = true
        image.accessibilityDescription = "Telemic"
        cache[name] = image
        return image
    }
}

// MARK: - Shared

struct LevelBar: View {
    let level: Float
    var active = true

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.08))
                Capsule().fill(active ? (level > 0.85 ? Color.orange : Color.green) : Color.secondary.opacity(0.5))
                    .frame(width: g.size.width * CGFloat(level))
            }
        }
        .frame(height: 4)
        .animation(.linear(duration: 0.1), value: level)
    }
}

/// Shown next to the other Mac when its Telemic version differs from ours.
struct VersionBadge: View {
    let note: String
    var body: some View {
        Label(note, systemImage: "arrow.triangle.2.circlepath")
            .font(.caption2)
            .lineLimit(1)
            .foregroundStyle(.orange)
            .help(L("两台 Mac 的 Telemic 版本不同，建议都更新到最新版", "The two Macs run different Telemic versions; update both to the latest"))
    }
}
