import AppKit
import Darwin
import SwiftUI

// TEMPORARY measurement harness. Not for merging.
//
// TELEMIC_PERF=<label> runs the app as a receiver on 127.0.0.1:47890 with auto-approve,
// a throwaway identity and no driver output (so the real Telemic microphone is untouched),
// spawns its own `--perf-sender` child that streams a tone, opens the panel at 20 s, closes
// it at 40 s, quits at 62 s, and logs CPU and view update counts once a second to
// /tmp/telemic-perf-<label>.log.
//   TELEMIC_PERF_NOLIVE=1  the app ignores live meter updates (baseline without UI updates)
//   TELEMIC_PERF_NOANIM=1  LevelBar without its implicit animation
enum Perf {
    static let label: String? = ProcessInfo.processInfo.environment["TELEMIC_PERF"]
    static var on: Bool { label != nil }
    static let noLive = ProcessInfo.processInfo.environment["TELEMIC_PERF_NOLIVE"] == "1"
    static let noAnim = ProcessInfo.processInfo.environment["TELEMIC_PERF_NOANIM"] == "1"
    /// The menu bar label reads its own Bool instead of the whole live.receiver struct.
    static let labelFix = ProcessInfo.processInfo.environment["TELEMIC_PERF_LABELFIX"] == "1"
    static let port: UInt16 = 47_890

    nonisolated(unsafe) static var counts: [String: Int] = [:]
    static func hit(_ key: String) { if on { counts[key, default: 0] += 1 } }

    nonisolated(unsafe) private static var mainThread: thread_act_t = 0
    nonisolated(unsafe) private static var child: Process?
    nonisolated(unsafe) private static var out: FileHandle?
    nonisolated(unsafe) private static var t0 = Date(), lastWall = Date()
    nonisolated(unsafe) private static var lastProc = 0.0, lastMain = 0.0
    nonisolated(unsafe) private static var opened = false, closed = false

    // MARK: Driver (called from AppModel.init on the main thread)

    @MainActor
    static func start(_ model: AppModel) {
        guard let label else { return }
        mainThread = mach_thread_self()
        let path = "/tmp/telemic-perf-\(label).log"
        FileManager.default.createFile(atPath: path, contents: nil)
        out = FileHandle(forWritingAtPath: path)
        write("# label=\(label) noLive=\(noLive) noAnim=\(noAnim) labelFix=\(labelFix) pid=\(getpid())")
        write("t\tphase\tvisible\tprocCPU%\tmainCPU%\totherCPU%\tliveSet\tlabelBody\tmeterBody\tlevelBarBody\tmenuViewBody\treceiverViewBody\tpeerRowBody")

        // The sender is a separate process, so its CPU isn't counted here.
        let p = Process()
        p.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        p.arguments = ["--perf-sender", "\(port)", "70"]
        try? p.run()
        child = p

        t0 = Date()
        lastWall = Date(); lastProc = processCPU(); lastMain = threadCPU(mainThread)
        let timer = Timer(timeInterval: 1, repeats: true) { _ in
            MainActor.assumeIsolated {
                let now = Date(), t = now.timeIntervalSince(t0)
                let proc = processCPU(), main = threadCPU(mainThread)
                let wall = now.timeIntervalSince(lastWall)
                let procPct = (proc - lastProc) / wall * 100, mainPct = (main - lastMain) / wall * 100
                lastWall = now; lastProc = proc; lastMain = main
                let phase = !opened ? "never-opened" : (!closed ? "open" : "closed-after-open")
                let visible = PanelWindow.current?.isVisible == true
                let c = counts
                counts = [:]
                write(String(format: "%.0f\t%@\t%@\t%.1f\t%.1f\t%.1f\t%d\t%d\t%d\t%d\t%d\t%d\t%d",
                             t, phase, visible ? "yes" : "no", procPct, mainPct, procPct - mainPct,
                             c["liveSet"] ?? 0, c["label"] ?? 0, c["meter"] ?? 0, c["levelBar"] ?? 0,
                             c["menuView"] ?? 0, c["receiverView"] ?? 0, c["peerRow"] ?? 0))
                if t >= 20, !opened { opened = true; write("# opening panel (NSPanel stand-in)"); showStandIn(model) }
                if t >= 40, !closed { closed = true; write("# closing panel (orderOut)"); standIn?.orderOut(nil) }
                if t >= 62 {
                    write("# done")
                    child?.terminate()
                    exit(0)
                }
            }
        }
        RunLoop.main.add(timer, forMode: .common)
    }

