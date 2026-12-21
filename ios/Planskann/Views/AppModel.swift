import Security
import SwiftUI

enum Keychain {
    private static func base(_ id: UUID) -> [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "planskann.portal", kSecAttrAccount as String: id.uuidString] }
    static func set(_ v: String, _ id: UUID) {
        SecItemDelete(base(id) as CFDictionary)
        var q = base(id); q[kSecValueData as String] = Data(v.utf8); q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
    static func get(_ id: UUID) -> String? {
        var q = base(id); q[kSecReturnData as String] = true; var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func remove(_ id: UUID) { SecItemDelete(base(id) as CFDictionary) }
}

@MainActor final class AppModel: ObservableObject {
    @Published var projects: [Project] = []
    @Published var portals: [PortalConnection] = []
    @Published var path: [UUID] = []
    @Published var message: String?
    @Published var pairing: DeepLink?
    @Published var busy = false
    let files: ProjectFiles
    @Published private var syncing = Set<UUID>()

    init() {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        do { files = try ProjectFiles(root: dir) } catch { fatalError("Kan ikke lagre på telefonen: \(error)") }
        #if DEBUG
        if CommandLine.arguments.contains("-sample") { Self.sample(files) }
        #endif
        projects = files.loadAll(); portals = files.read("portals.json", as: [PortalConnection].self) ?? []
        let days = UserDefaults.standard.object(forKey: "recordingDays") as? Int ?? 30
        files.removeRecordings(olderThan: days)
    }
    #if DEBUG
    /// Sample homes for automated screenshots, where there is no LiDAR.
    private static func sample(_ f: ProjectFiles) {
        guard f.loadAll().isEmpty else { return }
        var a = Project(); a.address = "Eksempelveien 12"; a.postcode = "5460"; a.city = "Husnes"; a.firstFloor = "Kjeller"; a.needsUpload = true
        for (n, fl) in [("Kjellerstue", "Kjeller"), ("Bod", "Kjeller"), ("Stue", "1.etasje"), ("Kjøkken", "1.etasje"), ("Bad", "1.etasje")] {
            let r = ScannedRoom(name: n, floor: fl); a.rooms.append(r); try? f.saveRoom(ScanDocument.Room(id: r.id.uuidString, session: "s", name: n, polygon: [[0, 0], [4, 0], [4, 3], [0, 3]]), raw: nil, project: a.id)
        }
        var b = Project(); b.address = "Fjordgata 4"; b.postcode = "5411"; b.city = "Stord"; b.status = .delivered
        var c = Project(); c.address = "Prøvebakken 7"; c.postcode = "5455"; c.city = "Halsnøy Kloster"
        [a, b, c].forEach { try? f.save($0) }
    }
    #endif
    func project(_ id: UUID) -> Project? { projects.first { $0.id == id } }
    func update(_ id: UUID, touch: Bool = true, _ change: (inout Project) -> Void) {
        guard let i = projects.firstIndex(where: { $0.id == id }) else { return }
        change(&projects[i]); if touch { projects[i].updated = Date() }
        persist(projects[i])
    }
    private func persist(_ p: Project) { do { try files.save(p) } catch { message = "Kunne ikke lagre: \(error.localizedDescription)" } }
    func add(_ p: Project) { projects.insert(p, at: 0); persist(p); path = [p.id]; if p.portalId != nil { Task { await sync(p.id) } } }
    func delete(_ id: UUID) { do { try files.delete(id); projects.removeAll { $0.id == id }; path.removeAll { $0 == id } } catch { message = error.localizedDescription } }

    func addRoom(_ room: ScanDocument.Room, raw: Data?, floor: String, to id: UUID) {
        guard let rid = UUID(uuidString: room.id) else { return }
        do { try files.saveRoom(room, raw: raw, project: id); update(id) { $0.rooms.append(ScannedRoom(id: rid, name: room.name, floor: floor)); $0.needsUpload = true } } catch { message = error.localizedDescription }
    }
    func removeRoom(_ room: UUID, from id: UUID) { try? files.deleteRoom(room, project: id); update(id) { $0.rooms.removeAll { $0.id == room }; $0.needsUpload = !$0.rooms.isEmpty } }
    func renameRoom(_ room: UUID, _ name: String, in id: UUID) { update(id) { if let i = $0.rooms.firstIndex(where: { $0.id == room }) { $0.rooms[i].name = name; $0.needsUpload = true } } }

    // MARK: Portals
    func client(_ id: UUID?) -> PortalClient? {
        guard let id, let c = portals.first(where: { $0.id == id }), let u = c.baseURL, let k = Keychain.get(c.id) else { return nil }
        return PortalClient(base: u, key: k)
    }
    private func savePortals() { do { try files.write(portals, to: "portals.json") } catch { message = error.localizedDescription } }
    func connect(host: String, code: String) async -> Bool {
        guard let url = PortalConnection.url(for: host) else { message = "Ugyldig portaladresse"; return false }
        do {
            let r = try await PortalClient.pair(base: url, code: code, device: UIDevice.current.name)
            let h = url.absoluteString.replacingOccurrences(of: "https://", with: "")
            if let i = portals.firstIndex(where: { $0.host == h && $0.name == r.organisation }) { Keychain.set(r.key, portals[i].id) }
            else { let c = PortalConnection(name: r.organisation, host: h); Keychain.set(r.key, c.id); portals.append(c); savePortals() }
            message = "Koblet til \(r.organisation)"; Task { await refresh() }; return true
        } catch { message = error.localizedDescription; return false }
    }
    func disconnect(_ c: PortalConnection) {
        Keychain.remove(c.id); portals.removeAll { $0.id == c.id }; savePortals()
for p in projects where p.portalId == c.id { update(p.id, touch: false) { $0.portalId = nil; $0.remoteId = nil; $0.needsUpload = !$0.rooms.isEmpty } }
    }
    func open(_ url: URL) {
        switch DeepLink(url) {
        case let .scan(host, remote)?:
            let match = portals.filter { $0.host == host }
            guard !match.isEmpty else { message = "Koble til \(host) under Portaler først."; return }
            Task { for c in match { if await importRemote(remote, from: c, quiet: true) { return } }; message = "Fant ikke prosjektet i portalen." }
        case let link?: pairing = link
        case nil: message = "Lenken kunne ikke åpnes."
        }
    }
    @discardableResult func importRemote(_ remote: String, from c: PortalConnection, quiet: Bool = false) async -> Bool {
        if let p = projects.first(where: { $0.portalId == c.id && $0.remoteId == remote }) { path = [p.id]; return true }
        guard let api = client(c.id) else { message = "Mangler nøkkel for \(c.name). Koble til på nytt."; return false }
        do {
            let r = try await api.project(remote)
            // Another screen may have added it while we waited.
            if let p = projects.first(where: { $0.portalId == c.id && $0.remoteId == remote }) { path = [p.id]; return true }
            let p = Self.local(r, c.id); projects.insert(p, at: 0); persist(p); path = [p.id]; return true
        } catch { if !quiet { message = error.localizedDescription }; return false }
    }
    private static func local(_ r: PortalClient.RemoteProject, _ portal: UUID) -> Project {
        var p = Project(); p.address = r.address ?? ""; p.postcode = r.postcode ?? ""; p.city = r.city ?? ""; p.unit = r.unit ?? ""; p.firstFloor = r.first_floor ?? "1.etasje"
        p.portalId = portal; p.remoteId = r.id; p.status = Project.Status(rawValue: r.status ?? "") ?? .new
        return p
    }
    /// Sends what is waiting, then fetches status and new assignments.
    func refresh() async {
        for p in projects where p.needsUpload && p.portalId != nil && p.sentAt != nil { await sync(p.id) }
        for c in portals {
            guard let api = client(c.id), let remote = try? await api.projects() else { continue }
            for r in remote {
                if let p = projects.first(where: { $0.remoteId == r.id || (r.ref == $0.id.uuidString && $0.portalId == c.id) }) {
                    let s = Project.Status(rawValue: r.status ?? "") ?? .new
                    if p.status != s || p.remoteId == nil { update(p.id, touch: false) { $0.status = s; $0.remoteId = r.id } }
                } else if r.status == "new" { let p = Self.local(r, c.id); projects.append(p); persist(p) }
            }
        }
    }
    /// Sends the address, the scan and a few photos per room. Safe to repeat after a lost connection.
    func sync(_ id: UUID) async {
        guard let start = project(id), let api = client(start.portalId), !syncing.contains(id) else { return }
        syncing.insert(id); defer { syncing.remove(id) }
        do {
            let r = try await api.save(start); update(id, touch: false) { $0.remoteId = r.id }
            guard start.needsUpload, let scan = files.scan(start) else { return }
            update(id, touch: false) { $0.sentAt = $0.sentAt ?? Date() }
            let done = try await api.sendScan(r.id, scan)
            try await api.clearPhotos(r.id)
            for room in start.rooms { for u in files.photos(id, room: room.id) { try await api.sendPhoto(r.id, room: room.id, name: u.lastPathComponent, data: Data(contentsOf: u)) } }
            let same = project(id)?.rooms == start.rooms
            update(id, touch: false) { $0.needsUpload = !same; $0.sentAt = Date(); $0.status = Project.Status(rawValue: done.status ?? "") ?? .scanned }
            message = "Skannen er sendt. Plantegningen redigeres i nettportalen."
        } catch { message = "Ikke sendt: \(error.localizedDescription)" }
    }
    func isSending(_ id: UUID) -> Bool { syncing.contains(id) }
    func fetchFinished(_ id: UUID) async {
        guard let p = project(id), p.status == .delivered, let rid = p.remoteId, let api = client(p.portalId) else { return }
        do {
            var out: [(name: String, data: Data)] = []
            for f in try await api.files(rid) { out.append((f.name, try await api.download(rid, file: f.id))) }
            try files.saveFinished(out, id); objectWillChange.send()
        } catch { message = error.localizedDescription }
    }
}
