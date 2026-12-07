import AppKit
import AVFoundation
import CryptoKit
import Foundation
import Network

/// Client side: captures a microphone, encrypts Opus frames, and sends them to one receiver.
final class SenderEngine: @unchecked Sendable {   // state lives on `q`
    enum Link: Equatable {
        case noTarget
        case connecting          // no answer yet
        case pending             // receiver's user hasn't approved us
        case active              // being heard
        case standby             // approved, receiver is listening to another Mac
        case keyChanged          // receiver's key differs from the one we trusted
    }

    struct Discovered: Identifiable, Hashable {
        var endpoint: Endpoint
        var name: String
        var id: String { endpoint.description }
    }

    struct Saved: Identifiable, Hashable, Codable {
        var endpoint: Endpoint
        var name: String
        var id: String { endpoint.description }
    }

    struct Snapshot: Equatable {
        var target: Endpoint?
        var receiverName: String?
        var receiverVersion: Wire.PeerVersion = .unknown
        var fingerprint: String?
        var link: Link = .noTarget
        var hadContact = false       // this session got an answer before (so "connecting" means "retrying")
        var deniedBy: String?        // the receiver that just turned us down (shown once on the picker)
        var actions = 0              // user actions handled so far (the app drops snapshots older than its last one)
        var sending = false          // microphone switch on
        var warning: String?
        var micDenied = false
        var inputUID: String?
        var discovered: [Discovered] = []
        var discovering = false
        var saved: [Saved] = []
    }

    /// Fast-changing numbers (10 updates a second), kept apart from `Snapshot` so views
    /// holding menus aren't rebuilt by every meter tick.
    struct Live: Equatable {
        var level: Float = 0
        var rttMs: Int?
    }

    var onUpdate: ((Snapshot) -> Void)?
    var onLive: ((Live) -> Void)?

    private let q = DispatchQueue(label: "telemic.sender", qos: .userInteractive)
    private let socket = UDPSocket()
    private var target: Endpoint?
    private var targetAddr: sockaddr_in?
    private var salt = Crypto.randomSalt()
    private var key: SymmetricKey?
    private var receiverKey: Data?
    private var receiverName: String?
    private var receiverVersion: String?
    private var statuses = 0
    private var link: Link = .noTarget
    private var lastStatus = Date.distantPast
    private var lastResolve = Date.distantPast
    private var rttMs: Int?
    private var seq: UInt64 = 0
    private var history: [Data] = []           // previous Opus frames, newest first
    private static let redundancy = 2
    /// Self-test hook: fraction of audio packets to drop on purpose.
    var dropRate = 0.0
    private let encoder = OpusEncoder()
    private var pending: [Float] = []
    private var peak: Float = 0
    private var warning: String?
    private var deniedBy: String?
    private var micDenied = false
    private var discovered: [String: Discovered] = [:]
    private var discovering = false
    private var heartbeat: DispatchSourceTimer?
    private var ui: DispatchSourceTimer?
    private var pathMonitor: NWPathMonitor?
    private var pathSignature: String?
    private var wakeObserver: NSObjectProtocol?

    private var engine: AVAudioEngine?
    private var converter: AVAudioConverter?
    private var switchOn = false
    private var lastCaptureRestart = Date.distantPast
    private var configObserver: NSObjectProtocol?

    // Persisted settings.
    private var inputUID: String?
    private var saved: [Saved]
    /// Receiver public keys we trust, by endpoint (trust on first use).
    private var pins: [String: String]

    private var wantsCapture: Bool { switchOn }

    init() {
        let d = UserDefaults.standard
        pins = d.dictionary(forKey: "sender.pins") as? [String: String] ?? [:]
        inputUID = d.string(forKey: "sender.inputUID")
        switchOn = d.bool(forKey: "sender.sending")
        d.removeObject(forKey: "sender.voiceProcessing")      // voice enhancement was removed in 0.8
        saved = (d.data(forKey: "sender.saved")).flatMap { try? JSONDecoder().decode([Saved].self, from: $0) } ?? []
        if let t = d.string(forKey: "sender.target").flatMap(Endpoint.parse) { setTargetLocked(t) }
    }

