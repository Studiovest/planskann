import Foundation

/// One home. Scanned here, drawn and edited in the web app.
struct Project: Codable, Identifiable, Hashable {
    enum Status: String, Codable { case new, scanned, draft, delivered }
    var id = UUID()
    var address = ""
    var postcode = ""
    var city = ""
    var unit = ""
    var firstFloor = "1.etasje"
    /// Where the work stands in the web app.
    var status: Status = .new
    var created = Date()
    var updated = Date()
    var portalId: UUID?
    var remoteId: String?
    /// The scan on the phone is newer than the one that was sent.
    var needsUpload = false
    var sentAt: Date?
    var rooms: [ScannedRoom] = []

    var title: String { address.isEmpty ? "Uten adresse" : unit.isEmpty ? address : "\(address), \(unit)" }
    var place: String { [postcode, city].filter { !$0.isEmpty }.joined(separator: " ") }
    var stage: Stage {
        if needsUpload { return .notSent }
        switch status {
        case .delivered: return .delivered
        case .draft: return .editing
        case .scanned: return .sent
        case .new: return rooms.isEmpty ? .waiting : .notSent
        }
    }
    enum Stage: String { case waiting = "Venter på skann", notSent = "Ikke sendt", sent = "Sendt inn", editing = "Under arbeid", delivered = "Levert" }
}

struct ScannedRoom: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var floor: String
}

enum Floors {
    static let order = ["Kjeller", "1.etasje", "2.etasje", "3.etasje", "4.etasje", "5.etasje"]
    static let choices = ["Kjeller", "Underetasje", "1.etasje", "2.etasje", "3.etasje", "Loft", "Leilighet"]
    static func next(after name: String) -> String {
        if name == "Underetasje" { return "1.etasje" }
        guard let i = order.firstIndex(of: name), i + 1 < order.count else { return "Loft" }
        return order[i + 1]
    }
    /// Lowest floor first, whatever order they were scanned in.
    static func sort(_ names: [String]) -> [String] {
        func rank(_ n: String) -> Int { n == "Underetasje" ? 0 : n == "Loft" ? 99 : (order.firstIndex(of: n) ?? 50) }
        var seen = Set<String>()
        return names.filter { seen.insert($0).inserted }.enumerated()
            .sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }
}

/// Scan data in the format the floor plan engine reads. Metres, seen from above.
struct ScanDocument: Codable {
    struct Item: Codable, Equatable {
        var category: String?
        var x: Double, y: Double, angle: Double, w: Double
        var d: Double?
        var h: Double?
        /// Height of the object's centre above the floor.
        var elev: Double?
    }
    struct Room: Codable {
        var id: String
        var session: String
        var name: String
        var label: String?
        var polygon: [[Double]]?
        var walls: [Item] = [], doors: [Item] = [], windows: [Item] = [], openings: [Item] = [], objects: [Item] = []
    }
    struct Floor: Codable {
        var index: Int
        var name: String
        var rooms: [Room]
    }
    var version = 1
    var floors: [Floor]

    init(rooms: [(floor: String, room: Room)]) {
        floors = Floors.sort(rooms.map(\.floor)).enumerated().map { i, name in
            Floor(index: i, name: name, rooms: rooms.filter { $0.floor == name }.map(\.room))
        }
    }
}

struct PortalConnection: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var host: String
    var baseURL: URL? { PortalConnection.url(for: host) }

    /// Accepts a host name, optionally with a port. Always HTTPS.
    static func url(for raw: String) -> URL? {
        var h = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if h.hasPrefix("https://") { h.removeFirst(8) }
        while h.hasSuffix("/") { h.removeLast() }
        guard h.range(of: #"^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$"#, options: .regularExpression) != nil else { return nil }
        return URL(string: "https://\(h)")
    }
}

/// Links that open the app from a portal.
enum DeepLink: Equatable {
    case scan(host: String, project: String)
    case connect(host: String, code: String)

    init?(_ url: URL) {
        guard url.scheme == "planskann", let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let q = Dictionary((c.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
        guard let host = q["host"], PortalConnection.url(for: host) != nil else { return nil }
        switch url.host {
        case "scan": guard let p = q["project"], !p.isEmpty else { return nil }; self = .scan(host: host.lowercased(), project: p)
        case "connect": guard let k = q["code"], !k.isEmpty else { return nil }; self = .connect(host: host.lowercased(), code: k)
        default: return nil
        }
    }
}