    /// MenuBarExtra has no API to open its window and its status button has no target/action,
    /// so the panel can't be opened from code. Stand-in: the same MenuView in an NSPanel,
    /// shown with orderFrontRegardless and hidden with orderOut, as MenuBarExtra does.
    nonisolated(unsafe) private static var standIn: NSPanel?

    @MainActor
    private static func showStandIn(_ model: AppModel) {
        let panel = NSPanel(contentRect: NSRect(x: 200, y: 300, width: 320, height: 200),
                            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView], backing: .buffered, defer: false)
        panel.titlebarAppearsTransparent = true
        panel.isReleasedWhenClosed = false
        panel.level = .statusBar
        panel.contentView = NSHostingView(rootView: MenuView().environment(model))
        panel.orderFrontRegardless()
        standIn = panel
    }

    /// Clicks our status item, as the user would (opens or closes the panel).
    @MainActor
    private static func togglePanel() {
        func find(_ v: NSView?) -> NSStatusBarButton? {
            guard let v else { return nil }
            if let b = v as? NSStatusBarButton { return b }
            for s in v.subviews { if let b = find(s) { return b } }
            return nil
        }
        NSApp.activate()   // as AppModel.openPanel does
        for w in NSApp.windows where w.className.contains("NSStatusBarWindow") {
            if w.isVisible, let b = find(w.contentView) { b.performClick(nil); return }
        }
        write("# status button not found")
    }

    private static func write(_ line: String) {
        out?.write(Data((line + "\n").utf8))
    }

    private static func processCPU() -> Double {
        var r = rusage()
        getrusage(RUSAGE_SELF, &r)
        return Double(r.ru_utime.tv_sec + r.ru_stime.tv_sec) + Double(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6
    }

    private static func threadCPU(_ thread: thread_act_t) -> Double {
        var info = thread_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<thread_basic_info_data_t>.size / MemoryLayout<integer_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count)
            }
        }
        guard kr == KERN_SUCCESS else { return 0 }
        return Double(info.user_time.seconds) + Double(info.system_time.seconds)
            + Double(info.user_time.microseconds + info.system_time.microseconds) / 1e6
    }

    // MARK: Sender child

    /// `Telemic --perf-sender <port> <seconds>`: streams a tone whose loudness keeps moving
    /// (so the meter changes every tick, like speech) to 127.0.0.1:<port>.
    static func runSender() -> Int32 {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "--perf-sender"), i + 2 < args.count,
              let port = UInt16(args[i + 1]), let seconds = Double(args[i + 2]) else { return 2 }
        let sender = SenderEngine()
        sender.setTarget(Endpoint(host: "127.0.0.1", port: port))
        sender.start()
        var phase = 0.0, n = 0
        let end = Date().addingTimeInterval(seconds)
        var next = Date()
        while Date() < end {
            n += 1
            let amp = Float(0.05 + 0.25 * (0.5 + 0.5 * sin(Double(n) * 0.37)))
            let chunk = (0..<960).map { _ -> Float in
                phase += 2 * .pi * 440 / Audio.sampleRate
                return amp * Float(sin(phase))
            }
            sender.pushAsync(chunk)
            next = next.addingTimeInterval(0.02)
            RunLoop.main.run(until: next)
        }
        sender.stop()
        return 0
    }
}
