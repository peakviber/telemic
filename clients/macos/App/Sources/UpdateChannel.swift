import Foundation

enum UpdateChannel: String {
    case stable, alpha

    static let defaultsKey = "updateChannel"

    static func defaultChannel(for version: String?) -> Self {
        version?.contains("-alpha") == true ? .alpha : .stable
    }

    static func load(from defaults: UserDefaults, version: String?) -> Self {
        if let channel = defaults.string(forKey: defaultsKey).flatMap(Self.init(rawValue:)) {
            return channel
        }
        let channel = defaultChannel(for: version)
        defaults.set(channel.rawValue, forKey: defaultsKey)
        return channel
    }
}
