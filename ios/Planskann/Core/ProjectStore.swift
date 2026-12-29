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

    func saveRoom(_ r: ScanDocument.Room, raw: Data?, project: UUID) throws {
        let dir = try folder(project, "scan")
        try Self.encoder.encode(r).write(to: dir.appendingPathComponent("\(r.id).json"), options: .atomic)
        if let raw { try raw.write(to: dir.appendingPathComponent("\(r.id).raw.json"), options: .atomic) }
    }
    func deleteRoom(_ id: UUID, project: UUID) throws {
        let dir = try folder(project, "scan")
        for n in ["\(id.uuidString).json", "\(id.uuidString).raw.json"] { try? fm.removeItem(at: dir.appendingPathComponent(n)) }
        try? fm.removeItem(at: root.appendingPathComponent("projects/\(project.uuidString)/recording/\(id.uuidString)"))
    }
    func room(_ id: UUID, project: UUID) -> ScanDocument.Room? {
        (try? folder(project, "scan")).flatMap { try? Data(contentsOf: $0.appendingPathComponent("\(id.uuidString).json")) }.flatMap { try? Self.decoder.decode(ScanDocument.Room.self, from: $0) }
    }
    /// The current names and floors come from the project, so renaming a room is enough.
    func scan(_ p: Project) -> ScanDocument? {
        let rooms = p.rooms.compactMap { r in room(r.id, project: p.id).map { x -> (floor: String, room: ScanDocument.Room) in var x = x; x.name = r.name; let ph = photos(p.id, room: r.id).compactMap(photoInfo); x.photos = ph.isEmpty ? nil : ph; return (r.floor, x) } }
        return rooms.isEmpty ? nil : ScanDocument(rooms: rooms)
    }

    /// Finished floor plans fetched from the web app.
    func finished(_ id: UUID) -> [URL] {
        ((try? fm.contentsOfDirectory(at: folder(id, "ferdig"), includingPropertiesForKeys: nil)) ?? []).sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    /// Replaces the earlier set, so an outdated floor is never shared by mistake.
    func saveFinished(_ files: [(name: String, data: Data)], _ id: UUID) throws {
        try? fm.removeItem(at: folder(id, "ferdig"))
        let dir = try folder(id, "ferdig")
        for f in files { try f.data.write(to: dir.appendingPathComponent(Self.safeName(f.name)), options: .atomic) }
    }
    /// A scan as one file, for uploading by hand when the phone is not connected.
    func scanFile(_ p: Project) throws -> URL? {
        guard let s = scan(p) else { return nil }
        let u = fm.temporaryDirectory.appendingPathComponent(Self.safeName("\(p.title) - skann.json"))
        try Self.encoder.encode(s).write(to: u, options: .atomic)
        return u
    }
    func recordingFolder(_ project: UUID, room: UUID) throws -> URL { try folder(project, "recording/\(room.uuidString)") }
    /// A handful of photos spread evenly over the room. Enough to check fixtures by, small enough to send.
    func photos(_ project: UUID, room: UUID, max: Int = 10) -> [URL] {
        let dir = root.appendingPathComponent("projects/\(project.uuidString)/recording/\(room.uuidString)")
        let all = ((try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "jpg" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        guard all.count > max else { return all }
        return (0..<max).map { all[$0 * (all.count - 1) / (max - 1)] }
    }
    /// Reads where a photo was taken from the file saved beside it. Photos aimed at the floor or ceiling are left out.
    func photoInfo(_ jpg: URL) -> ScanDocument.Photo? {
        guard let d = try? Data(contentsOf: jpg.deletingPathExtension().appendingPathExtension("json")),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let pose = o["pose"] as? [[Double]], pose.count == 4, pose.allSatisfy({ $0.count >= 3 }) else { return nil }
        // The camera looks along its own negative z axis. Seen from above, that is the third column turned round.
        let fx = -pose[2][0], fz = -pose[2][2]
        guard (fx * fx + fz * fz).squareRoot() > 0.5 else { return nil }
        let fy = (o["fy"] as? Double) ?? 1400, cy = (o["cy"] as? Double) ?? 720
        return ScanDocument.Photo(name: jpg.lastPathComponent, x: pose[3][0], y: pose[3][2], heading: atan2(fz, fx), hfov: 2 * atan(cy / fy))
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
}
