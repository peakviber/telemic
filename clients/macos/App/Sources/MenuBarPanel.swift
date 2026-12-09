import AppKit
import SwiftUI

/// The panel that drops down from the menu bar item: a borderless window showing the SwiftUI
/// content on Liquid Glass.
///
/// The glass is the content's background, so SwiftUI sizes and animates both together with
/// `PanelAnimation`. The window takes its size from the content, keeping its top edge under
/// the menu bar: it grows at once and shrinks once the animation is done, so it never clips
/// the glass mid-animation.
@MainActor
final class MenuBarPanel: NSPanel {
    var onShow: (() -> Void)?
    var onClose: (() -> Void)?

    private static let cornerRadius: CGFloat = 16
    /// Space between the menu bar and the panel's top edge.
    private static let gap: CGFloat = 4
    /// Closest the panel gets to the screen's left or right edge.
    private static let margin: CGFloat = 8

    private weak var anchor: NSStatusBarButton?
    private var contentSize = CGSize.zero
    private var shrink: DispatchWorkItem?
    private var hosting: NSView!
    private var shadowLink: CADisplayLink?
    private var shadowUntil: CFTimeInterval = 0
    private var monitors: [Any] = []
    private var observers: [NSObjectProtocol] = []

    /// `layoutKey` changes whenever the content's layout does; the change animates with
    /// `PanelAnimation`, glass included.
    init<Content: View, Key: Equatable>(rootView: Content, layoutKey: @escaping () -> Key) {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        isFloatingPanel = true
        level = .statusBar
        collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary, .transient, .ignoresCycle]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        animationBehavior = .utilityWindow

        var sizeChanged: (CGSize) -> Void = { _ in }
        let hosting = NSHostingView(rootView: PanelContent(content: rootView, layoutKey: layoutKey,
                                                         cornerRadius: Self.cornerRadius) { sizeChanged($0) })
        hosting.sizingOptions = []
        hosting.autoresizingMask = [.width]
        let container = FlippedView()
        container.addSubview(hosting)
        contentView = container
        self.hosting = hosting
        sizeChanged = { [weak self] size in self?.contentSizeChanged(size) }
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    func show(below button: NSStatusBarButton) {
        anchor = button
        // Like the system's menu bar extras, the panel takes the keyboard without activating
        // the app, so the app in front stays in front.
        guard !isVisible else { makeKey(); return }
        onShow?()
        fitHostingToScreen()
        contentView?.layoutSubtreeIfNeeded()
        fitToContent()
        makeKeyAndOrderFront(nil)
        startWatching()
        // The status item clears its highlight on mouse up, so set it after the click is done.
        DispatchQueue.main.async { [weak self] in
            if self?.isVisible == true { button.highlight(true) }
        }
    }

    func dismiss() {
        guard isVisible else { return }
        stopWatching()
        shrink?.cancel()
        stopShadowTracking()
        orderOut(nil)
        anchor?.highlight(false)
        onClose?()
    }

    override func cancelOperation(_ sender: Any?) { dismiss() }

    // MARK: Sizing

    private func contentSizeChanged(_ size: CGSize) {
        guard size != contentSize else { return }
        contentSize = size
        guard isVisible, let target = targetFrame(for: size) else { return }
        shrink?.cancel()
        trackShadow()
        if target.height >= frame.height {
            setFrame(target, display: true)
        } else {
            let work = DispatchWorkItem { [weak self] in self?.fitToContent() }
            shrink = work
            DispatchQueue.main.asyncAfter(deadline: .now() + PanelAnimation.duration + 0.05, execute: work)
        }
    }

