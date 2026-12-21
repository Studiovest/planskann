import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct PortalError: LocalizedError, Equatable { var status: Int; var message: String; var errorDescription: String? { message } }

/// Talks to any portal that follows docs/PORTAL-API.md.
struct PortalClient {
    var base: URL
    var key: String
    var session: URLSession = .shared

    struct RemoteProject: Codable, Identifiable, Hashable {
        var id: String
        var ref: String?, address: String?, postcode: String?, city: String?, unit: String?, first_floor: String?, style: String?, status: String?
        var rev: Int
    }
    struct Me: Codable { var organisation: String }
    struct Paired: Codable { var key: String; var organisation: String }
    struct Rev: Codable { var rev: Int }
    struct Delivered: Codable { struct Hook: Codable { var sent: Bool; var error: String? }; var status: String; var webhook: Hook }
    private struct Fail: Codable { var error: String }

    func url(_ path: [String], query: [URLQueryItem] = []) -> URL {
        var allowed = CharacterSet.alphanumerics; allowed.insert(charactersIn: "-._~")
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        c.percentEncodedPath = "/api/v1/" + path.map { $0.addingPercentEncoding(withAllowedCharacters: allowed) ?? "" }.joined(separator: "/")
        if !query.isEmpty { c.queryItems = query }
        return c.url!
    }
    private func send(_ method: String, _ url: URL, body: Data? = nil, type: String = "application/json", timeout: TimeInterval = 60) async throws -> Data {
        var r = URLRequest(url: url, timeoutInterval: timeout)
        r.httpMethod = method; r.httpBody = body
        if body != nil { r.setValue(type, forHTTPHeaderField: "Content-Type") }
        if !key.isEmpty { r.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        let (d, resp) = try await session.data(for: r)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw PortalError(status: code, message: (try? JSONDecoder().decode(Fail.self, from: d).error) ?? "Portalen svarte med feil \(code)") }
        return d
    }
    private func get<T: Decodable>(_ t: T.Type, _ u: URL) async throws -> T { try JSONDecoder().decode(t, from: await send("GET", u)) }

    static func pair(base: URL, code: String, device: String, session: URLSession = .shared) async throws -> Paired {
        let c = PortalClient(base: base, key: "", session: session)
        return try JSONDecoder().decode(Paired.self, from: await c.send("POST", c.url(["pair"]), body: JSONEncoder().encode(["code": code, "device": device])))
    }
    func me() async throws -> Me { try await get(Me.self, url(["me"])) }
    func projects(search: String = "") async throws -> [RemoteProject] { try await get([RemoteProject].self, url(["projects"], query: [URLQueryItem(name: "q", value: search)])) }
    func project(_ id: String) async throws -> (RemoteProject, plan: Data?) {
        let d = try await send("GET", url(["projects", id]))
        let raw = try JSONSerialization.jsonObject(with: d) as? [String: Any]
        let plan = try (raw?["plan"] as? [String: Any]).map { try JSONSerialization.data(withJSONObject: $0) }
        return (try JSONDecoder().decode(RemoteProject.self, from: d), plan)
    }
    func save(_ p: Project) async throws -> RemoteProject {
        var b = ["address": p.address, "postcode": p.postcode, "city": p.city, "unit": p.unit, "first_floor": p.firstFloor]
        // The phone's own id is the reference, so a retry never makes a duplicate.
        if let id = p.remoteId { b["id"] = id } else { b["ref"] = p.id.uuidString }
        return try JSONDecoder().decode(RemoteProject.self, from: await send("POST", url(["projects"]), body: JSONEncoder().encode(b)))
    }
    func savePlan(_ id: String, plan: Data, rev: Int, style: String?) async throws -> Int {
        var o: [String: Any] = ["plan": try JSONSerialization.jsonObject(with: plan), "rev": rev]
        if let style { o["style"] = style }
        return try JSONDecoder().decode(Rev.self, from: await send("PUT", url(["projects", id, "plan"]), body: JSONSerialization.data(withJSONObject: o))).rev
    }
    func upload(_ id: String, name: String, data: Data) async throws {
        let type = ["jpg": "image/jpeg", "pdf": "application/pdf", "svg": "image/svg+xml", "json": "application/json"][(name as NSString).pathExtension.lowercased()] ?? "application/octet-stream"
        _ = try await send("PUT", url(["projects", id, "files", name]), body: data, type: type, timeout: 300)
    }
    func deliver(_ id: String) async throws -> Delivered { try JSONDecoder().decode(Delivered.self, from: await send("POST", url(["projects", id, "deliver"]))) }
    func styles() async throws -> Data { try await send("GET", url(["styles"])) }
    func saveStyle(_ s: Data) async throws { _ = try await send("PUT", url(["styles"]), body: s) }
}
