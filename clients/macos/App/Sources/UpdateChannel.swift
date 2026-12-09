enum UpdateChannel: String {
    case stable, alpha

    static func defaultChannel(for version: String?) -> Self {
        version?.contains("-alpha") == true ? .alpha : .stable
    }
}
