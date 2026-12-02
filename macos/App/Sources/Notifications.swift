import AppKit
import UserNotifications

/// Only one Telemic runs at a time: two would fight over the receiver port and the driver.
enum SingleInstance {
    static let showPanel = Notification.Name("com.peakviber.telemic.showPanel")

    /// If another copy is already running, asks it to show its panel and returns true
    /// (the caller then quits).
    static func handOffToRunningCopy() -> Bool {
        guard let id = Bundle.main.bundleIdentifier else { return false }
        let me = ProcessInfo.processInfo.processIdentifier
        let others = NSRunningApplication.runningApplications(withBundleIdentifier: id).filter { $0.processIdentifier != me }
        guard !others.isEmpty else { return false }
        DistributedNotificationCenter.default().postNotificationName(showPanel, object: nil, userInfo: nil, deliverImmediately: true)
        return true
    }
}

/// "Sender X wants to connect" with Allow / Deny right in the notification.
final class PendingNotifier: NSObject, UNUserNotificationCenterDelegate {
    static let category = "telemic.pending"
    var onDecision: ((UUID, Bool) -> Void)?
    /// Clicking the notification itself opens the menu bar panel, where the request is on top.
    var onOpen: (() -> Void)?
    private var authorized = false

    override init() {
        super.init()
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let allow = UNNotificationAction(identifier: "allow", title: L("允许", "Allow"), options: [])
        let deny = UNNotificationAction(identifier: "deny", title: L("拒绝", "Deny"), options: [.destructive])
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.category, actions: [allow, deny],
                                                                 intentIdentifiers: [], options: [])])
    }

    func post(id: UUID, name: String, fingerprint: String) {
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let c = UNMutableNotificationContent()
            c.title = L("\(name) 请求连接", "\(name) wants to connect")
            c.body = L("指纹 \(fingerprint)。允许后它的声音会进入 Telemic。",
                       "Fingerprint \(fingerprint). If allowed, its audio goes into Telemic.")
            c.sound = .default
            c.categoryIdentifier = Self.category
            c.userInfo = ["id": id.uuidString]
            center.add(UNNotificationRequest(identifier: id.uuidString, content: c, trigger: nil))
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler done: @escaping () -> Void) {
        defer { done() }
        let id = (response.notification.request.content.userInfo["id"] as? String).flatMap(UUID.init(uuidString:))
        switch (response.actionIdentifier, id) {
        case ("allow", let id?): DispatchQueue.main.async { self.onDecision?(id, true) }
        case ("deny", let id?): DispatchQueue.main.async { self.onDecision?(id, false) }
        default: DispatchQueue.main.async { self.onOpen?() }
        }
    }
}
