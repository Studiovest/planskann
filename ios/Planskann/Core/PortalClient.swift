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
        var ref: String?, address: String?, postcode: String?, city: String?, unit: String?, first_floor: String?, status: String?
        var scan_at: String?, needs_draw: Int?, ai_state: String?
    }
    /// Where Claude's checks stand. Call again while ai_state is rooms or review.
    struct AiProgress: Codable { var status: String; var ai_state: String; var total: Int?; var left: Int?; var error: String?; var next: Double? }
    struct Me: Codable { var organisation: String }
    struct Paired: Codable { var key: String; var organisation: String }
    struct RemoteFile: Codable, Hashable { var id: String; var name: String; var mime: String; var size: Int }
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
        // Some web hosts block PUT and DELETE, so they travel as POST with a header.
        let hidden = method == "PUT" || method == "DELETE"
        r.httpMethod = hidden ? "POST" : method; r.httpBody = body
        if hidden { r.setValue(method, forHTTPHeaderField: "X-HTTP-Method-Override") }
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
    func project(_ id: String) async throws -> RemoteProject { try await get(RemoteProject.self, url(["projects", id])) }
    func save(_ p: Project) async throws -> RemoteProject {
        var b = ["address": p.address, "postcode": p.postcode, "city": p.city, "unit": p.unit, "first_floor": p.firstFloor]
        // The phone's own id is the reference, so a retry never makes a duplicate.
        if let id = p.remoteId { b["id"] = id } else { b["ref"] = p.id.uuidString }
        return try JSONDecoder().decode(RemoteProject.self, from: await send("POST", url(["projects"]), body: JSONEncoder().encode(b)))
    }
    func sendScan(_ id: String, _ scan: ScanDocument) async throws -> RemoteProject {
        try JSONDecoder().decode(RemoteProject.self, from: await send("PUT", url(["projects", id, "scan"]), body: JSONEncoder().encode(["scan": scan]), timeout: 120))
    }
    /// The drawing made on the phone from the scan just sent. Ignored by the portal if a newer scan or an edit came first.
    func sendDrawing(_ id: String, plan: Data, scanAt: String) async throws -> RemoteProject {
        let body = Data("{\"scan_at\":".utf8) + (try JSONEncoder().encode(scanAt)) + Data(",\"plan\":".utf8) + plan + Data("}".utf8)
        return try JSONDecoder().decode(RemoteProject.self, from: await send("PUT", url(["projects", id, "drawing"]), body: body, timeout: 120))
    }
    func runAi(_ id: String) async throws -> AiProgress { try JSONDecoder().decode(AiProgress.self, from: await send("POST", url(["projects", id, "ai"]), body: Data("{}".utf8), timeout: 120)) }
    func clearPhotos(_ id: String) async throws { _ = try await send("DELETE", url(["projects", id, "photos"])) }
    func sendPhoto(_ id: String, room: UUID, name: String, data: Data) async throws {
        _ = try await send("PUT", url(["projects", id, "photos", room.uuidString, name]), body: data, type: "image/jpeg", timeout: 120)
    }
    func files(_ id: String) async throws -> [RemoteFile] { try await get([RemoteFile].self, url(["projects", id, "files"])) }
    func download(_ id: String, file: String) async throws -> Data { try await send("GET", url(["projects", id, "files", file]), timeout: 300) }
}
