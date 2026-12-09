import Foundation

enum UpdateChannel: String {
    case stable, alpha

    static let defaultsKey = "updateChannel"

    static func defaultChannel(for version: String?) -> Self {
        version?.contains("-alpha") == true ? .alpha : .stable
    }

    static func shouldOfferStable(from old: UpdateChannel, to new: UpdateChannel, installedVersion: String?) -> Bool {
        old == .alpha && new == .stable && defaultChannel(for: installedVersion) == .alpha
    }

    struct StableBuild {
        let version: String
        let url: URL
    }

    static func latestStable(inFeed data: Data) -> StableBuild? {
        let sparkle = "http://www.andymatuschak.org/xml-namespaces/sparkle"
        guard let document = try? XMLDocument(data: data, options: .nodeLoadExternalEntitiesNever),
              let root = document.rootElement(), root.name == "rss",
              let channel = root.elements(forName: "channel").first else { return nil }

        let stable = channel.elements(forName: "item").first { item in
            let channel = item.elements(forLocalName: "channel", uri: sparkle).first?.stringValue
            return channel?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true
        }
        guard let stable,
              let version = stable.elements(forLocalName: "shortVersionString", uri: sparkle).first?
                  .stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !version.isEmpty,
              let enclosure = stable.elements(forName: "enclosure").first?.attribute(forName: "url")?.stringValue,
              let url = URL(string: enclosure), url.scheme != nil else { return nil }
        return StableBuild(version: version, url: url)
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
