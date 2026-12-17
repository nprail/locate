import Foundation

// Shapes of the server API (docs/openapi.yaml). Shared with the notification extension.
// The server uses snake_case; JSON.decoder converts to camelCase.

enum Role: String, Codable { case admin, member, child }

struct MemberLocation: Codable, Hashable {
    var lat: Double
    var lon: Double
    var accuracy: Double?
    var speed: Double?
    var heading: Double?   // degrees clockwise from north, as the phone reported it; nil when it had no course
    var battery: Double?   // 0...1
    var at: Date
}

struct Member: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var role: Role
    var pausedAt: Date?
    var avatarAt: Date? // when the profile photo last changed; nil = no photo (also the cache key)
    var stale: Bool
    var locationPermission: String?
    var placeIds: [String]
    var tripSince: Date? // set while the person is on a trip
    var location: MemberLocation?
    var isPaused: Bool { pausedAt != nil }
}

struct Place: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var lat: Double
    var lon: Double
    var radiusM: Int
}

struct EventItem: Codable, Identifiable, Hashable {
    var id: String
    var userId: String
    var placeId: String?
    var placeName: String?
    var type: String
    var ts: Date
}

/// One location fix, as uploaded (and as returned by the history endpoint).
struct Fix: Codable, Hashable {
    var ts: Date
    var lat: Double
    var lon: Double
    var accuracy: Double?
    var speed: Double?
    var battery: Double?
    var source: String?
    var heading: Double? = nil // GPS course, degrees clockwise from north; nil when invalid
}

struct HouseholdSettings: Codable {
    var name: String
    var retentionDays: Int
    var tripRetentionDays: Int?
    var staleMinutes: Int
    var units: Units? // absent from servers older than the units setting; those are metric
}

enum TripMode: String, Codable { case walk, bike, drive }

/// A trip derived by the server from position fixes. `mode` is nil until the trip ends.
struct Trip: Codable, Identifiable, Hashable {
    var id: String
    var userId: String
    var status: String // "active" or "done"
    var mode: TripMode?
    var startedAt: Date
    var endedAt: Date?
    var distanceM: Double
    var maxSpeed: Double // m/s
    var startLat: Double
    var startLon: Double
    var startPlace: String?
    var endLat: Double?
    var endLon: Double?
    var endPlace: String?
    var isActive: Bool { status == "active" }
}

/// GET /v1/members/{id}/eta: drive time from you to them. `estimate` is a straight-line guess; `route` a real route.
struct Eta: Decodable { var minutes: Int; var distanceM: Double; var method: String }

/// GET /v1/trips/{id} adds the simplified path, as [lat, lon] pairs.
struct TripPath: Decodable { var path: [[Double]] }
struct AppConfig: Codable { var needsSetup: Bool }
struct UserRef: Codable { var id: String; var name: String; var role: Role }
struct SessionResponse: Codable { var token: String; var deviceId: String; var user: UserRef }
struct InviteInfo: Codable { var role: Role; var householdName: String }
struct PositionsResponse: Codable { var accepted: Int; var paused: Bool }

enum JSON {
    private static func parse(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        d.dateDecodingStrategy = .custom { decoder in
            let s = try decoder.singleValueContainer().decode(String.self)
            guard let date = parse(s) else {
                throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Bad date \(s)"))
            }
            return date
        }
        return d
    }()

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        e.dateEncodingStrategy = .custom { date, encoder in
            let f = ISO8601DateFormatter()
            f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            var c = encoder.singleValueContainer()
            try c.encode(f.string(from: date))
        }
        return e
    }()
}
