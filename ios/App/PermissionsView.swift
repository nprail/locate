import CoreLocation
import SwiftUI

/// Explains what the app needs and walks through the two-step iOS location prompt
/// ("While Using" first; iOS only offers "Always" afterwards), plus notifications.
struct PermissionsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let isOnboarding: Bool

    private var auth: CLAuthorizationStatus { model.location.authorization }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("To keep your family up to date, Hearth Locate needs your location even when the app is closed. Your location goes only to your own server, and you can pause sharing at any time.")
                }

                Section("1. Location") {
                    switch auth {
                    case .notDetermined:
                        Button("Allow location") { model.location.requestWhenInUse() }
                    case .authorizedWhenInUse:
                        Text("Almost there: choose Always so sharing works in the background.").font(.footnote).foregroundStyle(.secondary)
                        Button("Allow Always") { model.location.requestAlways() }
                        Button("Open Settings") { openSettings() }
                    case .authorizedAlways:
                        Label("Always allowed", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                    default:
                        Text("Location is turned off for Hearth Locate.").foregroundStyle(.red)
                        Button("Open Settings") { openSettings() }
                    }
                }

                Section("2. Notifications") {
                    Button("Allow notifications") { Task { await model.requestNotifications() } }
                    Text("Get a heads-up when someone arrives or leaves a place.").font(.footnote).foregroundStyle(.secondary)
                }

                Section {
                    Button(isOnboarding ? (auth == .authorizedAlways ? "Done" : "Not now") : "Close") {
                        if isOnboarding { model.onboardingDone = true; model.syncLocationState() } else { dismiss() }
                    }
                    .bold(auth == .authorizedAlways)
                }
            }
            .navigationTitle("Set up sharing")
        }
        .onChange(of: auth) { model.syncLocationState() }
    }
}
