// Unit tests for Telemic macOS client logic and telemic-core FFI integration. Run with ./test.sh.

import Foundation

setvbuf(stdout, nil, _IONBF, 0)
var failures = 0
var passes = 0

func check(_ cond: @autoclosure () -> Bool, _ name: String, file: StaticString = #file, line: UInt = #line) {
    if cond() { passes += 1 } else { failures += 1; print("FAIL \(name) (line \(line))") }
}

func test(_ name: String, _ body: () -> Void) {
    let before = failures
    body()
    print(failures == before ? "ok   \(name)" : "FAIL \(name)")
}

// MARK: - PairingTarget

test("pairing: parse full URL with cert hash and name") {
    let hashBytes = [UInt8](repeating: 0xAB, count: 32)
    let hashB64 = Data(hashBytes).base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
    let url = "https://send.telemic.app/#a=100.64.0.10:47810&t=tok123&h=\(hashB64)&n=Studio%20Mac"
    let t = PairingTarget.parse(url)
    check(t?.addr == "100.64.0.10:47810", "addr")
    check(t?.host == "100.64.0.10", "host")
    check(t?.token == "tok123", "token")
    check(t?.certHash == hashBytes, "certHash")
    check(t?.name == "Studio Mac", "name decoded")
}

test("pairing: parse plain addresses and reject invalid input") {
    let a1 = PairingTarget.parse("100.64.0.10:47812")
    check(a1?.addr == "100.64.0.10:47812" && a1?.token == nil && a1?.certHash == nil, "ip:port")
    let a2 = PairingTarget.parse(" 100.64.0.10 ")
    check(a2?.addr == "100.64.0.10:\(Audio.defaultPort)", "default port added")
    let a3 = PairingTarget.parse("[fd7a:115c::1]:47810")
    check(a3?.addr == "[fd7a:115c::1]:47810" && a3?.host == "fd7a:115c::1", "ipv6")
    check(PairingTarget.parse("") == nil, "empty rejected")
    check(PairingTarget.parse(":80") == nil, "missing host rejected")
    check(PairingTarget.parse("https://send.telemic.app/") == nil, "url without fragment rejected")
    check(PairingTarget.parse("https://send.telemic.app/#a=1.2.3.4:47810&h=short") == nil, "bad hash length rejected")
}

// MARK: - PeerVersion & Audio

test("updates: default channel follows the installed version") {
    check(UpdateChannel.defaultChannel(for: "1.0.0") == .stable, "stable build")
    check(UpdateChannel.defaultChannel(for: "1.0.0-alpha.1") == .alpha, "alpha build")
    check(UpdateChannel.defaultChannel(for: nil) == .stable, "missing version")
}

test("updates: first launch saves the default and upgrades keep the channel") {
    let suite = "com.peakviber.telemic.updatechanneltest"
    let defaults = UserDefaults(suiteName: suite)!
    defaults.removePersistentDomain(forName: suite)
    defer { defaults.removePersistentDomain(forName: suite) }

    check(UpdateChannel.load(from: defaults, version: "1.0.0-alpha.1") == .alpha, "alpha first launch")
    check(defaults.string(forKey: "updateChannel") == "alpha", "alpha saved")
    check(UpdateChannel.load(from: defaults, version: "1.0.0") == .alpha, "alpha retained on stable upgrade")
    defaults.removePersistentDomain(forName: suite)
    check(UpdateChannel.load(from: defaults, version: "1.0.0") == .stable, "stable first launch")
    check(defaults.string(forKey: "updateChannel") == "stable", "stable saved")
}

test("version: comparison note") {
    check(PeerVersion.known("1.0.0").note(ours: "1.0.0") == nil, "same version: no note")
    check(PeerVersion.known("1.1.0").note(ours: "1.0.0") != nil, "different version: note")
    check(PeerVersion.unknown.note(ours: "1.0.0") == nil, "unknown: no note")
}

test("audio: peak and meter") {
    let samples: [Float] = [0.0, -0.5, 0.25]
    let p = samples.withUnsafeBufferPointer { Audio.peak($0) }
    check(abs(p - 0.5) < 0.0001, "peak")
    check(Audio.meter(0) == 0, "silence meter")
    check(Audio.meter(1.0) == 1.0, "full scale meter")
    check(Audio.meter(0.5) > 0.8 && Audio.meter(0.5) < 0.95, "mid scale meter")
}

// MARK: - Protocol v2 migration

test("migration: preserves compatible prefs and flags v2 re-pairing notice") {
    let suite = "com.peakviber.telemic.migrationtest"
    UserDefaults.standard.removePersistentDomain(forName: suite)
    defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
    let d = UserDefaults(suiteName: suite)!

    d.set("receive", forKey: "role")
    d.set("mic-123", forKey: "sender.inputUID")
    d.set(["abc": "approved"], forKey: "receiver.approvals")
    d.set(["100.64.0.1:47810": "pin"], forKey: "sender.pins")
    d.set(true, forKey: "receiver.tailnetOnly")

    ProtocolV2Migration.run(defaults: d)

    check(d.string(forKey: "role") == "receive", "role preserved")
    check(d.string(forKey: "sender.inputUID") == "mic-123", "inputUID preserved")
    check(d.object(forKey: "receiver.approvals") == nil, "legacy approvals cleared")
    check(d.object(forKey: "sender.pins") == nil, "legacy pins cleared")
    check(d.object(forKey: "receiver.tailnetOnly") == nil, "obsolete tailnetOnly cleared")
    check(d.bool(forKey: "v2RepairNoticePending"), "re-pairing notice set")
}

// MARK: - telemic-core FFI receiver lifecycle

test("ffi: receiver starts on ephemeral port and produces parseable pairing URL") {
    let r = ReceiverEngine(port: 0, autoApprove: true)
    r.start()
    var snap = r.currentSnapshot
    let deadline = Date().addingTimeInterval(3)
    while snap.pairingURLs.isEmpty && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
        snap = r.currentSnapshot
    }
    check(snap.listening, "listening")
    check(snap.port > 0, "ephemeral port assigned")
    check(!snap.pairingURLs.isEmpty, "pairing URLs populated")
    let parsed = snap.primaryPairingURL.flatMap(PairingTarget.parse)
    check(parsed != nil && parsed?.token == snap.pairingToken && parsed?.certHash?.count == 32, "primary pairing URL valid")
    r.stop()
}

print("\n\(passes) checks passed, \(failures) failed")
exit(failures == 0 ? 0 : 1)
