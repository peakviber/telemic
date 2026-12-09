import AVFoundation
import Foundation
import os
import Security

/// UI language: Chinese when the user's first preferred language is Chinese, English otherwise.
let isChinese = Locale.preferredLanguages.first?.hasPrefix("zh") ?? false
func L(_ zh: String, _ en: String) -> String { isChinese ? zh : en }

/// Unified logging plus the last 200 lines in memory for "Copy diagnostics".
enum Log {
    private static let logger = Logger(subsystem: "com.peakviber.telemic", category: "app")
    private static let lock = NSLock()
    private static var lines: [String] = []
    private static let clock: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        return f
    }()

    static func info(_ message: String) {
        logger.info("\(message, privacy: .public)")
        let line = "\(clock.string(from: Date())) \(message)"
        lock.lock()
        lines.append(line)
        if lines.count > 200 { lines.removeFirst(lines.count - 200) }
        lock.unlock()
    }

    static func recent() -> [String] {
        lock.lock(); defer { lock.unlock() }
        return lines
    }
}

enum AppVersion {
    /// The running app's version; "0.0" outside a bundle (unit tests), which no release uses.
    static let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0"
}

/// What we know about the other side's app version.
enum PeerVersion: Equatable {
    case unknown
    case known(String)

    /// A short note when the other side runs a different version, else nil.
    func note(ours: String) -> String? {
        switch self {
        case .unknown: return nil
        case .known(let v):
            guard !v.isEmpty, v != ours else { return nil }
            return L("版本 \(v)", "version \(v)")
        }
    }
}

/// This Mac's device identity for Protocol v2.
enum Identity {
    static let deviceID: String = {
        if Bundle.main.bundleIdentifier == nil || CommandLine.arguments.contains("--selftest") {
            return UUID().uuidString
        }
        if let s = UserDefaults.standard.string(forKey: "deviceID"), !s.isEmpty { return s }
        let id = UUID().uuidString
        UserDefaults.standard.set(id, forKey: "deviceID")
        return id
    }()

    static let name: String = Host.current().localizedName ?? ProcessInfo.processInfo.hostName
}

/// The running app's code signature.
enum Signing {
    /// Team identifier of a Developer ID (or other team) signature; nil for ad-hoc builds.
    static let teamID: String? = {
        var code: SecCode?
        var staticCode: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
              SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode,
              SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess
        else { return nil }
        return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
    }()
}

enum Audio {
    static let sampleRate = 48_000.0
    static let defaultPort: UInt16 = 47810

    static let pcmFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!

    static func peak(_ s: UnsafeBufferPointer<Float>) -> Float {
        var p: Float = 0
        for v in s { p = max(p, abs(v)) }
        return p
    }

    /// 0…1 for a level meter, from a linear peak (-60 dBFS -> 0).
    static func meter(_ peak: Float) -> Float {
        guard peak > 0 else { return 0 }
        return max(0, min(1, (20 * log10(peak) + 60) / 60))
    }
}

/// Parsed Protocol v2 pairing URL (`https://send.telemic.app/#a=host:port&t=token&h=hash&n=name`)
/// or plain address (`host:port` / `host`).
struct PairingTarget: Equatable, Hashable, Codable {
    var addr: String
    var token: String?
    var deviceToken: String?
    var certHash: [UInt8]?
    var certHashes: [[UInt8]]?
    var certHashesValidUntil: Int64?
    var name: String?

    var host: String {
        if addr.hasPrefix("["), let close = addr.firstIndex(of: "]") {
            return String(addr[addr.index(after: addr.startIndex)..<close])
        }
        if let colon = addr.lastIndex(of: ":") {
            return String(addr[..<colon])
        }
        return addr
    }

    /// Parses either a full pairing URL (`...#a=...&t=...&h=...&n=...`), a bare fragment (`a=...&t=...`),
    /// or a plain host / host:port address.
    static func parse(_ raw: String) -> PairingTarget? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }

        // Check for pairing URL or fragment containing `a=...`.
        let fragment: String?
        if let hashIdx = s.firstIndex(of: "#") {
            fragment = String(s[s.index(after: hashIdx)...])
        } else if s.contains("a=") && s.contains("&") {
            fragment = s
        } else {
            fragment = nil
        }

        if let frag = fragment {
            var addr: String?
            var token: String?
            var certHash: [UInt8]?
            var name: String?
            for part in frag.split(separator: "&") {
                guard let eq = part.firstIndex(of: "=") else { continue }
                let k = String(part[..<eq])
                let v = String(part[part.index(after: eq)...])
                switch k {
                case "a": addr = v.removingPercentEncoding ?? v
                case "t": token = v.removingPercentEncoding ?? v
                case "h":
                    guard let data = decodeBase64URL(v), data.count == 32 else { return nil }
                    certHash = Array(data)
                case "n": name = v.removingPercentEncoding ?? v
                default: break
                }
            }
            guard let a = addr, !a.isEmpty else { return nil }
            let normalized = normalizeAddress(a) ?? a
            return PairingTarget(
                addr: normalized,
                token: token?.isEmpty == true ? nil : token,
                deviceToken: nil,
                certHash: certHash,
                certHashes: certHash.map { [$0] },
                certHashesValidUntil: nil,
                name: name?.isEmpty == true ? nil : name
            )
        }

        // Plain address: reject URLs with schemes that don't have a pairing fragment.
        if s.contains("://") { return nil }
        guard let normalized = normalizeAddress(s) else { return nil }
        return PairingTarget(
            addr: normalized,
            token: nil,
            deviceToken: nil,
            certHash: nil,
            certHashes: nil,
            certHashesValidUntil: nil,
            name: nil
        )
    }

    static func normalizeAddress(_ raw: String) -> String? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, !s.contains(" "), !s.contains("/") else { return nil }
        if s.hasPrefix("[") {
            guard let close = s.firstIndex(of: "]") else { return nil }
            let after = s[s.index(after: close)...]
            if after.isEmpty { return "\(s):\(Audio.defaultPort)" }
            guard after.hasPrefix(":"), UInt16(after.dropFirst()) != nil else { return nil }
            return s
        }
        if let colon = s.lastIndex(of: ":") {
            let host = String(s[..<colon])
            let portStr = String(s[s.index(after: colon)...])
            guard !host.isEmpty, UInt16(portStr) != nil else { return nil }
            return "\(host):\(portStr)"
        }
        return "\(s):\(Audio.defaultPort)"
    }

    static func decodeBase64URL(_ s: String) -> Data? {
        var b64 = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let rem = b64.count % 4
        if rem > 0 { b64 += String(repeating: "=", count: 4 - rem) }
        return Data(base64Encoded: b64)
    }
}

enum CoreFFI {
    static func takeString(_ ptr: UnsafeMutablePointer<CChar>?) -> String? {
        guard let ptr else { return nil }
        defer { telemic_string_free(ptr) }
        return String(cString: ptr)
    }
}
