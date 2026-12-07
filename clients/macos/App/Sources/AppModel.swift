import AppKit
import CoreAudio
import Observation
import ServiceManagement
import SwiftUI

enum Role: String { case send, receive }

/// Meters and stats that change ~10x a second, kept apart from the rest of the state so
/// only views that read these redraw on every tick.
@MainActor @Observable
final class LiveStore {
    var receiver = ReceiverEngine.Live()
    var sender = SenderEngine.Live()
}

@MainActor @Observable
final class AppModel {
    private(set) var role: Role?
    private(set) var switchingTo: Role?
    var receiver = ReceiverEngine.Snapshot()
    var sender = SenderEngine.Snapshot()
    var driver: DriverManager.Status = .notInstalled
    var driverBusy = false
    var driverError: String?
    var openAtLogin = SMAppService.mainApp.status == .enabled
    var loginError: String?
    var inputs: [(uid: String, name: String)] = []
    var copiedLink = false
    var diagnosticsCopied = false
    var telemicIsDefault = false
    var manualAddress = ""
    var manualError = false
    var showQR = false
    var selectedPairingAddr: String?
    var v2NoticePending = ProtocolV2Migration.noticePending
    private(set) var hearingAudio = false

    let live = LiveStore()
    @ObservationIgnored private var panelVisible = false
    @ObservationIgnored private var receiverEngine: ReceiverEngine?
    @ObservationIgnored private var senderEngine: SenderEngine?
    private let notifier = PendingNotifier()

