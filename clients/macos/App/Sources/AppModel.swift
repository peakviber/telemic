import AppKit
import CoreAudio
import Observation
import ServiceManagement
import SwiftUI

enum Role: String { case send, receive }

/// Meters and stats that change ~10× a second, kept apart from the rest of the state so
/// it's clear what changes constantly. Observation tracks whole properties (a struct counts
/// as one), so only views that read these redraw on every tick: the level bars and nothing
/// else. Anything that changes rarely (like `AppModel.hearingAudio`) must not live in here.
@MainActor @Observable
final class LiveStore {
    var receiver = ReceiverEngine.Live()
    var sender = SenderEngine.Live()
}

@MainActor @Observable
final class AppModel {
    private(set) var role: Role?
    /// The role the 发送 | 接收 control shows while its confirmation alert is up.
    private(set) var switchingTo: Role?
    var receiver = ReceiverEngine.Snapshot()
    var sender = SenderEngine.Snapshot()
    var driver: DriverManager.Status = .notInstalled
    var driverBusy = false
    var driverError: String?
    var openAtLogin = SMAppService.mainApp.status == .enabled
    var loginError: String?
    var inputs: [(uid: String, name: String)] = []
    var copied = false
    var diagnosticsCopied = false
    var telemicIsDefault = false
    var manualAddress = ""
    var manualError = false
    /// Audio is arriving from the sender being listened to. The menu bar icon follows it, so it
    /// is its own property, set only when it flips, apart from the meters in `live`.
    private(set) var hearingAudio = false

    let live = LiveStore()
    /// Whether the menu bar panel is on screen. MenuBarExtra only hides the panel when it
    /// closes, so its views stay alive; the engines send meters only while it's visible.
    @ObservationIgnored private var panelVisible = false
    @ObservationIgnored private var receiverEngine: ReceiverEngine?
    @ObservationIgnored private var senderEngine: SenderEngine?
    private let notifier = PendingNotifier()

