import CryptoKit
import Foundation
import OpenRUMQueue

@objcMembers public final class ORReportStore: NSObject {
    let directory: URL
    let queue: FileEventQueue
    var contextURL: URL { directory.appendingPathComponent("snapshot") }
    public var markerPath: String { directory.appendingPathComponent("marker").path }
    var snapshot: [String: Any]?
    private var covered: String?

    public init(scope: String) {
        let digest = SHA256.hash(data: Data(scope.utf8)).map { String(format: "%02x", $0) }.joined()
        directory = FileEventQueue.defaultCacheDirectory().appendingPathComponent("rn/" + digest)
        queue = FileEventQueue(directory: directory, maxFiles: 32, maxBytes: 1_048_576)
        super.init()
    }

    public func recover(_ crash: [String: Any]?) {
        defer { clearContext() }
        guard let data = try? Data(contentsOf: contextURL),
              let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let last = state["snapshot"] as? [String: Any] else { return }
        let file = crash == nil ? contextURL.path : markerPath
        let attrs = try? FileManager.default.attributesOfItem(atPath: file)
        let time = attrs?[.modificationDate] as? Date ?? Date()
        var event = crash ?? [:]
        if crash == nil {
            guard state["active"] as? Bool == true else { return }
            let warning = state["warning"] as? Double ?? 0
            event["kind"] = warning > 0 && abs(time.timeIntervalSince1970 - warning) < 30
                && Date().timeIntervalSince1970 - warning < 300 ? "ios.suspected_oom" : "ios.unknown_exit"
        }
        save(event, snapshot: last, at: time, priority: crash != nil)
    }

    public func clearContext() {
        snapshot = nil
        try? FileManager.default.removeItem(at: contextURL)
        try? FileManager.default.removeItem(atPath: markerPath)
    }

    public func purge() { queue.clear() }

    public func update(_ json: String) {
        guard var state = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              state["sampled"] as? Bool == true,
              var context = state["context"] as? [String: Any],
              let session = context["session_id"] as? String else {
            snapshot = nil
            try? FileManager.default.removeItem(at: contextURL)
            return
        }
        var device = context["device"] as? [String: Any] ?? [:]
        if device["model"] == nil {
            var info = utsname()
            if uname(&info) == 0 {
                device["model"] = withUnsafeBytes(of: &info.machine) {
                    String(decoding: $0.prefix(while: { $0 != 0 }), as: UTF8.self)
                }
            }
        }
        device["manufacturer"] = device["manufacturer"] ?? "Apple"
        device["os_name"] = "iOS"
        context["device"] = device
        state["context"] = context
        snapshot = state
        if session != covered {
            covered = session
            save(["kind": "ios.monitored"], snapshot: state, at: Date(), priority: true)
        }
    }

    public func checkpoint(_ active: Bool, warning: Double) {
        guard let snapshot else { return }
        let state: [String: Any] = ["snapshot": snapshot, "active": active, "warning": warning]
        try? JSONSerialization.data(withJSONObject: state).write(to: contextURL, options: .atomic)
    }

    public func measure(_ kind: String, values: [String: NSNumber]) {
        guard let snapshot else { return }
        save(["kind": "ios." + kind, "measurements": values], snapshot: snapshot, at: Date(), priority: false)
    }

    private func save(_ report: [String: Any], snapshot: [String: Any], at: Date, priority: Bool) {
        var event = report
        event["snapshot"] = snapshot
        event["at"] = Int64(at.timeIntervalSince1970 * 1000)
        event["id"] = UUID().uuidString.lowercased()
        if let data = try? JSONSerialization.data(withJSONObject: event) {
            queue.enqueue(data: data, isCrash: priority, timestamp: at)
        }
    }

    public func pending() -> String {
        let items = queue.pendingFiles().compactMap { file -> String? in
            guard let data = queue.readData(at: file),
                  (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else {
                queue.remove(file)
                return nil
            }
            return String(data: data, encoding: .utf8)
        }
        return "[" + items.joined(separator: ",") + "]"
    }

    public func acknowledge(_ id: String) {
        for file in queue.pendingFiles() {
            guard let data = queue.readData(at: file),
                  let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  event["id"] as? String == id else { continue }
            queue.remove(file)
        }
    }
}