    init() {
        role = UserDefaults.standard.string(forKey: "role").flatMap(Role.init(rawValue:))
        refreshDefaultInput()
        var addr = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultInputDevice,
                                              mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, .main) { [weak self] _, _ in
            self?.refreshDefaultInput()
        }
        notifier.onDecision = { [weak self] id, ok in self?.decide(id, approve: ok) }
        notifier.onOpen = { [weak self] in self?.openPanel() }
        DistributedNotificationCenter.default().addObserver(forName: SingleInstance.showPanel, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.openPanel() }
        }
        Log.info("Telemic \(Self.version) started, role \(role?.rawValue ?? "none")")
        activate()
        Updates.shared.start()
    }

    static var version: String { AppVersion.current }

    func dismissV2Notice() {
        v2NoticePending = false
        ProtocolV2Migration.dismissNotice()
    }

    // MARK: Role

    func choose(_ r: Role?) {
        guard r != role else { return }
        role = r
        UserDefaults.standard.set(r?.rawValue, forKey: "role")
        Log.info("role \(r?.rawValue ?? "none")")
        activate()
    }

    private func activate() {
        let oldReceiver = receiverEngine, oldSender = senderEngine
        receiverEngine = nil; senderEngine = nil
        if oldReceiver != nil || oldSender != nil {
            stopping.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                oldReceiver?.stop(); oldSender?.stop()
                self.stopping.leave()
            }
        }
        receiverSent = 0; senderSent = 0
        hearingAudio = false
        switch role {
        case .receive:
            refreshDriver()
            let e = ReceiverEngine()
            e.onUpdate = { [weak self, weak e] s in if let self, self.receiverEngine === e { self.apply(s) } }
            e.onLive = { [weak self, weak e] l in
                if let self, self.receiverEngine === e, self.live.receiver != l { self.live.receiver = l }
            }
            e.onHearing = { [weak self, weak e] on in
                if let self, self.receiverEngine === e { self.hearingAudio = on }
            }
            e.onPending = { [weak self, weak e] id, name, client in
                if let self, self.receiverEngine === e { self.notifier.post(id: id, name: name, detail: client) }
            }
            e.setMetersWanted(panelVisible)
            receiverEngine = e
            receiver = e.currentSnapshot
            stopping.notify(queue: .main) { [weak self] in
                if let self, self.receiverEngine === e { e.start() }
            }
        case .send:
            inputs = AudioDevices.inputs()
            let e = SenderEngine()
            e.onUpdate = { [weak self, weak e] s in if let self, self.senderEngine === e { self.apply(s) } }
            e.onLive = { [weak self, weak e] l in
                if let self, self.senderEngine === e, self.live.sender != l { self.live.sender = l }
            }
            e.setMetersWanted(panelVisible)
            e.start()
            senderEngine = e
            sender = e.currentSnapshot
        case nil:
            break
        }
    }

    // MARK: Instant feedback

    private let stopping = DispatchGroup()
    @ObservationIgnored private var receiverSent = 0
    @ObservationIgnored private var receiverSentAt = Date.distantPast
    @ObservationIgnored private var senderSent = 0
    @ObservationIgnored private var senderSentAt = Date.distantPast

    private func apply(_ s: ReceiverEngine.Snapshot) {
        if s.actions < receiverSent, Date().timeIntervalSince(receiverSentAt) < 1 { return }
        guard receiver != s else { return }
        func shape(_ x: ReceiverEngine.Snapshot) -> [String] {
            ["\(x.selected ?? "-")", x.primaryPairingURL ?? "-"]
                + x.peers.map { "\($0.id)|\($0.online)|\($0.approved)" }
        }
        if shape(receiver) != shape(s) {
            withAnimation(PanelAnimation.curve) { receiver = s }
        } else {
            receiver = s
        }
    }

    private func apply(_ s: SenderEngine.Snapshot) {
        if s.actions < senderSent, Date().timeIntervalSince(senderSentAt) < 1 { return }
        if sender != s { sender = s }
    }

    private func onReceiver(animated: Bool = false, _ edit: (inout ReceiverEngine.Snapshot) -> Void, _ send: (ReceiverEngine) -> Void) {
        guard let e = receiverEngine else { return }
        receiverSent += 1
        receiverSentAt = Date()
        if animated {
            withAnimation(PanelAnimation.curve) { edit(&receiver) }
        } else {
            edit(&receiver)
        }
        send(e)
    }

    private func onSender(_ edit: (inout SenderEngine.Snapshot) -> Void, _ send: (SenderEngine) -> Void) {
        guard let e = senderEngine else { return }
        senderSent += 1
        senderSentAt = Date()
        edit(&sender)
        send(e)
    }

    private static func editPeer(_ s: inout ReceiverEngine.Snapshot, _ id: String, _ edit: (inout ReceiverEngine.PeerView) -> Void) {
        if let i = s.peers.firstIndex(where: { $0.id == id }) { edit(&s.peers[i]) }
    }

    // MARK: Receiver

    struct PairingOption: Identifiable, Equatable {
        let id: String
        let label: String
        let url: String
        let addr: String
    }

    var pairingOptions: [PairingOption] {
        let all: [PairingOption] = receiver.pairingURLs.compactMap { url in
            guard let target = PairingTarget.parse(url) else { return nil }
            let host = target.host
            let isTailnet = host.hasPrefix("100.") || host.lowercased().hasPrefix("fd7a:115c:")
            let isLoopback = host == "127.0.0.1" || host == "::1" || host == "localhost"
            let label = isTailnet ? "Tailnet" : (isLoopback ? "Local" : "LAN")
            return PairingOption(id: url, label: label, url: url, addr: target.addr)
        }
        let nonLoopback = all.filter { $0.label != "Local" }
        return nonLoopback.isEmpty ? all : nonLoopback
    }

    var selectedPairingOption: PairingOption? {
        let opts = pairingOptions
        guard !opts.isEmpty else { return nil }
        if let addr = selectedPairingAddr, let match = opts.first(where: { $0.addr == addr }) {
            return match
        }
        return opts.first
    }

    var activePairingURL: String? { selectedPairingOption?.url ?? receiver.primaryPairingURL }

    var receiverAddress: String {
        selectedPairingOption?.addr ?? "\(Tailnet.ownIPv4() ?? Tailnet.lanIPv4() ?? "127.0.0.1"):\(receiver.port)"
    }

    func copyPairingLink() {
        guard let url = activePairingURL else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(url, forType: .string)
        copiedLink = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.copiedLink = false }
    }

    func decide(_ id: String, approve: Bool) {
        onReceiver(animated: true, { s in
            if approve {
                Self.editPeer(&s, id) { $0.approved = true }
                if s.selected == nil, !s.stopped { s.selected = id }
            } else {
                s.peers.removeAll { $0.id == id }
            }
        }) { $0.decide(id, approve: approve) }
    }

    func forget(_ id: String) {
        onReceiver(animated: true, { s in
            s.peers.removeAll { $0.id == id }
            if s.selected == id { s.selected = nil }
        }) { $0.forget(id) }
    }

    func select(_ id: String) {
        onReceiver(animated: true, { s in
            s.selected = id
            s.stopped = false
            for i in s.peers.indices { s.peers[i].audible = s.peers[i].id == id && s.peers[i].approved }
        }) { $0.select(id) }
    }

    func stopReceiving() {
        onReceiver(animated: true, { s in
            s.selected = nil
            s.stopped = true
            for i in s.peers.indices { s.peers[i].audible = false }
        }) { $0.stopReceiving() }
    }

    func setMuted(_ id: String, _ on: Bool) {
        onReceiver({ Self.editPeer(&$0, id) { $0.muted = on } }) { $0.setMuted(id, on) }
    }

    func setGain(_ id: String, _ g: Float) {
        onReceiver({ Self.editPeer(&$0, id) { $0.gain = abs(g - 1) < 0.01 ? 1 : max(0, min(2, g)) } }) { $0.setGain(id, g) }
    }

    func rename(_ peer: ReceiverEngine.PeerView) {
        let alert = NSAlert()
        alert.messageText = L("重命名「\(peer.name)」", "Rename “\(peer.name)”")
        alert.informativeText = L("只在这台 Mac 上显示。留空则恢复原名。", "Only shown on this Mac. Leave empty to use its own name.")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 240, height: 24))
        field.stringValue = peer.alias ?? ""
        field.placeholderString = peer.name
        alert.accessoryView = field
        alert.addButton(withTitle: L("保存", "Save"))
        alert.addButton(withTitle: L("取消", "Cancel"))
        NSApp.activate()
        alert.window.initialFirstResponder = field
        if alert.runModal() == .alertFirstButtonReturn {
            let name = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            onReceiver({ s in
                Self.editPeer(&s, peer.id) { $0.alias = name.isEmpty ? nil : name }
                s.peers.sort { $0.displayName.localizedStandardCompare($1.displayName) == .orderedAscending }
            }) { $0.rename(peer.id, to: name) }
        }
    }

    func refreshDriver() { driver = DriverManager.status() }
    func installDriver() { runDriverTask(DriverManager.install) }
    func uninstallDriver() { runDriverTask(DriverManager.uninstall) }

    private func runDriverTask(_ task: @escaping () -> String?) {
        driverBusy = true
        driverError = nil
        DispatchQueue.global(qos: .userInitiated).async {
            let err = task()
            DispatchQueue.main.async {
                self.driverBusy = false
                self.driverError = err
                Log.info("driver task finished: \(err ?? "ok")")
                self.refreshDriver()
                self.refreshDefaultInput()
            }
        }
    }

    func refreshDefaultInput() {
        telemicIsDefault = AudioDevices.defaultInputUID() == AudioDevices.telemicUID
    }

    func makeTelemicDefault() {
        telemicIsDefault = true
        DispatchQueue.global(qos: .userInitiated).async {
            AudioDevices.setDefaultInput(uid: AudioDevices.telemicUID)
            DispatchQueue.main.async { self.refreshDefaultInput() }
        }
    }

    // MARK: Sender

    func connectManual() {
        guard let target = PairingTarget.parse(manualAddress) else {
            manualError = true
            return
        }
        manualError = false
        manualAddress = ""
        connect(target)
    }

    func connect(_ t: PairingTarget) {
        onSender({ s in
            s.target = t
            s.receiverName = t.name ?? s.saved.first { $0.addr == t.addr }?.name
            s.receiverVersion = .unknown
            s.link = .connecting
            s.hadContact = false
            s.deniedBy = nil
            s.warning = nil
        }) { $0.setTarget(t) }
    }

    func disconnect() {
        onSender({ s in
            s.target = nil
            s.receiverName = nil
            s.link = .noTarget
            s.hadContact = false
            s.deniedBy = nil
            s.warning = nil
        }) { $0.setTarget(nil) }
    }

    func setSending(_ on: Bool) { onSender({ $0.sending = on }) { $0.setSending(on) } }
    func removeSaved(_ addr: String) { onSender({ $0.saved.removeAll { $0.addr == addr } }) { $0.removeSaved(addr) } }
    func clearSaved() { onSender({ $0.saved.removeAll() }) { $0.clearSaved() } }
    func setInput(_ uid: String?) { onSender({ $0.inputUID = uid }) { $0.setInput(uid: uid) } }

    func refreshInputs() {
        DispatchQueue.global(qos: .userInitiated).async {
            let list = AudioDevices.inputs()
            DispatchQueue.main.async {
                if self.inputs.map({ "\($0.uid)|\($0.name)" }) != list.map({ "\($0.uid)|\($0.name)" }) { self.inputs = list }
            }
        }
    }

    // MARK: Diagnostics

    func copyDiagnostics() {
        var lines: [String] = []
        let v = ProcessInfo.processInfo.operatingSystemVersion
        lines.append("Telemic \(Self.version) (Protocol v2) · macOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion) · \(Identity.name)")
        lines.append("role: \(role?.rawValue ?? "none") · deviceID: \(Identity.deviceID)")
        lines.append("tailnet ip: \(Tailnet.ownIPv4() ?? "-") · lan ip: \(Tailnet.lanIPv4() ?? "-")")
        switch role {
        case .receive:
            lines.append("driver: \(driver) · default input is Telemic: \(telemicIsDefault)")
            lines.append("listening: \(receiver.listening) on UDP \(receiver.port) · error: \(receiver.error ?? "-") · stopped: \(receiver.stopped) · urls: \(receiver.pairingURLs.count)")
            for p in receiver.peers {
                let l = live.receiver.loss[p.id]
                let loss = l.map { String(format: "%.1f%%", $0.network * 100) } ?? "-"
                let left = l.map { String(format: "%.1f%%", $0.residual * 100) } ?? "-"
                let buffer = live.receiver.bufferMs[p.id].map { "\($0)ms" } ?? "-"
                let rtt = live.receiver.rttMs[p.id].map { "\($0)ms" } ?? "-"
                lines.append("  sender \(p.displayName) [\(p.client)] approved=\(p.approved) online=\(p.online) audible=\(p.audible) muted=\(p.muted) gain=\(p.gain) buf=\(buffer) rtt=\(rtt) loss=\(loss)→\(left)")
            }
        case .send:
            lines.append("target: \(sender.target?.addr ?? "-") (\(sender.receiverName ?? "-")) link=\(sender.link) rtt=\(live.sender.rttMs.map { "\($0)ms" } ?? "-")")
            lines.append("mic on: \(sender.sending) · input: \(sender.inputUID ?? "default") · mic denied: \(sender.micDenied)")
            lines.append("warning: \(sender.warning ?? "-")")
        case nil:
            break
        }
        lines.append("--- recent log ---")
        lines += Log.recent()
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(lines.joined(separator: "\n"), forType: .string)
        diagnosticsCopied = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.diagnosticsCopied = false }
    }

    // MARK: Panel

    func setPanelVisible(_ on: Bool) {
        guard on != panelVisible else { return }
        panelVisible = on
        receiverEngine?.setMetersWanted(on)
        senderEngine?.setMetersWanted(on)
    }

    var driverReady: Bool { if case .ready = driver { return true } else { return false } }
    var approvedPeers: [ReceiverEngine.PeerView] { receiver.peers.filter(\.approved) }
    var pendingPeers: [ReceiverEngine.PeerView] { receiver.peers.filter { !$0.approved && $0.online } }

    var targetName: String { sender.receiverName ?? sender.target?.host ?? "" }

    var statusTitle: String {
        switch role {
        case nil:
            return L("设置 Telemic", "Set up Telemic")
        case .receive:
            guard driverReady else { return L("需要设置", "Setup needed") }
            if receiving { return L("正在接收", "Receiving") }
            if approvedPeers.contains(where: \.online) { return L("选择发送端", "Choose a sender") }
            return L("等待发送端", "Waiting for a sender")
        case .send:
            guard sender.target != nil else { return L("选择接收端", "Choose a receiver") }
            switch sender.link {
            case .connecting, .pending, .noTarget: return L("正在连接 \(targetName)…", "Connecting to \(targetName)…")
            case .active, .standby: return L("已连接", "Connected to")
            }
        }
    }

    var statusSubtitle: String? {
        guard role == .send, sender.target != nil else { return nil }
        switch sender.link {
        case .pending: return L("等待对方点「允许」", "Waiting for them to click Allow")
        case .connecting where sender.hadContact: return L("\(targetName) 没有回应，正在重试", "\(targetName) isn't answering, retrying")
        case .standby: return L("对方在听另一台设备", "They're listening to another device")
        default: return nil
        }
    }

    var layoutKey: String {
        var k = [role?.rawValue ?? "-", statusTitle, statusSubtitle ?? "-", loginError ?? "-", "\(v2NoticePending)"]
        switch role {
        case .receive:
            k += ["\(driver)", "\(driverBusy)", driverError ?? "-", receiver.error ?? "-", "\(telemicIsDefault)",
                  receiver.selected ?? "-", "\(showQR)", selectedPairingAddr ?? "-", activePairingURL ?? "-"]
            k += receiver.peers.map { "\($0.id)|\($0.online)|\($0.approved)|\($0.version)" }
        case .send:
            k += [sender.target?.addr ?? "-", "\(sender.link)", sender.deniedBy ?? "-",
                  sender.warning ?? "-", "\(sender.micDenied)", "\(manualError)", "\(sender.receiverVersion)"]
            k += sender.saved.map(\.id)
        case nil:
            break
        }
        return k.joined(separator: "\u{1F}")
    }

    var senderConnected: Bool { role == .send && (sender.link == .active || sender.link == .standby) }

    var receiving: Bool {
        role == .receive && driverReady && approvedPeers.contains { $0.id == receiver.selected && $0.online }
    }

    func requestSwitch(to r: Role) {
        guard r != role else { return }
        let inUse: Bool
        switch role {
        case .send: inUse = senderConnected && sender.sending
        case .receive: inUse = receiving
        case nil: inUse = false
        }
        guard inUse else { choose(r); return }
        let alert = NSAlert()
        if r == .send {
            alert.messageText = L("把这台 Mac 切换为发送端？", "Switch this Mac to Sender?")
            alert.informativeText = L("接收会停止，连到这台 Mac 的发送端将听不到。", "Receiving stops; senders connected to this Mac won't be heard.")
        } else {
            alert.messageText = L("把这台 Mac 切换为接收端？", "Switch this Mac to Receiver?")
            alert.informativeText = L("这台 Mac 会停止发送麦克风。", "This Mac stops sending its microphone.")
        }
        alert.addButton(withTitle: L("切换", "Switch"))
        alert.addButton(withTitle: L("取消", "Cancel"))
        switchingTo = r
        NSApp.activate()
        let confirmed = alert.runModal() == .alertFirstButtonReturn
        switchingTo = nil
        if confirmed { choose(r) }
    }

    func openPanel() {
        if PanelWindow.current?.isVisible == true { return }
        NSApp.activate()
        for w in NSApp.windows where w.className.contains("NSStatusBarWindow") {
            if w.isVisible, let button = findStatusButton(in: w.contentView) {
                button.performClick(nil)
                return
            }
        }
    }

    private func findStatusButton(in view: NSView?) -> NSStatusBarButton? {
        guard let view else { return nil }
        if let b = view as? NSStatusBarButton { return b }
        for v in view.subviews { if let b = findStatusButton(in: v) { return b } }
        return nil
    }

    func openMicrophoneSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: App

    func setOpenAtLogin(_ on: Bool) {
        openAtLogin = on
        loginError = nil
        DispatchQueue.global(qos: .userInitiated).async {
            var err: String?
            do {
                if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            } catch {
                err = error.localizedDescription
            }
            let enabled = SMAppService.mainApp.status == .enabled
            DispatchQueue.main.async {
                self.loginError = err
                self.openAtLogin = enabled
            }
        }
    }

    func quit() {
        receiverEngine?.stop()
        senderEngine?.stop()
        NSApp.terminate(nil)
    }

    var menuIcon: String {
        switch role {
        case nil: return "setup"
        case .send:
            if sender.target == nil { return "send-off" }
            switch sender.link {
            case .connecting, .noTarget: return "warning"
            case .pending, .standby: return sender.sending ? "send-standby" : "send-off"
            case .active: return sender.sending ? "send-on" : "send-off"
            }
        case .receive:
            if receiver.error != nil { return "warning" }
            if case .ready = driver {} else { return "warning" }
            if receiver.peers.contains(where: { !$0.approved && $0.online }) { return "receive-ask" }
            return hearingAudio ? "receive-on" : "receive-idle"
        }
    }
}
