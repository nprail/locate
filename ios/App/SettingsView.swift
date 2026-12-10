import PhotosUI
import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var error: String?
    @State private var confirmSignOut = false
    @State private var busy = false
    @State private var picked: PhotosPickerItem?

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
                    PhotosPicker(selection: $picked, matching: .images) { Text(me?.avatarAt == nil ? "Add photo" : "Change photo") }
                        .disabled(busy)
                    if me?.avatarAt != nil { Button("Remove photo", role: .destructive) { Task { await setPhoto(nil) } }.disabled(busy) }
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
            .onChange(of: picked) { _, item in
                guard let item else { return }
                Task {
                    let data = try? await item.loadTransferable(type: Data.self)
                    picked = nil
                    guard let jpeg = data.flatMap(avatarJPEG(from:)) else { error = "Couldn't read that photo"; return }
                    await setPhoto(jpeg)
                }
            }
            .confirmationDialog("Sign out of Hearth Locate?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { model.signOut() }
            } message: { Text("This phone will stop sharing your location.") }
        }
    }

    /// nil removes the photo. The household sees the change over the live connection; we refresh to be sure.
    private func setPhoto(_ jpeg: Data?) async {
        busy = true; error = nil
        do {
            if let jpeg { try await model.api?.put("/v1/me/avatar", data: jpeg, contentType: "image/jpeg") }
            else { try await model.api?.send("DELETE", "/v1/me/avatar") }
            await model.store.reload()
        } catch { self.error = error.localizedDescription }
        busy = false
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
