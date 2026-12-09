import AppKit
import Observation
import Sparkle

/// Sparkle auto-update. Only signed releases update themselves: an ad-hoc (self-built)
/// copy is left alone, so a developer's build is never replaced by a download.
@Observable
final class Updates: NSObject, SPUUpdaterDelegate, SPUStandardUserDriverDelegate {
    static let shared = Updates()
    private var controller: SPUStandardUpdaterController?
    private var stableOffer: Task<Void, Never>?
    var onPresentAlert: (() -> Void)?

    var available: Bool { controller != nil }

    var channel: UpdateChannel = .load(from: .standard, version: AppVersion.current) {
        didSet {
            guard channel != oldValue else { return }
            UserDefaults.standard.set(channel.rawValue, forKey: UpdateChannel.defaultsKey)
            controller?.updater.resetUpdateCycle()
        }
    }

    @MainActor
    func select(_ new: UpdateChannel) {
        let old = channel
        guard old != new else { return }
        channel = new
        stableOffer?.cancel()
        guard UpdateChannel.shouldOfferStable(from: old, to: new, installedVersion: AppVersion.current) else { return }
        stableOffer = Task {
            let stable = await Self.fetchStableBuild()
            guard !Task.isCancelled else { return }
            presentStableAlert(stable)
        }
    }

    private static func fetchStableBuild() async -> UpdateChannel.StableBuild? {
        guard let feed = Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") as? String,
              let url = URL(string: feed) else { return nil }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
        return UpdateChannel.latestStable(inFeed: data)
    }

    @MainActor
    private func presentStableAlert(_ stable: UpdateChannel.StableBuild?) {
        let version = AppVersion.current
        let alert = NSAlert()
        alert.messageText = L("已切换到正式版通道", "Switched to the Stable Channel")
        if let stable {
            alert.informativeText = L(
                "当前安装的是 Alpha 版 \(version)。下一个正式版发布后会自动更新过去。也可以现在下载正式版 \(stable.version) 覆盖安装，这会回到较旧的版本。",
                "You're running Alpha \(version). Telemic will update to the next Stable release automatically. You can also download Stable \(stable.version) now and install it over this version, which goes back to an older build."
            )
            alert.addButton(withTitle: L("继续使用当前版本", "Keep Current Version"))
            alert.addButton(withTitle: L("下载正式版 \(stable.version)", "Download Stable \(stable.version)"))
        } else {
            alert.informativeText = L(
                "当前安装的是 Alpha 版 \(version)。下一个正式版发布后会自动更新过去。",
                "You're running Alpha \(version). Telemic will update to the next Stable release automatically."
            )
            alert.addButton(withTitle: L("好", "OK"))
        }
        onPresentAlert?()
        NSApp.activate()
        if alert.runModal() == .alertSecondButtonReturn, let stable {
            NSWorkspace.shared.open(stable.url)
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
