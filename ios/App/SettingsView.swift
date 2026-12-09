import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var error: String?
    @State private var confirmSignOut = false
    @State private var busy = false

    private var me: Member? { model.store.me }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 12) {
                        if let me { AvatarView(member: me, size: 44) }
                        VStack(alignment: .leading) {
                            Text(me?.name ?? "…").font(.headline)
                            Text("\(model.store.settings?.name ?? "") · \(me?.role.rawValue.capitalized ?? "")").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }

                Section {
                    SharingBanner().frame(maxWidth: .infinity, alignment: .leading)
                    Toggle("Pause sharing", isOn: Binding(
                        get: { me?.isPaused ?? false },
                        set: { paused in Task { await setPaused(paused) } }))
                        .disabled(busy)
                    if me?.role == .child { Text("Admins are notified when you pause.").font(.footnote).foregroundStyle(.secondary) }
                    if let error { Text(error).font(.footnote).foregroundStyle(.red) }
                } header: { Text("Location sharing") } footer: {
                    Text("While paused, nothing is uploaded and everyone can see that you've paused.")
                }

                Section {
                    NavigationLink("Places") { PlacesView() }
                    if me?.role == .admin { NavigationLink("People") { PeopleView() } }
                    NavigationLink("Diagnostics") { DiagnosticsView() }
                    if model.location.authorization != .authorizedAlways {
                        Button("Fix location permission") { model.location.authorization == .notDetermined ? model.location.requestWhenInUse() : openSettings() }
                    }
                }

                Section("Server") {
                    LabeledContent("Address", value: model.credentials?.server.absoluteString ?? "")
                    LabeledContent("Live updates", value: model.store.connected ? "Connected" : "Reconnecting…")
                }

                Section {
                    Button("Sign out", role: .destructive) { confirmSignOut = true }
                } footer: {
                    Text("Admins manage places and people from the Me tab. Other household settings are in the web app.")
                }
            }
            .navigationTitle("Me")
            .confirmationDialog("Sign out of Hearth Locate?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { model.signOut() }
            } message: { Text("This phone will stop sharing your location.") }
        }
    }

    private func setPaused(_ paused: Bool) async {
        busy = true; error = nil
        do { try await model.setPaused(paused) } catch { self.error = error.localizedDescription }
        busy = false
    }
}

func openSettings() {
    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
}
