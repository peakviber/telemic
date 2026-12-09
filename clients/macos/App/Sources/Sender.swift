import AppKit
import AVFoundation
import CoreAudio
import Foundation
import Network

/// Client side: captures a microphone via AVAudioEngine and streams 48 kHz mono PCM
/// through `telemic-core`'s Protocol v2 WebTransport sender (Opus + redundancy + QUIC).
final class SenderEngine: @unchecked Sendable {   // state lives on `q`
    enum Link: Equatable {
        case noTarget
        case connecting
        case pending             // receiver's user hasn't approved us
        case active              // being heard
        case standby             // approved, receiver is listening to another sender
    }

    struct Saved: Identifiable, Hashable, Codable {
        var addr: String
        var name: String
        var deviceToken: String?
        var certHash: [UInt8]?
        var certHashes: [[UInt8]]?
        var certHashesValidUntil: Int64?
        var id: String { addr }

        var target: PairingTarget {
            PairingTarget(
                addr: addr,
                token: nil,
                deviceToken: deviceToken,
                certHash: certHash,
                certHashes: certHashes,
                certHashesValidUntil: certHashesValidUntil,
                name: name
            )
        }
    }

    struct Snapshot: Equatable {
        var target: PairingTarget?
        var receiverName: String?
        var receiverVersion: PeerVersion = .unknown
        var link: Link = .noTarget
        var hadContact = false
        var deniedBy: String?
        var actions = 0
        var sending = false
        var warning: String?
        var micDenied = false
        var inputUID: String?
        var saved: [Saved] = []
    }

    /// Fast-changing numbers (10 updates a second), kept apart from `Snapshot`.
    struct Live: Equatable {
        var level: Float = 0
        var rttMs: Int?
    }

    var onUpdate: ((Snapshot) -> Void)?
    var onLive: ((Live) -> Void)?

    // MARK: Core FFI JSON models

    private struct CoreSenderConfig: Encodable {
        let addr: String
        let path: String
        let cert_hash: [UInt8]?
        let cert_hashes: [[UInt8]]
        let device_id: String
        let device_name: String
        let client: String
        let version: String
        let frame_ms: UInt8
    }

    private struct CoreSenderStatus: Decodable {
        let connected: Bool
        let link_state: String?
        let receiver_name: String?
        let receiver_version: String?
        let cert_hashes: [String]?
        let cert_hashes_valid_until: Int64?
        let device_token: String?
        let rtt_ms: Double?
        let sent_packets: UInt64
    }

    // MARK: State

    private let q = DispatchQueue(label: "telemic.sender", qos: .userInteractive)
    private let connectQueue = DispatchQueue(label: "telemic.sender.connect", qos: .userInitiated)
    private var handle: OpaquePointer?
    private var connectGen: UInt64 = 0
    private var connecting = false
    private var stopped = false
    private var lastConnectAttempt = Date.distantPast
    private var failedAttempts = 0

    private var target: PairingTarget?
    private var receiverName: String?
    private var receiverVersion: String?
    private var hadContact = false
    private var link: Link = .noTarget
    private var rttMs: Int?
    private var peak: Float = 0
    private var warning: String?
    private var deniedBy: String?
    private var micDenied = false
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

    private var actions = 0
    private var lastPublished: Snapshot?
    private var metersWanted = false

    private var wantsCapture: Bool { switchOn }

    init() {
        let d = UserDefaults.standard
        inputUID = d.string(forKey: "sender.inputUID")
        switchOn = d.bool(forKey: "sender.sending")
        saved = d.data(forKey: "sender.v2.saved").flatMap { try? JSONDecoder().decode([Saved].self, from: $0) } ?? []
        if let t = d.data(forKey: "sender.v2.target").flatMap({ try? JSONDecoder().decode(PairingTarget.self, from: $0) }) {
            setTargetLocked(t)
        }
    }

    deinit {
        if let h = handle {
            telemic_sender_disconnect_and_free(h)
            handle = nil
        }
    }

    var currentSnapshot: Snapshot { q.sync { buildSnapshot() } }
    var currentLink: Link { q.sync { link } }
    var currentRTT: Int? { q.sync { rttMs } }

    func setMetersWanted(_ on: Bool) {
        q.async { self.metersWanted = on }
    }

    func start() {
        q.async { [self] in
            stopped = false
            let hb = DispatchSource.makeTimerSource(queue: q)
            hb.schedule(deadline: .now(), repeating: .seconds(1))
            hb.setEventHandler { [weak self] in self?.heartbeatTick() }
            hb.resume()
            heartbeat = hb

            let u = DispatchSource.makeTimerSource(queue: q)
            u.schedule(deadline: .now(), repeating: .milliseconds(100))
            u.setEventHandler { [weak self] in self?.uiTick() }
            u.resume()
            ui = u

            if wantsCapture { startCapture() }
            if target != nil { beginConnect() }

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
        wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: nil
        ) { [weak self] _ in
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
            stopped = true
            onUpdate = nil; onLive = nil
            connectGen &+= 1
            connecting = false
            pathMonitor?.cancel(); pathMonitor = nil
            heartbeat?.cancel(); heartbeat = nil
            ui?.cancel(); ui = nil
            stopCapture()
            disconnectHandle()
        }
    }

