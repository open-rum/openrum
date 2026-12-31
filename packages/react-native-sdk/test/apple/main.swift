// Host-side test for the real queue and crash marker, without UIKit or an RN runtime.
// The test driver launches a separate process for each intentional termination.
import Foundation

let scope = CommandLine.arguments[1]
let store = ORReportStore(scope: scope)
let state = #"{"sampled":true,"context":{"session_id":"previous","dist":"ios-42"}}"#
func reports() throws -> [[String: Any]] {
    try JSONSerialization.jsonObject(with: Data(store.pending().utf8)) as! [[String: Any]]
}
switch CommandLine.arguments[2] {
case "signal", "exception":
    store.update(state)
    store.checkpoint(true, warning: 0)
    ORInstall(store.markerPath)
    if CommandLine.arguments[2] == "exception" {
        NSException(name: NSExceptionName("CheckoutException"), reason: "private reason").raise()
    }
    preconditionFailure("intentional test trap")
case "disabled":
    ORInstall(store.markerPath)
    ORUninstall()
    fatalError("trap after removal")
case "verify-disabled":
    precondition(ORReadMarker(store.markerPath) == nil)
    store.clearContext()
case "verify":
    let crash = ORReadMarker(store.markerPath) as? [String: Any]
    precondition(crash?["kind"] as? String == CommandLine.arguments[3])
    precondition(!(crash?["stack"] as? String ?? "").isEmpty)
    store.recover(crash)
    store.recover(nil)
    let pending = try reports()
    precondition(pending.count == 2)
    precondition(!store.pending().contains("private reason"))
    precondition(ORReportStore(scope: scope + "-other").pending() == "[]")
    let restarted = ORReportStore(scope: scope)
    for report in pending {
        let snapshot = report["snapshot"] as! [String: Any]
        let context = snapshot["context"] as! [String: Any]
        precondition(context["dist"] as? String == "ios-42")
        let id = report["id"] as! String
        precondition(restarted.pending().contains(id))
        restarted.acknowledge(id)
    }
    precondition(restarted.pending() == "[]")
    store.update(state)
    store.checkpoint(true, warning: Date().timeIntervalSince1970)
    store.recover(nil)
    precondition(store.pending().contains("suspected_oom"))
    store.purge()
    precondition(store.pending() == "[]")
default:
    fatalError("unknown mode")
}
