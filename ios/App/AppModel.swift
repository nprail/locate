import Foundation
import Observation
import UIKit
import UserNotifications

/// App-wide state and wiring: who is signed in, and the services that run while signed in.
@Observable @MainActor
final class AppModel {
    static let shared = AppModel()

    private(set) var credentials: Credentials?
    let store = Store()
    let queue = UploadQueue()
    let location = LocationService()
    var pushToken: String?
    var pushStatus: String = "Not registered"
    var onboardingDone: Bool = UserDefaults.standard.bool(forKey: "onboardingDone") {
        didSet { UserDefaults.standard.set(onboardingDone, forKey: "onboardingDone") }
    }

    var api: APIClient? { credentials.map { APIClient(baseURL: $0.server, token: $0.token) } }
    var isSignedIn: Bool { credentials != nil }

    enum Sharing { case active, paused, needsPermission, starting }
    var sharing: Sharing {
        if store.me?.isPaused == true { return .paused }
        if location.authorization == .authorizedAlways { return .active }
        return location.authorization == .notDetermined ? .starting : .needsPermission
    }

    private init() {
        credentials = Keychain.load()
        location.onFix = { [weak self] fix in
            Task { @MainActor in self?.queue.add(fix) }
        }
        location.onAuthorizationChange = { [weak self] in Task { @MainActor in self?.syncLocationState() } }
        queue.permission = { [weak self] in self?.location.permissionName }
        queue.onPaused = { [weak self] in Task { await self?.store.reload() } }
        queue.onUnauthorized = { [weak self] in Task { @MainActor in self?.signOut() } }
        store.onMeChanged = { [weak self] _ in self?.syncLocationState() }
        if credentials != nil { startServices() }
    }

    // MARK: Sign in / out

    /// Normalise what the user typed ("home.example.com") and make sure it's a CirclePin server.
    func checkServer(_ text: String) async throws -> (URL, AppConfig) {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !s.contains("://") { s = "https://" + s }
        guard let url = URL(string: s), url.host != nil else { throw APIError(status: 0, code: "bad_url", message: "That doesn't look like a server address.") }
        do {
            let config: AppConfig = try await APIClient(baseURL: url).get("/v1/config")
            return (url, config)
        } catch is DecodingError {
            throw APIError(status: 0, code: "not_circlepin", message: "That server doesn't look like CirclePin.")
        }
    }

    private struct Device: Encodable { var name = UIDevice.current.name; var platform = "ios" }
    private struct LoginBody: Encodable { var username: String; var password: String; var device = Device() }
    private struct JoinBody: Encodable { var name: String; var username: String; var password: String; var device = Device() }

    func signIn(server: URL, username: String, password: String) async throws {
        let res: SessionResponse = try await APIClient(baseURL: server).send("POST", "/v1/auth/login", LoginBody(username: username, password: password))
        finishSignIn(server: server, res)
    }

    func join(server: URL, invite: String, name: String, username: String, password: String) async throws {
        let res: SessionResponse = try await APIClient(baseURL: server).send("POST", "/v1/invites/\(invite)/accept", JoinBody(name: name, username: username, password: password))
        finishSignIn(server: server, res)
    }

    private func finishSignIn(server: URL, _ res: SessionResponse) {
        let c = Credentials(server: server, token: res.token, userId: res.user.id)
        Keychain.save(c)
        credentials = c
        startServices()
    }

    func signOut() {
        if let api { Task { try? await api.send("POST", "/v1/auth/logout") } }
        location.stop()
        store.stop()
        queue.clear()
        queue.api = nil
        Keychain.delete()
        credentials = nil
        onboardingDone = false
    }

    // MARK: Services

    private func startServices() {
        guard let api, let credentials else { return }
        queue.api = api
        store.start(api: api, meId: credentials.userId)
        Task {
            await store.reload()
            syncLocationState()
            await registerDevice()
        }
    }

    /// Called when the app comes to the foreground: get a fresh position and send anything waiting.
    func didBecomeActive() {
        guard isSignedIn else { return }
        syncLocationState()
        location.refresh()
        queue.flushSoon(after: 1)
    }

    /// Start or stop location to match the pause state and permission. Idempotent.
    func syncLocationState() {
        guard isSignedIn else { return }
        if store.me?.isPaused == true { location.stop() } else { location.start() }
        location.monitor(places: store.places)
        Task { await registerDevice() }
    }

    func setPaused(_ paused: Bool) async throws {
        let _: Member = try await api!.send("PUT", "/v1/me/sharing", ["paused": paused])
        await store.reload()
        syncLocationState()
    }

    // MARK: Push

    func requestNotifications() async {
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        pushStatus = granted ? "Registering…" : "Notifications off"
        if granted { UIApplication.shared.registerForRemoteNotifications() }
    }

    /// Tell the server about this device: location permission and push token.
    func registerDevice() async {
        guard let api else { return }
        var body: [String: String?] = [:]
        if let p = location.permissionName { body["location_permission"] = p }
        if let t = pushToken { body["push_provider"] = "apns"; body["push_target"] = t }
        guard !body.isEmpty else { return }
        try? await api.send("PATCH", "/v1/devices/me", body)
        if pushToken != nil { pushStatus = "Registered" }
    }

    func didRegisterForPush(token: Data) {
        pushToken = token.map { String(format: "%02x", $0) }.joined()
        Task { await registerDevice() }
    }
}