    // MARK: User actions

    private func userAction(_ body: @escaping () -> Void) {
        q.async { [self] in
            body()
            actions += 1
            publish(meters: false)
        }
    }

    func setTarget(_ t: PairingTarget?) {
        userAction { [self] in
            deniedBy = nil
            disconnectHandle()
            setTargetLocked(t)
            saveTarget()
            Log.info("target \(t?.addr ?? "none")")
            if target != nil { beginConnect() }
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

    func removeSaved(_ addr: String) {
        userAction { [self] in
            saved.removeAll { $0.addr == addr }
            saveSaved()
        }
    }

    func clearSaved() {
        userAction { [self] in
            saved.removeAll()
            saveSaved()
        }
    }

    // MARK: Connection management

    private func setTargetLocked(_ raw: PairingTarget?) {
        var resolved = raw
        if var t = resolved, let existing = saved.first(where: { $0.addr == t.addr }) {
            if t.deviceToken == nil, t.token == nil { t.deviceToken = existing.deviceToken }
            if t.certHash == nil {
                t.certHash = existing.certHash
                t.certHashes = existing.certHashes ?? existing.certHash.map { [$0] }
                t.certHashesValidUntil = existing.certHashesValidUntil
            } else if let certHash = t.certHash {
                var existingHashes = existing.certHashes ?? []
                if existingHashes.contains(certHash) || existing.certHash == certHash {
                    if !existingHashes.contains(certHash) { existingHashes.append(certHash) }
                    t.certHashes = existingHashes
                    t.certHashesValidUntil = existing.certHashesValidUntil
                } else {
                    t.certHashes = [certHash]
                    t.certHashesValidUntil = nil
                }
            }
            if t.name == nil { t.name = existing.name }
            resolved = t
        }
        target = resolved
        warning = nil
        receiverName = resolved?.name ?? resolved.flatMap { t in saved.first(where: { $0.addr == t.addr })?.name }
        receiverVersion = nil
        hadContact = false
        rttMs = nil
        failedAttempts = 0
        link = resolved == nil ? .noTarget : .connecting
    }

    private func disconnectHandle() {
        connectGen &+= 1
        connecting = false
        if let h = handle {
            telemic_sender_disconnect_and_free(h)
            handle = nil
        }
    }

    private func reconnectNow(reason: String) {
        guard target != nil, !stopped else { return }
        Log.info("reconnect: \(reason)")
        disconnectHandle()
        link = .connecting
        rttMs = nil
        beginConnect()
    }

    private func beginConnect() {
        guard !stopped, handle == nil, !connecting, let t = target else { return }
        connecting = true
        lastConnectAttempt = Date()
        connectGen &+= 1
        let gen = connectGen

        let path: String
        if let dt = t.deviceToken, !dt.isEmpty {
            path = "/v2/d/\(dt)"
        } else if let tok = t.token, !tok.isEmpty {
            path = "/v2/t/\(tok)"
        } else {
            path = "/v2/pair"
        }

        let cfg = CoreSenderConfig(
            addr: t.addr,
            path: path,
            cert_hash: t.certHash,
            cert_hashes: (t.certHashes ?? []).filter { $0.count == 32 },
            device_id: Identity.deviceID,
            device_name: Identity.name,
            client: "macos",
            version: AppVersion.current,
            frame_ms: 10
        )
        guard let cfgData = try? JSONEncoder().encode(cfg),
              let cfgStr = String(data: cfgData, encoding: .utf8)
        else {
            connecting = false
            return
        }

        connectQueue.async { [weak self] in
            let ptr = cfgStr.withCString { telemic_sender_connect($0) }
            guard let self else {
                if let ptr { telemic_sender_disconnect_and_free(ptr) }
                return
            }
            self.q.async { [self] in
                guard !self.stopped, self.connectGen == gen else {
                    if let ptr { telemic_sender_disconnect_and_free(ptr) }
                    return
                }
                self.connecting = false
                if let ptr {
                    self.handle = ptr
                    self.failedAttempts = 0
                    self.warning = nil
                    Log.info("connected to \(t.addr) (\(path.prefix(6))…)")
                } else {
                    self.failedAttempts += 1
                    if let validUntil = t.certHashesValidUntil,
                       Date().timeIntervalSince1970 > Double(validUntil) {
                        self.warning = L(
                            "配对已过期，请重新粘贴接收端的配对链接。",
                            "Pairing expired. Paste the receiver's pairing link again."
                        )
                        self.target = nil
                        self.saveTarget()
                        self.link = .noTarget
                    } else if self.failedAttempts >= 2, t.certHash == nil {
                        self.warning = L("连接失败。如果接收端使用自签名证书，请粘贴它的配对链接。",
                                         "Connection failed. Paste the receiver's pairing link to connect.")
                    }
                    Log.info("connect failed for \(t.addr) (attempt \(self.failedAttempts))")
                }
                self.publish(meters: false)
            }
        }
    }

    private func heartbeatTick() {
        if target != nil, handle == nil, !connecting, Date().timeIntervalSince(lastConnectAttempt) >= 3 {
            beginConnect()
        }
        if wantsCapture, let e = engine, !e.isRunning, Date().timeIntervalSince(lastCaptureRestart) > 5 {
            Log.info("audio engine stopped, restarting")
            stopCapture()
            startCapture()
        }
    }

    private func uiTick() {
        pollCore()
        publish(meters: metersWanted)
    }

    private func pollCore() {
        guard let h = handle, let t = target,
              let json = CoreFFI.takeString(telemic_sender_status_json(h)),
              let data = json.data(using: .utf8),
              let st = try? JSONDecoder().decode(CoreSenderStatus.self, from: data)
        else { return }

        if let rtt = st.rtt_ms {
            rttMs = Int(rtt.rounded())
        }
        if let name = st.receiver_name, !name.isEmpty {
            receiverName = name
        }
        if let ver = st.receiver_version, !ver.isEmpty {
            receiverVersion = ver
        }

        var updatedTarget = t
        var targetChanged = false
        if let hashes = st.cert_hashes, !hashes.isEmpty {
            let decoded = hashes.compactMap { value -> [UInt8]? in
                guard let data = PairingTarget.decodeBase64URL(value), data.count == 32 else {
                    return nil
                }
                return Array(data)
            }
            if decoded.count == hashes.count, updatedTarget.certHashes != decoded {
                updatedTarget.certHashes = decoded
                updatedTarget.certHash = decoded.first
                targetChanged = true
            }
        }
        if let validUntil = st.cert_hashes_valid_until,
           updatedTarget.certHashesValidUntil != validUntil {
            updatedTarget.certHashesValidUntil = validUntil
            targetChanged = true
        }
        if let dt = st.device_token, !dt.isEmpty, updatedTarget.deviceToken != dt {
            updatedTarget.deviceToken = dt
            targetChanged = true
        }
        if let name = receiverName, updatedTarget.name != name {
            updatedTarget.name = name
            targetChanged = true
        }
        if targetChanged {
            target = updatedTarget
            saveTarget()
        }

        if let name = receiverName, st.link_state == "active" || st.link_state == "standby" {
            let entry = Saved(
                addr: t.addr,
                name: name,
                deviceToken: updatedTarget.deviceToken,
                certHash: updatedTarget.certHash,
                certHashes: updatedTarget.certHashes,
                certHashesValidUntil: updatedTarget.certHashesValidUntil
            )
            if saved.first != entry {
                saved.removeAll { $0.addr == t.addr }
                saved.insert(entry, at: 0)
                saveSaved()
            }
        }

        if let state = st.link_state {
            hadContact = true
            switch state {
            case "pending":
                link = .pending
            case "active":
                link = .active
            case "standby":
                link = .standby
            case "denied":
                Log.info("denied by \(t.addr)")
                deniedBy = receiverName ?? t.host
                disconnectHandle()
                setTargetLocked(nil)
                saveTarget()
                return
            default:
                break
            }
        }

        if !st.connected {
            Log.info("lost contact with \(t.addr)")
            disconnectHandle()
            link = .connecting
            rttMs = nil
        }
    }

    private func buildSnapshot() -> Snapshot {
        Snapshot(
            target: target,
            receiverName: receiverName,
            receiverVersion: receiverVersion.map(PeerVersion.known) ?? .unknown,
            link: link,
            hadContact: hadContact,
            deniedBy: deniedBy,
            actions: actions,
            sending: switchOn,
            warning: warning,
            micDenied: micDenied,
            inputUID: inputUID,
            saved: saved
        )
    }

    private func publish(meters: Bool = true) {
        let snap = buildSnapshot()
        if snap != lastPublished {
            lastPublished = snap
            let cb = onUpdate
            DispatchQueue.main.async { cb?(snap) }
        }
        let level = Audio.meter(peak)
        peak = 0
        guard meters else { return }
        let live = Live(level: level, rttMs: rttMs)
        let cb = onLive
        DispatchQueue.main.async { cb?(live) }
    }

    private func saveSaved() {
        UserDefaults.standard.set(try? JSONEncoder().encode(saved), forKey: "sender.v2.saved")
    }

    private func saveTarget() {
        if let t = target, let data = try? JSONEncoder().encode(t) {
            UserDefaults.standard.set(data, forKey: "sender.v2.target")
        } else {
            UserDefaults.standard.removeObject(forKey: "sender.v2.target")
        }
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
            forName: .AVAudioEngineConfigurationChange, object: e, queue: nil
        ) { [weak self] _ in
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
        peak = 0
    }

    /// Feeds 48 kHz mono float32 samples into `telemic-core`. Also used by `--selftest`.
    func push(_ samples: [Float]) {
        dispatchPrecondition(condition: .onQueue(q))
        samples.withUnsafeBufferPointer { buf in
            peak = max(peak, Audio.peak(buf))
            if link == .active, let h = handle, let base = buf.baseAddress, buf.count > 0 {
                telemic_sender_push_pcm(h, base, buf.count)
            }
        }
    }

    func pushAsync(_ samples: [Float]) {
        q.async { self.push(samples) }
    }
}
