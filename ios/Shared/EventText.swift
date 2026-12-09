import Foundation

/// Human text for a timeline event. Used by the app and by the notification extension.
func describe(_ e: EventItem, name: String) -> String {
    switch e.type {
    case "arrive": return "\(name) arrived at \(e.placeName ?? "a place")"
    case "leave": return "\(name) left \(e.placeName ?? "a place")"
    case "paused": return "\(name) paused location sharing"
    case "resumed": return "\(name) resumed location sharing"
    case "stale": return "\(name) hasn't reported in a while"
    case "permission_revoked": return "\(name) turned off location permission"
    default: return "\(name): \(e.type)"
    }
}
