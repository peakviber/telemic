import Foundation
import Sparkle

let versions = ["801", "10000", "1000000000001", "1000000000002",
                "1000000999999", "1000001000001", "1001000000001"]
let comparator = SUStandardVersionComparator.default
for (older, newer) in zip(versions, versions.dropFirst()) {
    let result = comparator.compareVersion(older, toVersion: newer)
    guard result == .orderedAscending else {
        FileHandle.standardError.write(Data("Expected \(older) < \(newer), got \(result.rawValue)\n".utf8))
        exit(1)
    }
    print("\(older) < \(newer)")
}