    func start() {
        socket.startReceiving { [weak self] data, from in self?.q.async { self?.handle(data, from) } }
        q.async { [self] in
            let hb = DispatchSource.makeTimerSource(queue: q)
            hb.schedule(deadline: .now(), repeating: .seconds(1))
            hb.setEventHandler { [weak self] in self?.tick() }
            hb.resume()
            heartbeat = hb
            let u = DispatchSource.makeTimerSource(queue: q)
            u.schedule(deadline: .now(), repeating: .milliseconds(100))
            u.setEventHandler { [weak self] in self?.publish() }
            u.resume()
            ui = u
            if wantsCapture { startCapture() }

            // Network changes (Wi-Fi switch, VPN up/down): resolve again and say hello right away.
            // The monitor also fires on routine route refreshes (seen every ~10 min with VPNs),
            // so only react when the status or the set of interfaces really changed.
            let m = NWPathMonitor()
            m.pathUpdateHandler = { [weak self] path in
                let signature = "\(path.status)|" + path.availableInterfaces.map(\.name).sorted().joined(separator: ",")
                self?.q.async {
                    guard let self else { return }
                    defer { self.pathSignature = signature }
                    guard let previous = self.pathSignature, previous != signature else { return }
                    self.reconnectNow(reason: "network changed")
                }
            }
            m.start(queue: q)
            pathMonitor = m
        }
        // After sleep the audio engine and the route may be stale.
        wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: nil) { [weak self] _ in
            self?.q.async {
                guard let self else { return }
                self.reconnectNow(reason: "woke from sleep")
                if self.wantsCapture { self.stopCapture(); self.startCapture() }
            }
        }
    }

    func stop() {
        if let o = wakeObserver { NSWorkspace.shared.notificationCenter.removeObserver(o); wakeObserver = nil }
        q.sync {
            onUpdate = nil; onLive = nil
            pathMonitor?.cancel(); pathMonitor = nil
            heartbeat?.cancel(); heartbeat = nil
            ui?.cancel(); ui = nil
            stopCapture()
            socket.close()
        }
    }

    // MARK: User actions

    private var actions = 0

    /// Runs a user action on the engine queue, then publishes right away instead of on the
    /// next 100 ms tick, and counts it so the app can tell which snapshots already include it.
    private func userAction(_ body: @escaping () -> Void) {
        q.async { [self] in
            body()
            actions += 1
            publish(meters: false)
        }
    }

    func setTarget(_ e: Endpoint?) {
        userAction { [self] in
            deniedBy = nil
            setTargetLocked(e)
            UserDefaults.standard.set(e?.description, forKey: "sender.target")
            Log.info("target \(e?.description ?? "none")")
            tick()
        }
    }

    func setSending(_ on: Bool) {
        userAction { [self] in
            switchOn = on
            UserDefaults.standard.set(on, forKey: "sender.sending")
            updateCapture()
        }
    }

    func setInput(uid: String?) {
        userAction { [self] in
            inputUID = uid
            UserDefaults.standard.set(uid, forKey: "sender.inputUID")
            if engine != nil { stopCapture(); startCapture() }
        }
    }

    func removeSaved(_ e: Endpoint) {
        userAction { [self] in
            saved.removeAll { $0.endpoint == e }
            saveSaved()
        }
    }

    func clearSaved() {
        userAction { [self] in
            saved.removeAll()
            saveSaved()
        }
    }

    /// The receiver's key changed (reinstalled, or someone else answering). Accept the new one.
    func trustNewKey() {
        userAction { [self] in
            guard let t = target else { return }
            pins[t.description] = nil
            UserDefaults.standard.set(pins, forKey: "sender.pins")
            receiverKey = nil
            key = nil
            link = .connecting
            Log.info("trusting new receiver key for \(t)")
            tick()
        }
    }

    /// Looks for receivers on the Tailnet and the local network, on every port a receiver may use.
    func discover() {
        userAction { [self] in
            discovering = true
            discovered.removeAll()
            // Asking Tailscale for its peers can take a moment (it may run the CLI), so do it
            // off the engine queue: connecting or switching the mic shouldn't wait for it.
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let hosts = Tailnet.peers().filter { $0.online && $0.os == "macOS" }.map(\.ip) + ["255.255.255.255"]
                self?.q.async {
                    guard let self else { return }
                    for host in hosts {
                        for port in Wire.receiverPorts {
                            if let a = Endpoint(host: host, port: port).resolve() { self.socket.send(Wire.discover(), to: a) }
                        }
                    }
                    self.q.asyncAfter(deadline: .now() + 2) { [weak self] in self?.discovering = false }
                }
            }
        }
    }

    // MARK: Network

    private func setTargetLocked(_ e: Endpoint?) {
        target = e
        targetAddr = nil
        warning = nil
        salt = Crypto.randomSalt()     // new session
        key = nil
        receiverKey = nil
        // Until it answers, call it by the name we already know (same as the app shows).
        receiverName = e.flatMap { t in saved.first { $0.endpoint == t }?.name ?? discovered[t.description]?.name }
        receiverVersion = nil
        statuses = 0
        rttMs = nil
        seq = 0
        history.removeAll()
        lastStatus = .distantPast
        link = e == nil ? .noTarget : .connecting
    }

    private func reconnectNow(reason: String) {
        guard target != nil else { return }
        Log.info("reconnect: \(reason)")
        targetAddr = nil
        tick()
    }

    private func tick() {
        guard let t = target else { return }
        let silent = Date().timeIntervalSince(lastStatus) > 3
        // While we get no answer, look the name up again every 5 s (address may have changed).
        if targetAddr == nil || (silent && Date().timeIntervalSince(lastResolve) > 5) {
            lastResolve = Date()
            guard let a = t.resolve() else {
                warning = L("无法解析 \(t.host)", "Can't resolve \(t.host)")
                return
            }
            warning = Endpoint.isFakeProxyIP(a)
                ? L("\(t.host) 被代理解析成了 \(Endpoint(a).host)，请改用 Tailnet IP（100.x.x.x）",
                    "A proxy resolved \(t.host) to \(Endpoint(a).host); use the Tailnet IP (100.x.x.x) instead")
                : nil
            targetAddr = a
        }
        let hello = Wire.Hello(senderID: Identity.deviceID, publicKey: Identity.publicKey, salt: salt, name: Identity.name)
        socket.send(hello.encode(), to: targetAddr!)
        // Always, not just until we know theirs: a receiver that restarted (or was updated)
        // has forgotten ours, and would otherwise label us "older version".
        socket.send(Wire.version(id: Identity.deviceID, AppVersion.current), to: targetAddr!)
        socket.send(Wire.ping(DispatchTime.now().uptimeNanoseconds), to: targetAddr!)
        if silent, link != .keyChanged, link != .connecting {
            link = .connecting
            rttMs = nil
            Log.info("lost contact with \(t)")
        }
        // The audio engine sometimes stops on its own (device unplugged, sleep): restart it.
        if wantsCapture, let e = engine, !e.isRunning, Date().timeIntervalSince(lastCaptureRestart) > 5 {
            Log.info("audio engine stopped, restarting")
            stopCapture()
            startCapture()
        }
    }

    private func handle(_ data: Data, _ from: sockaddr_in) {
        switch Wire.kind(of: data) {
        case .status:
            guard let s = Wire.Status(data), let t = target, let a = targetAddr,
                  from.sin_addr.s_addr == a.sin_addr.s_addr, from.sin_port == a.sin_port else { return }
            let b64 = s.publicKey.base64EncodedString()
            if let pinned = pins[t.description], pinned != b64 {
                if link != .keyChanged { Log.info("receiver key changed for \(t)") }
                link = .keyChanged
                key = nil
                return
            }
            if pins[t.description] == nil {
                pins[t.description] = b64
                UserDefaults.standard.set(pins, forKey: "sender.pins")
            }
            if receiverKey != s.publicKey {
                receiverKey = s.publicKey
                key = Crypto.sessionKey(peerPublicKey: s.publicKey, salt: salt)
            }
            if receiverName != s.name || !saved.contains(where: { $0.endpoint == t }) {
                saved.removeAll { $0.endpoint == t }
                saved.insert(Saved(endpoint: t, name: s.name), at: 0)
                saveSaved()
            }
            receiverName = s.name
            statuses += 1
            lastStatus = Date()
            let newLink: Link
            switch s.state {
            case .pending: newLink = .pending
            case .active: newLink = .active
            case .standby: newLink = .standby
            case .denied:
                // Turned down this time: stop asking and go back to the picker with a note.
                Log.info("denied by \(t)")
                deniedBy = s.name
                setTargetLocked(nil)
                UserDefaults.standard.set(nil as String?, forKey: "sender.target")
                return
            }
            if newLink != link { Log.info("link \(t): \(newLink)") }
            link = newLink
        case .pong:
            guard let sent = Wire.pongNanos(data) else { return }
            let now = DispatchTime.now().uptimeNanoseconds
            if now > sent { rttMs = Int((now - sent) / 1_000_000) }
        case .version:
            guard let v = Wire.parseVersion(data), let a = targetAddr,
                  from.sin_addr.s_addr == a.sin_addr.s_addr, from.sin_port == a.sin_port else { return }
            receiverVersion = v.version
        case .announce:
            guard let a = Wire.Announce(data) else { return }
            let e = Endpoint(from)
            discovered[e.description] = Discovered(endpoint: e, name: a.name)
        default: break
        }
    }

    private func saveSaved() {
        UserDefaults.standard.set(try? JSONEncoder().encode(saved), forKey: "sender.saved")
    }

    // MARK: Capture

    private func updateCapture() {
        if wantsCapture { startCapture() } else { stopCapture() }
    }

    private func startCapture() {
        guard engine == nil else { return }
        lastCaptureRestart = Date()
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                self?.q.async {
                    guard let self else { return }
                    self.micDenied = !granted
                    if granted, self.wantsCapture { self.startCapture() }
                }
            }
            return
        case .denied, .restricted:
            micDenied = true
            return
        default:
            micDenied = false
        }

        _ = startEngine()
    }

    /// Returns true when the engine is running.
    private func startEngine() -> Bool {
        let e = AVAudioEngine()
        let input = e.inputNode
        if let uid = inputUID, let dev = AudioDevices.deviceID(uid: uid), let unit = input.audioUnit {
            var id = dev
            AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0,
                                 &id, UInt32(MemoryLayout<AudioObjectID>.size))
        }
        let hw = input.inputFormat(forBus: 0)
        guard hw.channelCount > 0, hw.sampleRate > 0, let conv = AVAudioConverter(from: hw, to: Audio.pcmFormat) else {
            warning = L("找不到可用的麦克风", "No usable microphone found")
            return false
        }
        if hw.channelCount > 1 { conv.channelMap = [0] }
        converter = conv

        input.installTap(onBus: 0, bufferSize: 1024, format: hw) { [weak self] buffer, _ in
            guard let self, let conv = self.converter else { return }
            let cap = AVAudioFrameCount(Double(buffer.frameLength) * Audio.sampleRate / hw.sampleRate) + 64
            guard let out = AVAudioPCMBuffer(pcmFormat: Audio.pcmFormat, frameCapacity: cap) else { return }
            var fed = false
            var error: NSError?
            conv.convert(to: out, error: &error) { _, status in
                if fed { status.pointee = .noDataNow; return nil }
                fed = true
                status.pointee = .haveData
                return buffer
            }
            guard error == nil, out.frameLength > 0 else { return }
            let samples = Array(UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength)))
            self.q.async { self.push(samples) }
        }

        do {
            try e.start()
        } catch {
            input.removeTap(onBus: 0)
            converter = nil
            warning = L("无法启动麦克风：", "Can't start the microphone: ") + error.localizedDescription
            Log.info("engine start failed: \(error)")
            return false
        }
        engine = e
        warning = nil
        Log.info("capture started (\(hw.sampleRate) Hz, \(hw.channelCount) ch)")
        configObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: e, queue: nil) { [weak self] _ in
            // Device added/removed or format changed: rebuild the chain.
            self?.q.async {
                guard let self, self.wantsCapture else { return }
                Log.info("audio configuration changed, restarting capture")
                self.stopCapture()
                self.startCapture()
            }
        }
        return true
    }

    private func stopCapture() {
        if let o = configObserver { NotificationCenter.default.removeObserver(o); configObserver = nil }
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        converter = nil
        pending.removeAll()
        history.removeAll()      // after a pause, old frames are no longer adjacent
        peak = 0
    }

    /// Feeds 48 kHz mono samples; sends each full 20 ms frame. Also used by the self-test.
    func push(_ samples: [Float]) {
        dispatchPrecondition(condition: .onQueue(q))
        samples.withUnsafeBufferPointer { peak = max(peak, Audio.peak($0)) }
        pending.append(contentsOf: samples)
        let size = Int(Audio.frameSize)
        while pending.count >= size {
            defer { pending.removeFirst(size) }
            guard link == .active, let key, let addr = targetAddr, let encoder else { continue }
            guard let opus = pending.withUnsafeBufferPointer({ encoder.encode(UnsafeBufferPointer(rebasing: $0[0..<size])) })
            else { continue }
            seq += 1
            // Newest frame first, then up to two previous ones for loss recovery.
            let frames = [opus] + history
            history = Array(frames.prefix(Self.redundancy))
            guard let sealed = Crypto.seal(Wire.packFrames(frames), key: key, senderID: Identity.deviceID, seq: seq)
            else { continue }
            if dropRate > 0, Double.random(in: 0..<1) < dropRate { continue }     // self-test only
            socket.send(Wire.Audio(senderID: Identity.deviceID, seq: seq, sealed: sealed).encode(), to: addr)
        }
    }

    /// Self-test hook: push samples from outside the engine queue.
    func pushAsync(_ samples: [Float]) { q.async { self.push(samples) } }
    var currentLink: Link { q.sync { link } }
    var currentRTT: Int? { q.sync { rttMs } }

    // MARK: Publishing

    /// Whether anyone shows the meter (the app's panel is on screen). While nobody does,
    /// `onLive` isn't called at all.
    private var metersWanted = true
    // What the app was last sent: it only hears about changes.
    private var lastSnapshot: Snapshot?
    private var lastLive: Live?

    /// The app turns the meter on while its panel is on screen and off when it closes, so a
    /// closed panel costs the main thread nothing. Turning it on sends the current one at once.
    func setMetersWanted(_ on: Bool) {
        q.async { [self] in
            guard on != metersWanted else { return }
            metersWanted = on
            lastLive = nil
            if on, ui != nil { publish() }
        }
    }

    /// Runs every 100 ms, and right after user actions. Sends the app only what changed since
    /// the last time, so with nothing going on (or only the meter while nobody shows it) the
    /// main thread isn't woken at all.
    /// `meters: false` (right after a user action) leaves the level peak alone, so it keeps
    /// its usual 100 ms window.
    private func publish(meters: Bool = true) {
        let s = snapshot()
        let snapshotChanged = s != lastSnapshot
        lastSnapshot = s

        var live: Live?
        if meters {
            let l = Live(level: Audio.meter(peak), rttMs: link == .connecting ? nil : rttMs)
            peak = 0
            if metersWanted, l != lastLive { live = l; lastLive = l }
        }

        guard snapshotChanged || live != nil else { return }
        let cb = onUpdate, liveCb = onLive
        DispatchQueue.main.async {
            if snapshotChanged { cb?(s) }
            if let live { liveCb?(live) }
        }
    }

    /// The state right now, for the app to start from when it switches to sending.
    var currentSnapshot: Snapshot { q.sync { snapshot() } }

    private func snapshot() -> Snapshot {
        var s = Snapshot()
        s.target = target
        s.receiverName = receiverName
        s.receiverVersion = receiverVersion.map { .known($0) } ?? (statuses >= 3 ? .legacy : .unknown)
        s.fingerprint = receiverKey.map(Crypto.fingerprint)
        s.link = link
        s.hadContact = statuses > 0
        s.deniedBy = deniedBy
        s.actions = actions
        s.sending = switchOn
        s.warning = warning
        s.micDenied = micDenied
        s.inputUID = inputUID
        s.discovered = discovered.values.sorted { $0.name < $1.name }
        s.discovering = discovering
        s.saved = saved
        return s
    }
}
