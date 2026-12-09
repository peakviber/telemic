import Foundation
import IOKit.pwr_mgt

/// Host side: wraps `telemic-core`'s Protocol v2 WebTransport receiver via C FFI,
/// manages approved device persistence, mute/gain/aliases, and publishes UI snapshots.
final class ReceiverEngine: @unchecked Sendable {   // state lives on `q`
    struct PeerView: Identifiable, Equatable {
        let id: String
        var name: String             // what the sender calls itself
        var alias: String?           // what the user renamed it to
        var displayName: String { alias ?? name }
        var client: String           // e.g. "browser", "macos", "cli"
        var approved: Bool           // false = waiting for user approval
        var online: Bool
        var audible: Bool
        var muted: Bool
        var gain: Float              // 0…2, 1 = unchanged
        var version: PeerVersion = .unknown
    }

    /// Structural state: changes only when something actually happens (a sender comes
    /// online, an approval, a setting). Views that hold menus observe only this.
    struct Snapshot: Equatable {
        var listening = false
        var error: String?
        var port: UInt16 = Audio.defaultPort
        var certHash = ""
        var pairingToken = ""
        var pairingURLs: [String] = []
        var selected: String?
        var stopped = false          // user pressed "Stop"; nothing is picked automatically
        var actions = 0              // user actions handled so far
        var peers: [PeerView] = []

        /// Best pairing URL for QR code / Copy Link (Tailscale -> LAN -> IPv6 -> loopback).
        var primaryPairingURL: String? { pairingURLs.first }
    }

    struct Loss: Equatable {
        var network: Double          // fraction of frames that didn't arrive on time
        var residual: Double         // fraction still missing after recovery (concealed)
    }

    /// Fast-changing numbers (10 updates a second): meters and stats only.
    struct Live: Equatable {
        var levels: [String: Float] = [:]
        var bufferMs: [String: Int] = [:]
        var rttMs: [String: Int] = [:]
        var loss: [String: Loss] = [:]
    }

    var onUpdate: ((Snapshot) -> Void)?
    var onLive: ((Live) -> Void)?
    /// Called when audio starts or stops arriving from the sender being listened to.
    var onHearing: ((Bool) -> Void)?
    /// Called once per new sender that asks to connect (for a notification).
    var onPending: ((String, String, String) -> Void)?

    // MARK: Core FFI JSON models

    private struct CoreConfig: Encodable {
        let port: UInt16?
        let receiver_name: String
        let receiver_version: String
        let state_dir: String
        let page_url: String
        let approved_tokens: [String: String]
    }

    private struct CoreStats: Decodable {
        let packets: UInt64
        let frames: UInt64
        let recovered: UInt64
        let concealed: UInt64
        let late: UInt64
        let resyncs: UInt64
        let jitter_ms: Double
        let buffer_ms: Double
        let quic_rtt_ms: Double
        let peak: Float
    }

    private struct CorePeer: Decodable {
        let id: String
        let name: String
        let client: String
        let version: String
        let state: String
        let muted: Bool
        let gain: Float
        let stats: CoreStats
    }

    private struct CoreSnapshot: Decodable {
        let port: UInt16
        let cert_hash: String
        let pairing_token: String
        let pairing_urls: [String]
        let active_peer_id: String?
        let peers: [CorePeer]
        let approved_tokens: [String: String]
    }

    // MARK: State

    private let preferredPort: UInt16?
    private let stateDirectory: String
    private let autoApprove: Bool
    private let feedsDriver: Bool
    private let defaults: UserDefaults
    private let q = DispatchQueue(label: "telemic.receiver", qos: .userInteractive)
    private var handle: OpaquePointer?
    private var uiTimer: DispatchSourceTimer?
    private var sleepAssertion: IOPMAssertionID = 0
    private var bindError: String?
    private var lastCore: CoreSnapshot?
    private var notifiedPending: Set<String> = []
    private var appliedSettings: Set<String> = []

    // Lock-protected audio peak from `pcmCallback` (called on Rust mixer thread).
    private let pcmLock = NSLock()
    private var pcmPeak: Float = 0
    private var lastPcmAt = Date.distantPast

    // Persisted settings.
    private var approvedTokens: [String: String]         // device_token -> device_id
    private var remembered: [String: [String: String]]   // device_id -> ["name", "client", "version"]
    private var muted: Set<String>
    private var gains: [String: Float]
    private var aliases: [String: String]
    private var selected: String?
    private var stopped: Bool

    private var actions = 0
    private var lastPublished: Snapshot?
    private var lastHearing = false
    private var metersWanted = false

