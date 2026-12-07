import AppKit
import ServiceManagement

/// One-time move from the app's old name, RemoteMic (com.remotemic.app), to Telemic.
enum LegacyMigration {
    static let legacyBundleID = "com.remotemic.app"
    private static let doneKey = "migratedFromRemoteMic"

    static func run() {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: doneKey) else { return }
        defaults.set(true, forKey: doneKey)
        guard let old = defaults.persistentDomain(forName: legacyBundleID), !old.isEmpty else { return }

        // Settings: only if this is a fresh Telemic (never overwrite its own choices).
        if defaults.string(forKey: "deviceID") == nil {
            for (k, v) in old where !k.hasPrefix("SU") && !k.hasPrefix("NS") { defaults.set(v, forKey: k) }
            Log.info("settings carried over from RemoteMic")
        }

        let running = NSRunningApplication.runningApplications(withBundleIdentifier: legacyBundleID)
        running.forEach { $0.terminate() }
        let deadline = Date().addingTimeInterval(3)
        while running.contains(where: { !$0.isTerminated }), Date() < deadline { usleep(100_000) }

        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: legacyBundleID),
           url.path != Bundle.main.bundlePath {
            NSWorkspace.shared.recycle([url]) { _, err in
                Log.info(err == nil ? "moved RemoteMic.app to the Trash" : "couldn't trash RemoteMic.app: \(err!.localizedDescription)")
            }
        }

        if SMAppService.mainApp.status != .enabled { try? SMAppService.mainApp.register() }
    }
}

/// One-time migration from Telemic 0.x (Protocol v1) to Telemic 1.0 (Protocol v2).
/// Preserves compatible preferences (role, deviceID, input device, volume/mute/aliases)
/// and surfaces a one-time notice that devices need to be re-paired under Protocol v2.
enum ProtocolV2Migration {
    private static let doneKey = "migratedToProtocolV2"
    private static let noticeKey = "v2RepairNoticePending"

    private static let legacyPairingKeys = [
        "receiver.approvals",
        "receiver.senders",
        "sender.pins",
        "sender.target",
        "sender.saved",
    ]

    private static let obsoleteKeys = [
        "receiver.tailnetOnly",
        "receiver.mode",
        "sender.voiceProcessing",
        "shortcut.1",
        "shortcut.2",
    ]

    static func run(defaults: UserDefaults = .standard) {
        guard !defaults.bool(forKey: doneKey) else { return }
        defaults.set(true, forKey: doneKey)

        let hadLegacyPairings = legacyPairingKeys.contains { key in
            guard let val = defaults.object(forKey: key) else { return false }
            if let dict = val as? [String: Any] { return !dict.isEmpty }
            if let data = val as? Data { return !data.isEmpty }
            if let str = val as? String { return !str.isEmpty }
            return true
        }

        for key in legacyPairingKeys + obsoleteKeys {
            defaults.removeObject(forKey: key)
        }

        if hadLegacyPairings {
            defaults.set(true, forKey: noticeKey)
            Log.info("migrated preferences from 0.x to Protocol v2; re-pairing notice queued")
        }
    }

    static var noticePending: Bool {
        UserDefaults.standard.bool(forKey: noticeKey)
    }

    static func dismissNotice() {
        UserDefaults.standard.set(false, forKey: noticeKey)
    }
}
