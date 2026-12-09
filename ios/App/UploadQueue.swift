import Foundation
import Network
import Observation
import UIKit

private struct UploadBody: Encodable {
    var positions: [Fix]
    var locationPermission: String?
}

/// Offline-first position upload. Every fix is appended here (and saved to disk) first, then sent
/// in batches. The server de-duplicates by timestamp, so retrying is always safe.
@Observable @MainActor
final class UploadQueue {
    private(set) var pending: [Fix] = []
    private(set) var lastUploadAt: Date?
    private(set) var lastError: String?
    private(set) var uploading = false

    var api: APIClient?
    var permission: () -> String? = { nil }
    var onPaused: () -> Void = {}
    var onUnauthorized: () -> Void = {}

    private let maxPending = 5000
    private let batchSize = 200
    private var failures = 0
    private var flushTask: Task<Void, Never>?
    private let monitor = NWPathMonitor()
    private let fileURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "upload-queue.json")
    }()

    init() {
        if let data = try? Data(contentsOf: fileURL), let saved = try? JSON.decoder.decode([Fix].self, from: data) { pending = saved }
        // Back online: send whatever piled up.
        monitor.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in self?.flushSoon(after: 1) }
        }
        monitor.start(queue: .global(qos: .utility))
    }

    func add(_ fix: Fix) {
        pending.append(fix)
        if pending.count > maxPending { pending.removeFirst(pending.count - maxPending) }
        save()
        flushSoon(after: 10) // coalesce bursts of fixes into one request
    }

    func clear() { pending = []; save(); failures = 0; lastError = nil }

    func flushSoon(after seconds: Double) {
        guard flushTask == nil else { return }
        flushTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            self?.flushTask = nil
            await self?.flush()
        }
    }

    func flush() async {
        guard let api, !uploading, !pending.isEmpty else { return }
        uploading = true
        // Ask iOS for a few extra seconds if we get suspended mid-request.
        let bg = UIApplication.shared.beginBackgroundTask(withName: "upload-positions")
        defer { uploading = false; UIApplication.shared.endBackgroundTask(bg) }

        while !pending.isEmpty {
            let batch = Array(pending.prefix(batchSize))
            do {
                let res: PositionsResponse = try await api.send("POST", "/v1/positions", UploadBody(positions: batch, locationPermission: permission()))
                pending.removeFirst(min(batch.count, pending.count))
                save()
                failures = 0
                lastUploadAt = Date()
                lastError = nil
                if res.paused { clear(); onPaused(); return } // server says sharing is paused: drop the rest
            } catch let e as APIError where e.status == 401 {
                lastError = "Signed out by the server"
                onUnauthorized()
                return
            } catch let e as APIError where (400..<500).contains(e.status) && e.status != 429 {
                // A batch the server will never accept would block the queue forever: drop it.
                lastError = e.message
                pending.removeFirst(min(batch.count, pending.count))
                save()
            } catch {
                failures += 1
                lastError = error.localizedDescription
                flushSoon(after: min(300, pow(2, Double(failures)) * 5)) // exponential backoff
                return
            }
        }
    }

    private func save() {
        if let data = try? JSON.encoder.encode(pending) { try? data.write(to: fileURL, options: .atomic) }
    }
}