    init() {
        role = UserDefaults.standard.string(forKey: "role").flatMap(Role.init(rawValue:))
        refreshDefaultInput()
        // Keyboard shortcuts were removed in 0.8 (the receiver end captures the keyboard anyway).
        ["shortcut.1", "shortcut.2"].forEach { UserDefaults.standard.removeObject(forKey: $0) }
        // Follow changes made in System Settings or by other apps.
        var addr = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultInputDevice,
                                              mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, .main) { [weak self] _, _ in
            self?.refreshDefaultInput()
        }
        notifier.onDecision = { [weak self] id, ok in self?.decide(id, approve: ok) }
        notifier.onOpen = { [weak self] in self?.openPanel() }
        // A second copy of Telemic asks this one to show its panel, then quits.
        DistributedNotificationCenter.default().addObserver(forName: SingleInstance.showPanel, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.openPanel() }
        }
        Log.info("Telemic \(Self.version) started, role \(role?.rawValue ?? "none")")
        activate()
        Updates.shared.start()
    }

    static var version: String { AppVersion.current }

    // MARK: Role

    func choose(_ r: Role?) {
        guard r != role else { return }
        role = r
        UserDefaults.standard.set(r?.rawValue, forKey: "role")
        Log.info("role \(r?.rawValue ?? "none")")
        activate()
    }

    private func activate() {
        // Stopping takes a moment (the audio engine, sockets), so it happens off the main
        // thread and the panel switches at once. The new engine never needs the old one's
        // port: switching always goes between a sender and a receiver.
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
            // Callbacks hop to the main queue; ignore any that arrive after this engine was replaced.
            e.onUpdate = { [weak self, weak e] s in if let self, self.receiverEngine === e { self.apply(s) } }
            e.onLive = { [weak self, weak e] l in
                if let self, self.receiverEngine === e, self.live.receiver != l { self.live.receiver = l }
            }
            e.onHearing = { [weak self, weak e] on in
                if let self, self.receiverEngine === e { self.hearingAudio = on }
            }
            e.onPending = { [weak self, weak e] id, name, fp in
                if let self, self.receiverEngine === e { self.notifier.post(id: id, name: name, fingerprint: fp) }
            }
            e.setMetersWanted(panelVisible)
            receiverEngine = e
            // Start from this engine's state (its remembered senders, offline), not what the
            // last receiving session left behind.
            receiver = e.currentSnapshot
            // After a quick receive → send → receive, the old receiver may still hold the port.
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
            // Start from this engine's state, not what the last sending session left behind.
            sender = e.currentSnapshot
            // Through the model like any click, so the engine's action count matches ours.
            if sender.target == nil { discover() }
        case nil:
            break
        }
    }

    // MARK: Instant feedback
    //
    // A click changes the panel right away (optimistically) and then tells the engine, which
    // works on its own queue and answers with a snapshot. Snapshots taken before the engine
    // saw the click would briefly undo it, so they're dropped (for at most a second). The
    // engine counts its user actions and the app counts what it sent, so every engine user
    // action must go through onReceiver / onSender, or the counts drift apart.

    private let stopping = DispatchGroup()     // engines still shutting down in the background
    @ObservationIgnored private var receiverSent = 0
    @ObservationIgnored private var receiverSentAt = Date.distantPast
    @ObservationIgnored private var senderSent = 0
    @ObservationIgnored private var senderSentAt = Date.distantPast

    private func apply(_ s: ReceiverEngine.Snapshot) {
        if s.actions < receiverSent, Date().timeIntervalSince(receiverSentAt) < 1 { return }
        guard receiver != s else { return }
        // The list changing shape on its own (a sender picked automatically, coming online,
        // a new request) animates like a click does.
        func shape(_ x: ReceiverEngine.Snapshot) -> [String] {
            ["\(x.selected?.uuidString ?? "-")"] + x.peers.map { "\($0.id)|\($0.online)|\($0.approval?.rawValue ?? "?")" }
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

    private static func editPeer(_ s: inout ReceiverEngine.Snapshot, _ id: UUID, _ edit: (inout ReceiverEngine.PeerView) -> Void) {
        if let i = s.peers.firstIndex(where: { $0.id == id }) { edit(&s.peers[i]) }
    }

    // MARK: Receiver

    var receiverAddress: String {
        let host = Tailnet.ownIPv4() ?? Tailnet.lanIPv4() ?? "127.0.0.1"
        return "\(host):\(receiver.port)"
    }

    var receiverAddressKind: String {
        Tailnet.ownIPv4() != nil ? "Tailnet" : (Tailnet.lanIPv4() != nil ? L("局域网", "LAN") : L("本机", "this Mac"))
    }

    func copyAddress() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(receiverAddress, forType: .string)
        copied = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.copied = false }
    }

    func decide(_ id: UUID, approve: Bool) {
        onReceiver(animated: true, { s in
            if approve {
                Self.editPeer(&s, id) { $0.approval = .approved }
                if s.selected == nil, !s.stopped { s.selected = id }
            } else {
                s.peers.removeAll { $0.id == id }
            }
        }) { $0.decide(id, approve: approve) }
    }

    func forget(_ id: UUID) {
        onReceiver(animated: true, { s in
            s.peers.removeAll { $0.id == id }
            if s.selected == id { s.selected = nil }
        }) { $0.forget(id) }
    }

    func select(_ id: UUID) {
        onReceiver(animated: true, { s in
            s.selected = id
            s.stopped = false
            for i in s.peers.indices { s.peers[i].audible = s.peers[i].id == id && s.peers[i].approval == .approved }
        }) { $0.select(id) }
    }

    func stopReceiving() {
        onReceiver(animated: true, { s in
            s.selected = nil
            s.stopped = true
            for i in s.peers.indices { s.peers[i].audible = false }
        }) { $0.stopReceiving() }
    }

    func setMuted(_ id: UUID, _ on: Bool) {
        onReceiver({ Self.editPeer(&$0, id) { $0.muted = on } }) { $0.setMuted(id, on) }
    }

    func setGain(_ id: UUID, _ g: Float) {
        onReceiver({ Self.editPeer(&$0, id) { $0.gain = abs(g - 1) < 0.01 ? 1 : max(0, min(2, g)) } }) { $0.setGain(id, g) }
    }

    func setTailnetOnly(_ on: Bool) {
        onReceiver({ $0.tailnetOnly = on }) { $0.setTailnetOnly(on) }
    }

    /// Asks for a new name in a small dialog; an empty name goes back to the sender's own.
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
                s.peers.sort { $0.displayName.localizedStandardCompare($1.displayName) == .orderedAscending }   // as the engine does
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

    /// The notice goes away at once; Core Audio's answer (it can take a moment) confirms it.
    func makeTelemicDefault() {
        telemicIsDefault = true
        DispatchQueue.global(qos: .userInitiated).async {
            AudioDevices.setDefaultInput(uid: AudioDevices.telemicUID)
            DispatchQueue.main.async { self.refreshDefaultInput() }
        }
    }

    // MARK: Sender

    func connectManual() {
        guard let e = Endpoint.parse(manualAddress) else { manualError = true; return }
        manualError = false
        manualAddress = ""
        connect(e)
    }

    func connect(_ e: Endpoint) {
        onSender({ s in
            s.target = e
            s.receiverName = s.saved.first { $0.endpoint == e }?.name ?? s.discovered.first { $0.endpoint == e }?.name
            s.receiverVersion = .unknown
            s.fingerprint = nil
            s.link = .connecting
            s.hadContact = false
            s.deniedBy = nil
            s.warning = nil
        }) { $0.setTarget(e) }
    }

    /// Back to the picker, which starts a fresh search.
    func disconnect() {
        onSender({ s in
            s.target = nil
            s.receiverName = nil
            s.link = .noTarget
            s.hadContact = false
            s.deniedBy = nil
            s.warning = nil
        }) { $0.setTarget(nil) }
        discover()
    }

    func setSending(_ on: Bool) { onSender({ $0.sending = on }) { $0.setSending(on) } }
    func discover() { onSender({ $0.discovering = true; $0.discovered = [] }) { $0.discover() } }
    func trustNewKey() { onSender({ $0.link = .connecting }) { $0.trustNewKey() } }
    func removeSaved(_ e: Endpoint) { onSender({ $0.saved.removeAll { $0.endpoint == e } }) { $0.removeSaved(e) } }
    func clearSaved() { onSender({ $0.saved.removeAll() }) { $0.clearSaved() } }
    func setInput(_ uid: String?) { onSender({ $0.inputUID = uid }) { $0.setInput(uid: uid) } }
    /// Core Audio can be slow to list devices (Bluetooth), so read them off the main thread
    /// and keep showing the current list until the new one is ready.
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
        // Built from numbers: operatingSystemVersionString is localized.
        let v = ProcessInfo.processInfo.operatingSystemVersion
        lines.append("Telemic \(Self.version) · macOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion) · \(Identity.name)")
        lines.append("role: \(role?.rawValue ?? "none")")
        lines.append("tailnet ip: \(Tailnet.ownIPv4() ?? "-") · lan ip: \(Tailnet.lanIPv4() ?? "-")")
        lines.append("device fingerprint: \(Crypto.fingerprint(Identity.publicKey))")
        switch role {
        case .receive:
            lines.append("driver: \(driver) · default input is Telemic: \(telemicIsDefault)")
            lines.append("listening: \(receiver.listening) on \(receiver.port) · error: \(receiver.error ?? "-") · stopped: \(receiver.stopped) · tailnet only: \(receiver.tailnetOnly)")
            for p in receiver.peers {
                let l = live.receiver.loss[p.id]
                let loss = l.map { String(format: "%.1f%%", $0.network * 100) } ?? "-"
                let left = l.map { String(format: "%.1f%%", $0.residual * 100) } ?? "-"
                let buffer = live.receiver.bufferMs[p.id].map { "\($0)ms" } ?? "-"
                lines.append("  sender \(p.displayName) [\(p.fingerprint)] \(p.endpoint) approval=\(p.approval?.rawValue ?? "pending") online=\(p.online) audible=\(p.audible) muted=\(p.muted) gain=\(p.gain) buffer=\(buffer) loss=\(loss)→\(left)")
            }
        case .send:
            lines.append("target: \(sender.target?.description ?? "-") (\(sender.receiverName ?? "-")) link=\(sender.link) rtt=\(live.sender.rttMs.map { "\($0)ms" } ?? "-")")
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

    /// Opened, closed, or covered (display asleep): meters flow only while someone can see them.
    func setPanelVisible(_ on: Bool) {
        guard on != panelVisible else { return }
        panelVisible = on
        receiverEngine?.setMetersWanted(on)
        senderEngine?.setMetersWanted(on)
    }

    var driverReady: Bool { if case .ready = driver { return true } else { return false } }
    var approvedPeers: [ReceiverEngine.PeerView] { receiver.peers.filter { $0.approval == .approved } }
    var pendingPeers: [ReceiverEngine.PeerView] { receiver.peers.filter { $0.approval == nil && $0.online } }

    /// The receiver's name for the panel title (falls back to its address).
    var targetName: String { sender.receiverName ?? sender.target?.host ?? "" }

    /// The panel title: what this Mac is doing, in a few words.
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
            case .keyChanged: return L("\(targetName) 的密钥变了", "\(targetName)'s key changed")
            case .active, .standby: return L("已连接", "Connected to")
            }
        }
    }

    /// The small line under the title, when there's something to add.
    var statusSubtitle: String? {
        guard role == .send, sender.target != nil else { return nil }
        switch sender.link {
        case .pending: return L("等待对方点「允许」", "Waiting for them to click Allow")
        case .connecting where sender.hadContact: return L("\(targetName) 没有回应，正在重试", "\(targetName) isn't answering, retrying")
        case .standby: return L("对方在听另一台 Mac", "They're listening to another Mac")
        default: return nil
        }
    }

    /// Everything that changes the panel's layout (what's shown, and so its height). MenuView
    /// animates whenever it changes, so content and window height move together. Meters,
    /// hover and typing aren't in it: those stay instant.
    var layoutKey: String {
        var k = [role?.rawValue ?? "-", statusTitle, statusSubtitle ?? "-", loginError ?? "-"]
        switch role {
        case .receive:
            k += ["\(driver)", "\(driverBusy)", driverError ?? "-", receiver.error ?? "-", "\(telemicIsDefault)",
                  receiver.selected?.uuidString ?? "-"]
            k += receiver.peers.map { "\($0.id)|\($0.online)|\($0.approval?.rawValue ?? "?")|\($0.version)" }
        case .send:
            k += [sender.target?.description ?? "-", "\(sender.link)", sender.deniedBy ?? "-", "\(sender.discovering)",
                  sender.warning ?? "-", "\(sender.micDenied)", "\(manualError)", "\(sender.receiverVersion)"]
            k += sender.discovered.map(\.id) + sender.saved.map(\.id)
        case nil:
            break
        }
        return k.joined(separator: "\u{1F}")
    }

    /// The title is a menu of receivers only while connected.
    var senderConnected: Bool { role == .send && (sender.link == .active || sender.link == .standby) }

    /// Is the receiver actually listening to someone right now?
    var receiving: Bool {
        role == .receive && driverReady && approvedPeers.contains { $0.id == receiver.selected && $0.online }
    }

    /// The 发送 | 接收 control. Switching away only asks first when it would cut off live audio.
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
        // The control shows the new role while asking; on Cancel it goes back.
        switchingTo = r
        NSApp.activate()
        let confirmed = alert.runModal() == .alertFirstButtonReturn
        switchingTo = nil
        if confirmed { choose(r) }
    }

    /// Opens the menu bar panel, as if the icon were clicked. MenuBarExtra has no API for
    /// this, so find our status item's button and click it.
    func openPanel() {
        // Already open: clicking the icon again would close it.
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

    /// The checkmark flips at once; registering with launchd happens off the main thread and
    /// the real status (or an error) follows.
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

    /// Menu bar icon: a resource name in `MenuBar/` (drawn by brand/make-assets.swift).
    /// Reads only state that changes on real events, never the meters.
    var menuIcon: String {
        switch role {
        case nil: return "setup"
        case .send:
            if sender.target == nil { return "send-off" }
            switch sender.link {
            case .connecting, .keyChanged, .noTarget: return "warning"
            case .pending, .standby: return sender.sending ? "send-standby" : "send-off"
            case .active: return sender.sending ? "send-on" : "send-off"
            }
        case .receive:
            if receiver.error != nil { return "warning" }
            if case .ready = driver {} else { return "warning" }
            if receiver.peers.contains(where: { $0.approval == nil && $0.online }) { return "receive-ask" }
            return hearingAudio ? "receive-on" : "receive-idle"
        }
    }
}