    /// `autoApprove` is the self-test mode: clean settings and never feeds the real Telemic driver.
    init(port: UInt16? = nil, autoApprove: Bool = false) {
        self.preferredPort = port
        self.autoApprove = autoApprove
        self.feedsDriver = !autoApprove
        let supportRoot = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first ?? FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support", isDirectory: true)
        stateDirectory = supportRoot
            .appendingPathComponent(Bundle.main.bundleIdentifier ?? "com.peakviber.telemic", isDirectory: true)
            .path
        if autoApprove {
            UserDefaults.standard.removePersistentDomain(forName: "com.peakviber.telemic.selftest")
            defaults = UserDefaults(suiteName: "com.peakviber.telemic.selftest")!
        } else {
            defaults = .standard
        }
        let d = defaults
        approvedTokens = d.dictionary(forKey: "receiver.v2.approvedTokens") as? [String: String] ?? [:]
        remembered = d.dictionary(forKey: "receiver.v2.peers") as? [String: [String: String]] ?? [:]
        muted = Set(d.stringArray(forKey: "receiver.muted") ?? [])
        gains = Dictionary(uniqueKeysWithValues: (d.dictionary(forKey: "receiver.gains") as? [String: Double] ?? [:])
            .map { ($0.key, Float($0.value)) })
        aliases = d.dictionary(forKey: "receiver.aliases") as? [String: String] ?? [:]
        selected = d.string(forKey: "receiver.selected")
        stopped = d.bool(forKey: "receiver.stopped")
    }

    deinit {
        if let h = handle {
            telemic_receiver_stop_and_free(h)
            handle = nil
        }
        if sleepAssertion != 0 {
            IOPMAssertionRelease(sleepAssertion)
            sleepAssertion = 0
        }
    }

    var currentSnapshot: Snapshot { q.sync { buildSnapshot() } }

    func setMetersWanted(_ on: Bool) {
        q.async { self.metersWanted = on }
    }

    // MARK: Lifecycle

    func start() {
        q.async { [self] in
            guard handle == nil else { return }
            try? FileManager.default.createDirectory(
                atPath: stateDirectory,
                withIntermediateDirectories: true
            )
            let cfg = CoreConfig(
                port: preferredPort,
                receiver_name: Identity.name,
                receiver_version: AppVersion.current,
                state_dir: stateDirectory,
                page_url: "https://send.telemic.app/",
                approved_tokens: approvedTokens
            )
            let cfgStr = (try? JSONEncoder().encode(cfg)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            let ctx = Unmanaged.passUnretained(self).toOpaque()
            let cb: TelemicPcmCallback = { samples, count, rawCtx in
                guard let samples, count > 0, let rawCtx else { return }
                let eng = Unmanaged<ReceiverEngine>.fromOpaque(rawCtx).takeUnretainedValue()
                let p = Audio.peak(UnsafeBufferPointer(start: samples, count: count))
                eng.onPcmFrame(peak: p)
            }
            handle = cfgStr.withCString { cstr in
                telemic_receiver_start(cstr, feedsDriver, cb, ctx)
            }
            if handle == nil {
                let portLabel = preferredPort.map(String.init) ?? "\(Audio.defaultPort)"
                bindError = L("端口 \(portLabel) 无法监听", "Can't listen on port \(portLabel)")
                Log.info("receiver start failed on port \(portLabel)")
            } else if let h = handle {
                bindError = nil
                if stopped { telemic_receiver_select(h, nil) }
                pollCore()
                if let c = lastCore {
                    Log.info("receiver listening on UDP \(c.port) (Protocol v2)")
                }
            }

            let ui = DispatchSource.makeTimerSource(queue: q)
            ui.schedule(deadline: .now(), repeating: .milliseconds(100))
            ui.setEventHandler { [weak self] in self?.tick() }
            ui.resume()
            uiTimer = ui

            IOPMAssertionCreateWithName(
                kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
                IOPMAssertionLevel(kIOPMAssertionLevelOn),
                "Telemic is receiving audio" as CFString,
                &sleepAssertion
            )
            publish(meters: false)
        }
    }

    func stop() {
        q.sync {
            onUpdate = nil; onLive = nil; onHearing = nil; onPending = nil
            uiTimer?.cancel(); uiTimer = nil
            if let h = handle {
                telemic_receiver_stop_and_free(h)
                handle = nil
            }
            lastCore = nil
            appliedSettings.removeAll()
            notifiedPending.removeAll()
            if sleepAssertion != 0 {
                IOPMAssertionRelease(sleepAssertion)
                sleepAssertion = 0
            }
        }
    }

    private func onPcmFrame(peak: Float) {
        pcmLock.lock()
        if peak > pcmPeak { pcmPeak = peak }
        if peak > 0.0001 { lastPcmAt = Date() }
        pcmLock.unlock()
    }

    // MARK: User actions

    private func userAction(_ body: @escaping () -> Void) {
        q.async { [self] in
            body()
            actions += 1
            pollCore()
            publish(meters: false)
        }
    }

    func decide(_ id: String, approve: Bool) {
        userAction { [self] in
            guard let h = handle else { return }
            Log.info("\(approve ? "approved" : "denied") \(id)")
            id.withCString { telemic_receiver_decide(h, $0, approve) }
            notifiedPending.remove(id)
            if approve, !stopped, selected == nil {
                setSelected(id)
            }
        }
    }

    func forget(_ id: String) {
        userAction { [self] in
            if let h = handle {
                id.withCString { telemic_receiver_forget(h, $0) }
            }
            approvedTokens = approvedTokens.filter { $0.value != id }
            saveApprovedTokens()
            remembered[id] = nil
            saveRemembered()
            aliases[id] = nil
            saveAliases()
            gains[id] = nil
            saveGains()
            muted.remove(id)
            defaults.set(Array(muted), forKey: "receiver.muted")
            appliedSettings.remove(id)
            if selected == id { setSelected(nil) }
            Log.info("forgot \(id)")
        }
    }

    func select(_ id: String) {
        userAction { [self] in
            setStopped(false)
            setSelected(id)
            if let h = handle {
                id.withCString { telemic_receiver_select(h, $0) }
            }
        }
    }

    func stopReceiving() {
        userAction { [self] in
            setStopped(true)
            setSelected(nil)
            if let h = handle {
                telemic_receiver_select(h, nil)
            }
            Log.info("stopped receiving")
        }
    }

    func setMuted(_ id: String, _ on: Bool) {
        userAction { [self] in
            if on { muted.insert(id) } else { muted.remove(id) }
            defaults.set(Array(muted), forKey: "receiver.muted")
            if let h = handle {
                id.withCString { telemic_receiver_set_muted(h, $0, on) }
            }
        }
    }

    func setGain(_ id: String, _ g: Float) {
        userAction { [self] in
            let clamped = abs(g - 1) < 0.01 ? Float(1.0) : max(0, min(2, g))
            gains[id] = clamped == 1.0 ? nil : clamped
            saveGains()
            if let h = handle {
                id.withCString { telemic_receiver_set_gain(h, $0, clamped) }
            }
        }
    }

    func rename(_ id: String, to name: String?) {
        userAction { [self] in
            let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines)
            aliases[id] = (trimmed?.isEmpty ?? true) ? nil : trimmed
            saveAliases()
        }
    }

