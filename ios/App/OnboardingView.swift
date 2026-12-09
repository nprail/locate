import SwiftUI

/// Connect to a server, then sign in or join with an invite link.
struct OnboardingView: View {
    @Environment(AppModel.self) private var model
    @State private var address = ""
    @State private var server: URL?
    @State private var needsSetup = false
    @State private var error: String?
    @State private var busy = false
    @State private var showScanner = false

    var body: some View {
        NavigationStack {
            if let server {
                AuthView(server: server, needsSetup: needsSetup, initialInvite: pendingInvite, back: { self.server = nil; pendingInvite = nil })
            } else {
                Form {
                    Section {
                        VStack(spacing: 8) {
                            Image(systemName: "flame.circle.fill").font(.system(size: 56)).foregroundStyle(Color.hearth)
                            Text("Hearth Locate").font(.title.bold())
                            Text("Private location sharing for your family, on a server you run.").font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        }.frame(maxWidth: .infinity).padding(.vertical, 8)
                    }
                    .listRowBackground(Color.clear)

                    Section {
                        TextField("Server address", text: $address)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                            .onSubmit { Task { await connect(address) } }
                        Button { Task { await connect(address) } } label: { HStack { Text("Continue"); if busy { ProgressView() } } }
                            .disabled(address.trimmingCharacters(in: .whitespaces).isEmpty || busy)
                    } header: { Text("Your server") } footer: {
                        Text("For example locate.example.com. Have an invite? Scan its QR code instead.")
                    }
                    if let error { Section { Text(error).foregroundStyle(.red) } }
                    Section {
                        Button { showScanner = true } label: { Label("Scan invite QR code", systemImage: "qrcode.viewfinder") }
                    }
                }
                .sheet(isPresented: $showScanner) {
                    QRScannerView { code in
                        showScanner = false
                        Task { await handleInvite(code) }
                    }
                }
            }
        }
    }

    private func connect(_ text: String) async {
        busy = true; error = nil
        defer { busy = false }
        do {
            let (url, config) = try await model.checkServer(text)
            needsSetup = config.needsSetup
            server = url
        } catch { self.error = error.localizedDescription }
    }

    /// An invite QR code holds https://host/join/inv_…; the app can't open it as a link, so go straight to the join form.
    private func handleInvite(_ code: String) async {
        guard let invite = InviteLink(code) else { error = "That QR code isn't a Hearth Locate invite."; return }
        pendingInvite = invite.token
        await connect(invite.server.absoluteString)
    }
    @State private var pendingInvite: String?
}

/// "https://host[:port][/prefix]/join/inv_abc" → server URL and invite token.
struct InviteLink {
    let server: URL
    let token: String

    init?(_ text: String) {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let range = s.range(of: "/join/"), let url = URL(string: String(s[..<range.lowerBound])), url.host != nil else { return nil }
        let token = String(s[range.upperBound...]).split(whereSeparator: { "/?#".contains($0) }).first.map(String.init) ?? ""
        guard token.hasPrefix("inv_") else { return nil }
        self.server = url
        self.token = token
    }
}

struct AuthView: View {
    @Environment(AppModel.self) private var model
    let server: URL
    let needsSetup: Bool
    let initialInvite: String?
    let back: () -> Void

    enum Mode: String, CaseIterable { case signIn = "Sign in", join = "Join with invite" }
    @State private var mode: Mode
    @State private var invite: String
    @State private var name = ""
    @State private var username = ""
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false
    @State private var showScanner = false

    init(server: URL, needsSetup: Bool, initialInvite: String?, back: @escaping () -> Void) {
        self.server = server; self.needsSetup = needsSetup; self.initialInvite = initialInvite; self.back = back
        _mode = State(initialValue: initialInvite == nil ? .signIn : .join)
        _invite = State(initialValue: initialInvite ?? "")
    }

    var body: some View {
        Form {
            if needsSetup {
                Section {
                    Text("This server hasn't been set up yet. Open it in a web browser to create the household and admin account, then come back.")
                    Link("Open \(server.host ?? "server")", destination: server)
                }
            } else {
                Section { Picker("", selection: $mode) { ForEach(Mode.allCases, id: \.self) { Text($0.rawValue) } }.pickerStyle(.segmented) }
                    .listRowBackground(Color.clear)
                Section {
                    if mode == .join {
                        HStack {
                            TextField("Invite link", text: $invite).textInputAutocapitalization(.never).autocorrectionDisabled()
                            Button { showScanner = true } label: { Image(systemName: "qrcode.viewfinder") }.buttonStyle(.borderless)
                        }
                        TextField("Your name", text: $name).textContentType(.name)
                    }
                    TextField("Username", text: $username).textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.username)
                    SecureField("Password", text: $password).textContentType(mode == .join ? .newPassword : .password)
                } footer: { if mode == .join { Text("Password must be at least 8 characters.") } }
                if let error { Section { Text(error).foregroundStyle(.red) } }
                Section {
                    Button { Task { await submit() } } label: { HStack { Text(mode == .join ? "Create account" : "Sign in"); if busy { ProgressView() } } }
                        .disabled(busy || username.isEmpty || password.isEmpty || (mode == .join && (invite.isEmpty || name.isEmpty)))
                }
            }
        }
        .navigationTitle(server.host ?? "Server")
        .toolbar { ToolbarItem(placement: .topBarLeading) { Button("Change server", action: back) } }
        .sheet(isPresented: $showScanner) { QRScannerView { code in invite = code; showScanner = false } }
    }

    private func submit() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            if mode == .join {
                // Accept a full link or a bare token.
                let token = InviteLink(invite)?.token ?? invite.trimmingCharacters(in: .whitespaces)
                try await model.join(server: server, invite: token, name: name, username: username.lowercased(), password: password)
            } else {
                try await model.signIn(server: server, username: username.lowercased(), password: password)
            }
        } catch { self.error = error.localizedDescription }
    }
}
