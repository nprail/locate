import CoreLocation
import SwiftUI
import UserNotifications

/// "Why am I not updating?" Every common cause of silent location sharing, in one place.
struct DiagnosticsView: View {
    @Environment(AppModel.self) private var model
    @State private var notifications = "…"
    @State private var flushing = false

    private var loc: LocationService { model.location }
    private var q: UploadQueue { model.queue }

    private enum Level { case ok, warn, bad }
    private func row(_ title: String, _ value: String, _ level: Level, hint: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(title)
                Spacer()
                Text(value).foregroundStyle(level == .ok ? Color.green : level == .warn ? .orange : .red)
            }
            if let hint, level != .ok { Text(hint).font(.footnote).foregroundStyle(.secondary) }
        }
    }

    var body: some View {
        Form {
            Section("Location") {
                switch loc.authorization {
                case .authorizedAlways: row("Permission", "Always", .ok)
                case .authorizedWhenInUse: row("Permission", "While using", .warn, hint: "Sharing stops when the app is closed. Choose “Always” in Settings → Hearth Locate → Location.")
                case .notDetermined: row("Permission", "Not asked yet", .warn, hint: "Open Fix location permission on the previous screen.")
                default: row("Permission", "Denied", .bad, hint: "Enable location for Hearth Locate in the Settings app.")
                }
                row("Precise location", loc.accuracyAuthorization == .fullAccuracy ? "On" : "Off", loc.accuracyAuthorization == .fullAccuracy ? .ok : .bad,
                    hint: "Approximate location is too coarse for places. Turn on Precise Location in Settings.")
                row("Location updates", loc.running ? "Running" : "Stopped", loc.running ? .ok : (model.store.me?.isPaused == true ? .warn : .bad),
                    hint: model.store.me?.isPaused == true ? "Sharing is paused." : "Check permission above.")
                row("Last fix", loc.lastFix.map { $0.timestamp.formatted(.relative(presentation: .numeric)) } ?? "None yet",
                    loc.lastFix == nil ? .warn : .ok, hint: "Move around outdoors; the first fix can take a minute.")
                if let fix = loc.lastFix { LabeledContent("Accuracy", value: "±\(Int(fix.horizontalAccuracy)) m") }
            }

            Section("Device") {
                row("Low Power Mode", ProcessInfo.processInfo.isLowPowerModeEnabled ? "On" : "Off",
                    ProcessInfo.processInfo.isLowPowerModeEnabled ? .warn : .ok, hint: "Low Power Mode can delay background location updates.")
                row("Background App Refresh", UIApplication.shared.backgroundRefreshStatus == .available ? "On" : "Off",
                    UIApplication.shared.backgroundRefreshStatus == .available ? .ok : .warn, hint: "Turn it on in Settings → General → Background App Refresh.")
                row("Notifications", notifications, notifications == "Allowed" ? .ok : .warn, hint: "Allow notifications to get arrive/leave alerts.")
                LabeledContent("Push registration", value: model.pushStatus)
            }

            Section("Upload") {
                row("Live connection", model.store.connected ? "Connected" : "Offline", model.store.connected ? .ok : .warn)
                LabeledContent("Waiting to upload", value: "\(q.pending.count) fixes")
                LabeledContent("Last upload", value: q.lastUploadAt.map { $0.formatted(.relative(presentation: .numeric)) } ?? "Never")
                if let e = q.lastError { Text(e).font(.footnote).foregroundStyle(.red) }
                Button(flushing ? "Uploading…" : "Upload now") {
                    flushing = true
                    Task { await q.flush(); flushing = false }
                }.disabled(flushing || q.pending.isEmpty)
            }

            Section("Recent activity") {
                ForEach(Array(loc.log.reversed().enumerated()), id: \.offset) { _, line in Text(line).font(.system(.footnote, design: .monospaced)) }
                if loc.log.isEmpty { Text("Nothing yet").foregroundStyle(.secondary) }
            }
        }
        .navigationTitle("Diagnostics")
        .task {
            let s = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            notifications = s == .authorized || s == .provisional ? "Allowed" : s == .notDetermined ? "Not asked" : "Denied"
        }
    }
}
