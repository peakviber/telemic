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

test("updates: offer Stable only when switching away from Alpha on an installed Alpha") {
    let alpha = "1.0.0-alpha.3"
    check(UpdateChannel.shouldOfferStable(from: .alpha, to: .stable, installedVersion: alpha), "offer for installed Alpha")
    check(!UpdateChannel.shouldOfferStable(from: .alpha, to: .stable, installedVersion: "1.0.0"), "installed Stable")
    check(!UpdateChannel.shouldOfferStable(from: .stable, to: .alpha, installedVersion: alpha), "switch to Alpha")
    check(!UpdateChannel.shouldOfferStable(from: .stable, to: .stable, installedVersion: alpha), "no switch")
    check(!UpdateChannel.shouldOfferStable(from: .alpha, to: .stable, installedVersion: nil), "missing version")
}

func appcast(_ items: String) -> Data {
    Data("""
    <?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
      <channel>
        <title>Telemic</title>
        \(items)
      </channel>
    </rss>
    """.utf8)
}

let alphaItem = """
<item>
  <title>Telemic 1.0.0-alpha.2</title>
  <pubDate>Wed, 09 Dec 2026 09:33:12 +0000</pubDate>
  <sparkle:version>1000000000002</sparkle:version>
  <sparkle:shortVersionString>1.0.0-alpha.2</sparkle:shortVersionString>
  <sparkle:minimumSystemVersion>26.0</sparkle:minimumSystemVersion>
  <description><![CDATA[<p>Alpha build</p>]]></description>
  <sparkle:channel>alpha</sparkle:channel>
  <enclosure url="https://github.com/peakviber/telemic/releases/download/alpha/Telemic-1.0.0-alpha.2.dmg" type="application/octet-stream" length="13049771"/>
</item>
"""

test("updates: find a Stable build in the shared feed") {
    let url = "https://github.com/peakviber/telemic/releases/download/v1.0.0/Telemic-1.0.0.dmg"
    let stable = UpdateChannel.latestStable(inFeed: appcast("""
    \(alphaItem)
    <item>
      <sparkle:shortVersionString>1.0.0</sparkle:shortVersionString>
      <enclosure url="\(url)"/>
    </item>
    """))
    check(stable?.version == "1.0.0", "use Stable short version")
    check(stable?.url.absoluteString == url, "use Stable enclosure URL")

    let emptyChannel = UpdateChannel.latestStable(inFeed: appcast("""
    <item xmlns:sp="http://www.andymatuschak.org/xml-namespaces/sparkle">
      <sp:channel/>
      <sp:shortVersionString>1.0.0</sp:shortVersionString>
      <enclosure url="\(url)"/>
    </item>
    """))
    check(emptyChannel?.version == "1.0.0", "empty channel with an alternate Sparkle prefix")
}

test("updates: do not offer a download when the feed has no usable Stable item") {
    check(UpdateChannel.latestStable(inFeed: appcast(alphaItem)) == nil, "Alpha-only feed")
    check(UpdateChannel.latestStable(inFeed: appcast("""
    <item><sparkle:shortVersionString>1.0.0</sparkle:shortVersionString></item>
    """)) == nil, "missing enclosure")
    check(UpdateChannel.latestStable(inFeed: Data("garbage".utf8)) == nil, "malformed XML")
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