    // MARK: Polling & publishing

    private func tick() {
        pollCore()
        publish(meters: metersWanted)
    }

    private func pollCore() {
        guard let h = handle,
              let json = CoreFFI.takeString(telemic_receiver_snapshot_json(h)),
              let data = json.data(using: .utf8),
              let snap = try? JSONDecoder().decode(CoreSnapshot.self, from: data)
        else { return }

        lastCore = snap

        if snap.approved_tokens != approvedTokens {
            approvedTokens = snap.approved_tokens
            saveApprovedTokens()
        }

        let onlineIDs = Set(snap.peers.map(\.id))
        appliedSettings = appliedSettings.intersection(onlineIDs)

        var rememberedChanged = false
        for p in snap.peers {
            if p.state == "pending" {
                if autoApprove {
                    p.id.withCString { telemic_receiver_decide(h, $0, true) }
                } else if !notifiedPending.contains(p.id) {
                    notifiedPending.insert(p.id)
                    let cb = onPending, id = p.id, name = p.name, client = p.client
                    DispatchQueue.main.async { cb?(id, name, client) }
                }
            } else if p.state == "active" || p.state == "standby" {
                notifiedPending.remove(p.id)
                let entry: [String: String] = ["name": p.name, "client": p.client, "version": p.version]
                if remembered[p.id] != entry {
                    remembered[p.id] = entry
                    rememberedChanged = true
                }
                if !appliedSettings.contains(p.id) {
                    appliedSettings.insert(p.id)
                    if muted.contains(p.id) {
                        p.id.withCString { telemic_receiver_set_muted(h, $0, true) }
                    }
                    if let g = gains[p.id] {
                        p.id.withCString { telemic_receiver_set_gain(h, $0, g) }
                    }
                }
            }
        }
        if rememberedChanged { saveRemembered() }

        if stopped, snap.active_peer_id != nil {
            telemic_receiver_select(h, nil)
        } else if !stopped, let active = snap.active_peer_id, selected != active {
            setSelected(active)
        }
    }

