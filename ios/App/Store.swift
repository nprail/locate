import Foundation
import Observation

private struct Envelope: Decodable { var type: String; var member: Member?; var event: EventItem? }

/// Household data (members, places, events), kept fresh by the server's WebSocket.
@Observable @MainActor
final class Store {
    var members: [Member] = []
    var places: [Place] = []
    var events: [EventItem] = []
    var settings: HouseholdSettings?
    var connected = false
    var meId: String?
    /// Called whenever my own member record changes (e.g. paused from the web app).
    var onMeChanged: ((Member) -> Void)?

    var me: Member? { members.first { $0.id == meId } }
    /// The household's unit system, for showing distances and speeds.
    var units: Units { settings?.units ?? .metric }
    func member(_ id: String) -> Member? { members.first { $0.id == id } }

    private var api: APIClient?
    private var socket: URLSessionWebSocketTask?
    private var loop: Task<Void, Never>?

    func start(api: APIClient, meId: String) {
        stop()
        self.api = api
        self.meId = meId
        loop = Task { [weak self] in
            // Connect, listen, and reconnect with a short pause until stopped.
            while !Task.isCancelled {
                await self?.runSocket()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    func stop() {
        loop?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
        connected = false
        members = []; places = []; events = []; settings = nil
    }

    func reload() async {
        guard let api else { return }
        async let m: [Member] = api.get("/v1/members")
        async let p: [Place] = api.get("/v1/places")
        async let e: [EventItem] = api.get("/v1/events?limit=100")
        async let s: HouseholdSettings = api.get("/v1/settings")
        if let m = try? await m { setMembers(m) }
        if let p = try? await p { places = p }
        if let e = try? await e { events = e }
        if let s = try? await s { settings = s }
    }

    private func setMembers(_ new: [Member]) {
        let before = me
        members = new
        if let me, me != before { onMeChanged?(me) }
    }

    private func runSocket() async {
        guard let api, let token = api.token,
              var comps = URLComponents(url: api.baseURL.appending(path: "v1/live"), resolvingAgainstBaseURL: false) else { return }
        comps.scheme = comps.scheme == "https" ? "wss" : "ws"
        guard let url = comps.url else { return }
        let task = URLSession.shared.webSocketTask(with: url)
        socket = task
        task.resume()
        do {
            // First message authenticates (tokens never go in the URL).
            try await task.send(.string(#"{"type":"auth","token":"\#(token)"}"#))
            while !Task.isCancelled {
                guard case .string(let text) = try await task.receive(), let data = text.data(using: .utf8),
                      let msg = try? JSON.decoder.decode(Envelope.self, from: data) else { continue }
                await handle(msg)
            }
        } catch {
            connected = false
        }
    }

    private func handle(_ msg: Envelope) async {
        switch msg.type {
        case "ready": connected = true; await reload() // resync after (re)connecting
        case "member.updated":
            guard let m = msg.member else { return }
            setMembers(members.contains { $0.id == m.id } ? members.map { $0.id == m.id ? m : $0 } : members + [m])
        case "members.changed": if let m: [Member] = try? await api?.get("/v1/members") { setMembers(m) }
        case "event.created": if let e = msg.event { events = ([e] + events.filter { $0.id != e.id }).prefix(200).map { $0 } }
        case "places.changed": if let p: [Place] = try? await api?.get("/v1/places") { places = p }
        case "settings.changed": if let s: HouseholdSettings = try? await api?.get("/v1/settings") { settings = s }
        default: break
        }
    }
}
