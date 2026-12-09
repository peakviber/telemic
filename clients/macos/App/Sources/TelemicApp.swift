import AppKit
import Observation
import SwiftUI

@main
enum TelemicApp {
    @MainActor
    static func main() {
        if CommandLine.arguments.contains("--selftest") { exit(SelfTest.run()) }
        if SingleInstance.handOffToRunningCopy() { exit(0) }
        LegacyMigration.run()
        ProtocolV2Migration.run()

        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}

/// Owns the menu bar item and its NSPopover. Sizing is delegated entirely to AppKit and
/// NSHostingController (.preferredContentSize), so the popover grows and shrinks automatically
/// with its SwiftUI content without manual window-frame math.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private var model: AppModel!
    private var statusItem: NSStatusItem!
    private var popover: NSPopover!

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMainMenu()
        model = AppModel()

        let hosting = NSHostingController(rootView: MenuView().environment(model))
        hosting.sizingOptions = .preferredContentSize

        let pop = NSPopover()
        pop.behavior = .transient
        pop.animates = true
        pop.contentViewController = hosting
        pop.delegate = self
        popover = pop

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            button.image = MenuBarIcon.image(model.menuIcon)
            button.action = #selector(togglePopover(_:))
            button.target = self
        }
        statusItem = item

        model.onOpenPanel = { [weak self] in self?.showPopover() }
        observeMenuIcon()
    }

    func applicationWillTerminate(_ notification: Notification) {
        model?.stopAll()
    }

    @objc private func togglePopover(_ sender: Any?) {
        if popover.isShown {
            popover.performClose(sender)
        } else {
            showPopover()
        }
    }

    private func showPopover() {
        guard let button = statusItem.button else { return }
        if !popover.isShown {
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        }
        NSApp.activate()
        popover.contentViewController?.view.window?.makeKey()
    }

    @objc private func quitApp(_ sender: Any?) {
        model.quit()
    }

    func popoverWillShow(_ notification: Notification) {
        model.setPanelVisible(true)
    }

    func popoverDidClose(_ notification: Notification) {
        model.setPanelVisible(false)
    }

    private func observeMenuIcon() {
        let icon = withObservationTracking {
            model.menuIcon
        } onChange: { [weak self] in
            Task { @MainActor in self?.observeMenuIcon() }
        }
        statusItem.button?.image = MenuBarIcon.image(icon)
    }

    /// Standard Edit shortcuts (Cmd+C/V/X/A/Z) for TextFields inside the popover, plus Cmd+Q.
    private func installMainMenu() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        let quitItem = appMenu.addItem(withTitle: L("退出 Telemic", "Quit Telemic"),
                                       action: #selector(quitApp(_:)), keyEquivalent: "q")
        quitItem.target = self
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)

        NSApp.mainMenu = mainMenu
    }
}