    private func buildSnapshot() -> Snapshot {
        var views: [PeerView] = []
        var seen: Set<String> = []

        if let core = lastCore {
            for p in core.peers where p.state != "denied" {
                seen.insert(p.id)
                let isApproved = (p.state == "active" || p.state == "standby")
                let ver: PeerVersion = p.version.isEmpty ? .unknown : .known(p.version)
                views.append(PeerView(
                    id: p.id,
                    name: p.name.isEmpty ? p.id : p.name,
                    alias: aliases[p.id],
                    client: p.client,
                    approved: isApproved,
                    online: true,
                    audible: p.state == "active",
                    muted: muted.contains(p.id) || p.muted,
                    gain: gains[p.id] ?? p.gain,
                    version: ver
                ))
            }
        }

        // Offline approved devices (persisted across restarts).
        let approvedIDs = Set(approvedTokens.values)
        for (id, info) in remembered where !seen.contains(id) && approvedIDs.contains(id) {
            let name = info["name"] ?? id
            let client = info["client"] ?? ""
            let verStr = info["version"] ?? ""
            views.append(PeerView(
                id: id,
                name: name,
                alias: aliases[id],
                client: client,
                approved: true,
                online: false,
                audible: false,
                muted: muted.contains(id),
                gain: gains[id] ?? 1.0,
                version: verStr.isEmpty ? .unknown : .known(verStr)
            ))
        }

        views.sort { $0.displayName.localizedStandardCompare($1.displayName) == .orderedAscending }

        let activeSelected: String?
        if let coreActive = lastCore?.active_peer_id, !stopped {
            activeSelected = coreActive
        } else if let s = selected, !stopped, views.contains(where: { $0.id == s && $0.approved }) {
            activeSelected = s
        } else {
            activeSelected = nil
        }

        return Snapshot(
            listening: handle != nil,
            error: bindError,
            port: lastCore?.port ?? preferredPort ?? Audio.defaultPort,
            certHash: lastCore?.cert_hash ?? "",
            pairingToken: lastCore?.pairing_token ?? "",
            pairingURLs: lastCore?.pairing_urls ?? [],
            selected: activeSelected,
            stopped: stopped,
            actions: actions,
            peers: views
        )
    }

    private func publish(meters: Bool = true) {
        let snap = buildSnapshot()
        if snap != lastPublished {
            lastPublished = snap
            let cb = onUpdate
            DispatchQueue.main.async { cb?(snap) }
        }

        pcmLock.lock()
        let activePcmPeak = pcmPeak
        pcmPeak = 0
        let pcmAge = Date().timeIntervalSince(lastPcmAt)
        pcmLock.unlock()

        let activePeer = lastCore?.peers.first(where: { $0.state == "active" })
        let hearing = activePeer != nil && !(muted.contains(activePeer!.id)) && pcmAge < 0.6
        if hearing != lastHearing {
            lastHearing = hearing
            let cb = onHearing
            DispatchQueue.main.async { cb?(hearing) }
        }

        guard meters, let core = lastCore else { return }
        var live = Live()
        for p in core.peers where p.state == "active" || p.state == "standby" {
            let isMuted = muted.contains(p.id) || p.muted
            let rawPeak: Float = (p.state == "active") ? max(activePcmPeak, p.stats.peak) : p.stats.peak
            live.levels[p.id] = isMuted ? 0 : Audio.meter(rawPeak)
            live.bufferMs[p.id] = Int(p.stats.buffer_ms.rounded())
            live.rttMs[p.id] = Int(p.stats.quic_rtt_ms.rounded())
            if p.stats.frames >= 50 {
                let net = Double(p.stats.recovered + p.stats.concealed) / Double(p.stats.frames)
                let res = Double(p.stats.concealed) / Double(p.stats.frames)
                live.loss[p.id] = Loss(network: net, residual: res)
            }
        }
        let cb = onLive
        DispatchQueue.main.async { cb?(live) }
    }

    // MARK: Persistence

    private func setSelected(_ id: String?) {
        selected = id
        defaults.set(id, forKey: "receiver.selected")
    }

    private func setStopped(_ on: Bool) {
        stopped = on
        defaults.set(on, forKey: "receiver.stopped")
    }

    private func saveApprovedTokens() {
        defaults.set(approvedTokens, forKey: "receiver.v2.approvedTokens")
    }

    private func saveRemembered() {
        defaults.set(remembered, forKey: "receiver.v2.peers")
    }

    private func saveGains() {
        defaults.set(gains.mapValues(Double.init), forKey: "receiver.gains")
    }

    private func saveAliases() {
        defaults.set(aliases, forKey: "receiver.aliases")
    }
}
