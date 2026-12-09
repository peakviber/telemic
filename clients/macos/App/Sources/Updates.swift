import AppKit
import Observation
import Sparkle

/// Sparkle auto-update. Only signed releases update themselves: an ad-hoc (self-built)
/// copy is left alone, so a developer's build is never replaced by a download.
@Observable
final class Updates: NSObject, SPUUpdaterDelegate, SPUStandardUserDriverDelegate {
    static let shared = Updates()
    private var controller: SPUStandardUpdaterController?

    var available: Bool { controller != nil }

    var channel: UpdateChannel = UserDefaults.standard.string(forKey: "updateChannel")
        .flatMap(UpdateChannel.init(rawValue:))
        ?? .defaultChannel(for: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) {
        didSet {
            guard channel != oldValue else { return }
            UserDefaults.standard.set(channel.rawValue, forKey: "updateChannel")
            controller?.updater.resetUpdateCycle()
        }
    }

    func start() {
        guard controller == nil, Signing.teamID != nil else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: self, userDriverDelegate: self)
    }

    func allowedChannels(for updater: SPUUpdater) -> Set<String> {
        channel == .alpha ? ["alpha"] : []
    }

    /// The user's "check automatically" choice (stored by Sparkle in our defaults; the
    /// Info.plist only sets the default, on).
    var automaticallyChecks: Bool {
        get { controller?.updater.automaticallyChecksForUpdates ?? false }
        set { controller?.updater.automaticallyChecksForUpdates = newValue }
    }

    func checkNow() {
        NSApp.activate()   // menu bar app: bring Sparkle's window forward
        controller?.checkForUpdates(nil)
    }

    // A menu bar app has no window of its own to interrupt; let Sparkle show scheduled
    // updates gently instead of warning about background apps.
    var supportsGentleScheduledUpdateReminders: Bool { true }
}
