import CoreImage.CIFilterBuiltins
import SwiftUI

private struct Invite: Decodable { var url: String; var role: Role; var expiresAt: Date }
private struct RoleBody: Encodable { var role: Role }

/// Admin-only household management: invite people (link + QR), change roles, remove members.
/// Mirrors the People page of the web app.
struct PeopleView: View {
    @Environment(AppModel.self) private var model
    @State private var role: Role = .member
    @State private var invite: Invite?
    @State private var removing: Member?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        List {
            Section {
                Picker("Role", selection: $role) {
                    Text("Member").tag(Role.member)
                    Text("Child").tag(Role.child)
                    Text("Admin").tag(Role.admin)
                }
                if role == .child { Text("Pausing sharing alerts admins.").font(.footnote).foregroundStyle(.secondary) }
                Button("Create invite link") { Task { await createInvite() } }.disabled(busy)
                if let invite {
                    VStack(spacing: 12) {
                        QRCodeImage(text: invite.url).frame(width: 180, height: 180)
                        Text(invite.url).font(.caption.monospaced()).textSelection(.enabled)
                        Text("Single use. Expires \(invite.expiresAt.formatted(date: .abbreviated, time: .omitted)).")
                            .font(.caption).foregroundStyle(.secondary)
                        ShareLink(item: invite.url) { Label("Share link", systemImage: "square.and.arrow.up") }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                }
                if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            } header: { Text("Invite someone") }

            Section("Household") {
                ForEach(model.store.members) { m in
                    HStack(spacing: 12) {
                        AvatarView(member: m, size: 36)
                        Text(m.name)
                        Spacer()
                        if m.id == model.store.me?.id {
                            Text(m.role.rawValue.capitalized).foregroundStyle(.secondary)
                        } else {
                            Menu {
                                Picker("Role", selection: Binding(get: { m.role }, set: { r in Task { await change(m, r) } })) {
                                    Text("Member").tag(Role.member)
                                    Text("Child").tag(Role.child)
                                    Text("Admin").tag(Role.admin)
                                }
                                Button("Remove…", role: .destructive) { removing = m }
                            } label: {
                                HStack(spacing: 4) { Text(m.role.rawValue.capitalized); Image(systemName: "chevron.up.chevron.down").font(.caption) }
                                    .font(.subheadline)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("People")
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible) {
            Button("Remove", role: .destructive) { if let m = removing { Task { await remove(m) } } }
        } message: { Text("Their devices, history and events are deleted. This can't be undone.") }
    }

    private func run(_ work: () async throws -> Void) async {
        busy = true; error = nil
        do { try await work() } catch { self.error = error.localizedDescription }
        busy = false
    }

    private func createInvite() async {
        await run { if let api = model.api { invite = try await api.send("POST", "/v1/invites", RoleBody(role: role)) } }
    }

    private func change(_ m: Member, _ r: Role) async {
        await run { try await model.api?.send("PATCH", "/v1/members/\(m.id)", RoleBody(role: r)); await model.store.reload() }
    }

    private func remove(_ m: Member) async {
        await run { try await model.api?.send("DELETE", "/v1/members/\(m.id)"); await model.store.reload() }
    }
}

/// Crisp QR code for a string, drawn without interpolation so the modules stay sharp.
struct QRCodeImage: View {
    let text: String

    var body: some View {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        let ci = filter.outputImage ?? CIImage()
        let image = CIContext().createCGImage(ci, from: ci.extent).map { UIImage(cgImage: $0) } ?? UIImage()
        return Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
            .padding(8).background(Color.white).clipShape(RoundedRectangle(cornerRadius: 8))
    }
}
