import Foundation

/// Everything is saved on the phone as plain files, one folder per home.
final class ProjectFiles {
    let root: URL
    private let fm = FileManager.default
    init(root: URL) throws { self.root = root; try fm.createDirectory(at: root.appendingPathComponent("projects"), withIntermediateDirectories: true) }

    static let encoder: JSONEncoder = { let e = JSONEncoder(); e.dateEncodingStrategy = .iso8601; return e }()
    static let decoder: JSONDecoder = { let d = JSONDecoder(); d.dateDecodingStrategy = .iso8601; return d }()

    func folder(_ id: UUID, _ sub: String? = nil) throws -> URL {
        var u = root.appendingPathComponent("projects").appendingPathComponent(id.uuidString)
        if let sub { u.appendPathComponent(sub) }
        try fm.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }
    func loadAll() -> [Project] {
        let dirs = (try? fm.contentsOfDirectory(at: root.appendingPathComponent("projects"), includingPropertiesForKeys: nil)) ?? []
        return dirs.compactMap { d in (try? Data(contentsOf: d.appendingPathComponent("project.json"))).flatMap { try? Self.decoder.decode(Project.self, from: $0) } }
            .sorted { $0.updated > $1.updated }
    }
    func save(_ p: Project) throws { try Self.encoder.encode(p).write(to: folder(p.id).appendingPathComponent("project.json"), options: .atomic) }
    func delete(_ id: UUID) throws { try fm.removeItem(at: folder(id)) }

    func plan(_ id: UUID) -> Data? { (try? folder(id)).flatMap { try? Data(contentsOf: $0.appendingPathComponent("plan.json")) } }
    func savePlan(_ data: Data, _ id: UUID) throws { try data.write(to: folder(id).appendingPathComponent("plan.json"), options: .atomic) }
    func removePlan(_ id: UUID) throws {
        let u = try folder(id).appendingPathComponent("plan.json")
        if fm.fileExists(atPath: u.path) {
            // Keep the edited drawing as a backup when a new scan replaces it.
            let b = try folder(id).appendingPathComponent("plan-forrige.json")
            try? fm.removeItem(at: b); try fm.moveItem(at: u, to: b)
        }
    }
    func saveRoom(_ r: ScanDocument.Room, raw: Data?, project: UUID) throws {
        let dir = try folder(project, "scan")
        try Self.encoder.encode(r).write(to: dir.appendingPathComponent("\(r.id).json"), options: .atomic)
        if let raw { try raw.write(to: dir.appendingPathComponent("\(r.id).raw.json"), options: .atomic) }
    }
    func deleteRoom(_ id: UUID, project: UUID) throws {
        let dir = try folder(project, "scan")
        for n in ["\(id.uuidString).json", "\(id.uuidString).raw.json"] { try? fm.removeItem(at: dir.appendingPathComponent(n)) }
    }
    func room(_ id: UUID, project: UUID) -> ScanDocument.Room? {
        (try? folder(project, "scan")).flatMap { try? Data(contentsOf: $0.appendingPathComponent("\(id.uuidString).json")) }.flatMap { try? Self.decoder.decode(ScanDocument.Room.self, from: $0) }
    }
    /// The current names and floors come from the project, so renaming a room is enough.
    func scan(_ p: Project) -> ScanDocument? {
        let rooms = p.rooms.compactMap { r in room(r.id, project: p.id).map { x -> (floor: String, room: ScanDocument.Room) in var x = x; x.name = r.name; return (r.floor, x) } }
        return rooms.isEmpty ? nil : ScanDocument(rooms: rooms)
    }

    func exports(_ id: UUID) -> [URL] {
        ((try? fm.contentsOfDirectory(at: folder(id, "export"), includingPropertiesForKeys: nil)) ?? []).sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    /// Replaces the last export, so old floors are never delivered by mistake.
    func saveExports(_ files: [(name: String, data: Data)], _ id: UUID) throws -> [URL] {
        try? fm.removeItem(at: folder(id, "export"))
        let dir = try folder(id, "export")
        return try files.map { f in let u = dir.appendingPathComponent(Self.safeName(f.name)); try f.data.write(to: u, options: .atomic); return u }
    }
    static func safeName(_ s: String) -> String {
        let n = String(s.map { $0.isLetter || $0.isNumber || " .-_()".contains($0) ? $0 : "-" }).trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        return n.isEmpty ? "plantegning" : String(n.suffix(150))
    }

    /// Photos and depth from scanning show people's homes, so they are removed after a set time.
    func removeRecordings(olderThan days: Int, now: Date = Date()) {
        for p in loadAll() where now.timeIntervalSince(p.updated) > Double(days) * 86400 {
            try? fm.removeItem(at: root.appendingPathComponent("projects/\(p.id.uuidString)/recording"))
        }
    }

    func read<T: Decodable>(_ name: String, as: T.Type) -> T? { (try? Data(contentsOf: root.appendingPathComponent(name))).flatMap { try? Self.decoder.decode(T.self, from: $0) } }
    func write<T: Encodable>(_ v: T, to name: String) throws { try Self.encoder.encode(v).write(to: root.appendingPathComponent(name), options: .atomic) }
    func styles() -> Data { (try? Data(contentsOf: root.appendingPathComponent("styles.json"))) ?? Data("[]".utf8) }
    func saveStyles(_ d: Data) throws { try d.write(to: root.appendingPathComponent("styles.json"), options: .atomic) }
}
