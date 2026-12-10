import SwiftUI

/// Profile photos. The server needs the bearer token to serve them, so they are fetched here and kept by
/// member id and `avatarAt`: a new photo has a new key, so nothing is ever stale.
@MainActor final class AvatarStore {
    static let shared = AvatarStore()
    private let cache = NSCache<NSString, UIImage>()
    private var loading: [String: Task<UIImage?, Never>] = [:]

    private func key(_ m: Member) -> String? { m.avatarAt.map { "\(m.id)|\($0.timeIntervalSince1970)" } }

    func cached(_ m: Member) -> UIImage? { key(m).flatMap { cache.object(forKey: $0 as NSString) } }

    func image(for m: Member, api: APIClient?) async -> UIImage? {
        guard let key = key(m), let at = m.avatarAt else { return nil }
        if let hit = cache.object(forKey: key as NSString) { return hit }
        if let task = loading[key] { return await task.value }
        guard let api else { return nil }
        let task = Task<UIImage?, Never> {
            guard let data = try? await api.getData("/v1/members/\(m.id)/avatar?v=\(Int(at.timeIntervalSince1970 * 1000))") else { return nil }
            return UIImage(data: data)
        }
        loading[key] = task
        let image = await task.value
        loading[key] = nil
        if let image { cache.setObject(image, forKey: key as NSString) }
        return image
    }
}

/// Centre-crop to a square and shrink to 256 px, as a JPEG small enough for the server's limit.
func avatarJPEG(from data: Data) -> Data? {
    guard let image = UIImage(data: data) else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let side = min(image.size.width, image.size.height)
    let scaled = UIGraphicsImageRenderer(size: CGSize(width: 256, height: 256), format: format).image { _ in
        let k = 256 / side
        image.draw(in: CGRect(x: -(image.size.width - side) / 2 * k, y: -(image.size.height - side) / 2 * k,
                              width: image.size.width * k, height: image.size.height * k))
    }
    return scaled.jpegData(compressionQuality: 0.85)
}