/// `Telemic --selftest`: a Protocol v2 receiver and sender in one process, talking over
/// loopback WebTransport via `telemic-core` without touching the real Telemic driver.
enum SelfTest {
    static func run() -> Int32 {
        func say(_ s: String) { print(s); fflush(stdout) }
        let domain = Bundle.main.bundleIdentifier ?? "com.peakviber.telemic"
        let savedDefaults = UserDefaults.standard.persistentDomain(forName: domain) ?? [:]
        defer { UserDefaults.standard.setPersistentDomain(savedDefaults, forName: domain) }

        let receiver = ReceiverEngine(port: 0, autoApprove: true)
        receiver.setMetersWanted(true)
        var last = ReceiverEngine.Snapshot()
        var loudest: Float = 0
        var snapshotChanges = 0
        var hearing = false, hearingChanges = 0
        receiver.onUpdate = { if $0 != last { snapshotChanges += 1 }; last = $0 }
        receiver.onLive = { loudest = max(loudest, $0.levels.values.max() ?? 0) }
        receiver.onHearing = { hearing = $0; hearingChanges += 1 }
        receiver.start()

        let startDeadline = Date().addingTimeInterval(5)
        while last.pairingURLs.isEmpty && Date() < startDeadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
        guard let loopbackURL = last.pairingURLs.last, let target = PairingTarget.parse(loopbackURL) else {
            say("FAIL receiver did not expose a valid pairing URL: \(last.pairingURLs)")
            receiver.stop()
            return 1
        }
        say("ok   receiver listening on UDP \(last.port) with \(last.pairingURLs.count) pairing URL(s)")

        let sender = SenderEngine()
        sender.setMetersWanted(true)
        var lastSender = SenderEngine.Snapshot()
        sender.onUpdate = { lastSender = $0 }
        sender.setTarget(target)
        sender.start()

        let deadline = Date().addingTimeInterval(8)
        while sender.currentLink != .active && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
        guard sender.currentLink == .active else {
            say("FAIL handshake: \(sender.currentLink)")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   WebTransport handshake, link active")

        let rttDeadline = Date().addingTimeInterval(3)
        while (sender.currentRTT == nil || lastSender.receiverVersion == .unknown || last.peers.isEmpty) && Date() < rttDeadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
        guard let rtt = sender.currentRTT else {
            say("FAIL no round-trip time")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   round-trip time measured (\(rtt) ms)")

        guard last.peers.first?.version == .known(AppVersion.current),
              lastSender.receiverVersion == .known(AppVersion.current) else {
            say("FAIL version exchange: \(String(describing: last.peers.first?.version)) / \(lastSender.receiverVersion)")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   versions exchanged both ways (\(AppVersion.current))")

        let testDefaults = UserDefaults(suiteName: "com.peakviber.telemic.selftest")!
        func approvedTokens() -> [String: String] {
            testDefaults.dictionary(forKey: "receiver.v2.approvedTokens") as? [String: String] ?? [:]
        }
        guard !approvedTokens().isEmpty else {
            say("FAIL approved token not persisted")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   approved device token persisted (\(approvedTokens().count) token)")

        // Stream 1.5 s of 440 Hz in real time (10 ms frames = 480 samples), paced against
        // wall-clock time so macOS RunLoop timer coalescing doesn't starve the receiver.
        snapshotChanges = 0
        hearingChanges = 0
        var phase = 0.0
        let streamStart = Date()
        for i in 0..<150 {
            let chunk = (0..<480).map { _ -> Float in
                phase += 2 * .pi * 440 / Audio.sampleRate
                return 0.3 * Float(sin(phase))
            }
            sender.pushAsync(chunk)
            let nextTick = streamStart.addingTimeInterval(Double(i + 1) * 0.01)
            if nextTick > Date() {
                RunLoop.main.run(until: nextTick)
            }
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        let peer = last.peers.first
        say("info peer=\(peer?.name ?? "-") online=\(peer?.online ?? false) audible=\(peer?.audible ?? false)")
        guard peer?.audible == true else {
            say("FAIL receiver did not hear the sender")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   receiver decoded Opus audio over WebTransport")
        guard loudest > 0 else {
            say("FAIL no live levels")
            sender.stop(); receiver.stop()
            return 1
        }
        guard snapshotChanges <= 1 else {
            say("FAIL snapshot changed \(snapshotChanges)x while streaming")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   structural snapshot stayed stable while streaming (\(snapshotChanges) change)")
        guard hearing, hearingChanges == 1 else {
            say("FAIL hearing flag: \(hearing), changed \(hearingChanges)x")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   hearing flag set once while streaming")

        sender.setTarget(nil)
        if let id = peer?.id { receiver.forget(id) }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        guard approvedTokens().isEmpty else {
            say("FAIL removed sender token still persisted: \(approvedTokens())")
            sender.stop(); receiver.stop()
            return 1
        }
        say("ok   removed sender forgotten")
        receiver.stop()
        sender.stop()
        say("PASS")
        return 0
    }
}
