import Foundation
import Security

/// What the app (and the notification extension) need to talk to the server.
struct Credentials: Codable {
    var server: URL
    var token: String
    var userId: String
}

/// One keychain item, in an access group shared with the notification extension.
/// If the group entitlement is unavailable (unsigned simulator builds) we fall back to the app's own keychain.
enum Keychain {
    private static let service = "app.hearthlocate.credentials"
    private static var group: String? { Bundle.main.object(forInfoDictionaryKey: "KeychainAccessGroup") as? String }

    private static func query(group: String?) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        if let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    static func save(_ c: Credentials) {
        guard let data = try? JSONEncoder().encode(c) else { return }
        delete()
        for g in [group, nil] {
            var q = query(group: g)
            q[kSecValueData as String] = data
            // Available after first unlock so a background launch can still upload.
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            if SecItemAdd(q as CFDictionary, nil) == errSecSuccess { return }
        }
    }

    static func load() -> Credentials? {
        for g in [group, nil] {
            var q = query(group: g)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: AnyObject?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
               let c = try? JSONDecoder().decode(Credentials.self, from: data) { return c }
        }
        return nil
    }

    static func delete() {
        for g in [group, nil] { SecItemDelete(query(group: g) as CFDictionary) }
    }
}
