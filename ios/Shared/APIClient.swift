import Foundation

struct APIError: LocalizedError {
    var status: Int
    var code: String
    var message: String
    var errorDescription: String? { message }
}

private struct ErrorBody: Decodable { var error: String?; var message: String? }
private struct AnyEncodable: Encodable {
    let wrapped: any Encodable
    func encode(to encoder: Encoder) throws { try wrapped.encode(to: encoder) }
}

/// Thin typed wrapper over the REST API. No state beyond the server URL and token.
struct APIClient {
    var baseURL: URL
    var token: String?

    private func perform(_ method: String, _ path: String, _ body: (any Encodable)?, raw: (data: Data, type: String)? = nil) async throws -> Data {
        guard let url = URL(string: path, relativeTo: baseURL) else { throw APIError(status: 0, code: "bad_url", message: "Bad URL") }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.httpMethod = method
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSON.encoder.encode(AnyEncodable(wrapped: body))
        }
        if let raw {
            req.setValue(raw.type, forHTTPHeaderField: "Content-Type")
            req.httpBody = raw.data
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let e = try? JSON.decoder.decode(ErrorBody.self, from: data)
            throw APIError(status: status, code: e?.error ?? "error", message: e?.message ?? "Request failed (\(status))")
        }
        return data
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        try JSON.decoder.decode(T.self, from: await perform("GET", path, nil))
    }

    func send<T: Decodable>(_ method: String, _ path: String, _ body: (any Encodable)? = nil) async throws -> T {
        try JSON.decoder.decode(T.self, from: await perform(method, path, body))
    }

    /// The response body as-is, for images.
    func getData(_ path: String) async throws -> Data { try await perform("GET", path, nil) }

    /// Send raw bytes (a profile photo) instead of JSON. For endpoints that answer 204.
    func put(_ path: String, data: Data, contentType: String) async throws {
        _ = try await perform("PUT", path, nil, raw: (data, contentType))
    }

    /// For endpoints that answer 204 No Content.
    func send(_ method: String, _ path: String, _ body: (any Encodable)? = nil) async throws {
        _ = try await perform(method, path, body)
    }
}
