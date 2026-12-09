import UserNotifications

/// Rewrites the generic push ("New activity") into real text. The push only carries an opaque
/// `event_id`; we fetch the event from the server so Apple and the relay never see names or places.
/// If anything fails, or iOS runs out of time, the generic text is shown.
final class NotificationService: UNNotificationServiceExtension {
    private var handler: ((UNNotificationContent) -> Void)?
    private var best: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        handler = contentHandler
        best = request.content.mutableCopy() as? UNMutableNotificationContent
        guard let best, let eventId = request.content.userInfo["event_id"] as? String, let creds = Keychain.load() else {
            return contentHandler(request.content)
        }
        Task {
            let api = APIClient(baseURL: creds.server, token: creds.token)
            if let event: EventItem = try? await api.get("/v1/events/\(eventId)"),
               let members: [Member] = try? await api.get("/v1/members") {
                best.title = "Hearth Locate"
                best.body = describe(event, name: members.first { $0.id == event.userId }?.name ?? "Someone")
            }
            contentHandler(best)
        }
    }

    // iOS is about to kill us (~30 s): deliver whatever we have.
    override func serviceExtensionTimeWillExpire() {
        if let best { handler?(best) }
    }
}