    /// The window shadow follows the glass's shape, which SwiftUI animates, so it's redrawn
    /// on every frame of the animation.
    private func trackShadow() {
        shadowUntil = CACurrentMediaTime() + PanelAnimation.duration + 0.05
        guard shadowLink == nil, let view = contentView else { return }
        let link = view.displayLink(target: self, selector: #selector(shadowTick(_:)))
        link.add(to: .main, forMode: .common)
        shadowLink = link
    }

    @objc private func shadowTick(_ link: CADisplayLink) {
        invalidateShadow()
        if CACurrentMediaTime() > shadowUntil { stopShadowTracking() }
    }

    private func stopShadowTracking() {
        shadowLink?.invalidate()
        shadowLink = nil
    }

    /// The SwiftUI content gets the whole height below the menu bar, so its own size never
    /// changes while it animates; the window shows just the part with the glass.
    private func fitHostingToScreen() {
        guard let screen = anchor?.window?.screen ?? NSScreen.main else { return }
        hosting.frame = NSRect(x: 0, y: 0, width: frame.width, height: screen.visibleFrame.height)
    }

    private func fitToContent() {
        if let frame = targetFrame(for: contentSize), frame != self.frame { setFrame(frame, display: true) }
    }

    /// Centered under the status item, clamped to its screen, top edge just below the menu bar.
    private func targetFrame(for size: CGSize) -> NSRect? {
        guard size.width > 0, size.height > 0,
              let button = anchor, let buttonWindow = button.window,
              let screen = buttonWindow.screen ?? NSScreen.main else { return nil }
        let item = buttonWindow.convertToScreen(button.convert(button.bounds, to: nil))
        let visible = screen.visibleFrame
        let top = min(item.minY, visible.maxY) - Self.gap
        var x = (item.midX - size.width / 2).rounded()
        x = max(visible.minX + Self.margin, min(x, visible.maxX - Self.margin - size.width))
        return NSRect(x: x, y: top - size.height, width: size.width, height: size.height)
    }

    // MARK: Closing

    private func startWatching() {
        // Clicks in other apps, the Dock, or another menu bar item.
        if let m = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown],
                                                     handler: { [weak self] _ in self?.dismiss() }) {
            monitors.append(m)
        }
        // Clicks in our own other windows (e.g. Sparkle's updater), which the global monitor misses.
        if let m = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown],
                                                    handler: { [weak self] event in
            if let self, NSApp.modalWindow == nil, let w = event.window, w !== self, w !== self.anchor?.window {
                self.dismiss()
            }
            return event
        }) {
            monitors.append(m)
        }
        // Esc, even while a text field has focus.
        if let m = NSEvent.addLocalMonitorForEvents(matching: .keyDown, handler: { [weak self] event in
            guard let self, event.window === self, event.keyCode == 53 else { return event }
            self.dismiss()
            return nil
        }) {
            monitors.append(m)
        }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.dismiss() }
        })
        // Cmd-Tab or the Dock bringing another app forward.
        observers.append(NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            guard app?.processIdentifier != ProcessInfo.processInfo.processIdentifier else { return }
            MainActor.assumeIsolated { self?.dismiss() }
        })
        observers.append(center.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.fitHostingToScreen()
                self.fitToContent()
            }
        })
    }

    private func stopWatching() {
        monitors.forEach(NSEvent.removeMonitor)
        monitors.removeAll()
        for o in observers {
            NotificationCenter.default.removeObserver(o)
            NSWorkspace.shared.notificationCenter.removeObserver(o)
        }
        observers.removeAll()
    }
}

private final class FlippedView: NSView {
    override var isFlipped: Bool { true }
}

/// The content on its glass, pinned to the top of the window. The glass is the content's
/// background, so SwiftUI lays out and animates both in the same pass.
private struct PanelContent<Content: View, Key: Equatable>: View {
    let content: Content
    let layoutKey: () -> Key
    let cornerRadius: CGFloat
    let onSize: (CGSize) -> Void

    var body: some View {
        content
            .background(GlassBackground(cornerRadius: cornerRadius))
            // Content moving in or out stays inside the glass while the glass animates.
            .clipShape(.rect(cornerRadius: cornerRadius))
            .animation(PanelAnimation.curve, value: layoutKey())
            .onGeometryChange(for: CGSize.self) { $0.size } action: { onSize($0) }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

private struct GlassBackground: NSViewRepresentable {
    let cornerRadius: CGFloat

    func makeNSView(context: Context) -> NSGlassEffectView {
        let view = NSGlassEffectView()
        view.cornerRadius = cornerRadius
        return view
    }

    func updateNSView(_ view: NSGlassEffectView, context: Context) {
        view.cornerRadius = cornerRadius
    }
}
