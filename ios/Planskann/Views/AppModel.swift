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
    private var syncing = Set<UUID>()

    init() {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        do { files = try ProjectFiles(root: dir) } catch { fatalError("Kan ikke lagre på telefonen: \(error)") }
        projects = files.loadAll(); portals = files.read("portals.json", as: [PortalConnection].self) ?? []
        let days = UserDefaults.standard.object(forKey: "recordingDays") as? Int ?? 30
        files.removeRecordings(olderThan: days)
    }
    func project(_ id: UUID) -> Project? { projects.first { $0.id == id } }
    func update(_ id: UUID, touch: Bool = true, _ change: (inout Project) -> Void) {
        guard let i = projects.firstIndex(where: { $0.id == id }) else { return }
        change(&projects[i]); if touch { projects[i].updated = Date() }
        persist(projects[i])
    }
    private func persist(_ p: Project) { do { try files.save(p) } catch { message = "Kunne ikke lagre: \(error.localizedDescription)" } }
    func add(_ p: Project) { projects.insert(p, at: 0); persist(p); path = [p.id]; if p.portalId != nil { Task { await sync(p.id) } } }
    func delete(_ id: UUID) { do { try files.delete(id); projects.removeAll { $0.id == id }; path.removeAll { $0 == id } } catch { message = error.localizedDescription } }

    // MARK: Editor
    func savePlan(_ id: UUID, plan: Data, style: String?) {
        guard plan != files.plan(id) || style != project(id)?.styleId else { return }
        do { try files.savePlan(plan, id); update(id) { $0.hasPlan = true; $0.styleId = style ?? $0.styleId; if $0.status == .new { $0.status = .draft }; $0.needsSync = $0.portalId != nil } } catch { message = error.localizedDescription }
    }
    func addRoom(_ room: ScanDocument.Room, raw: Data?, floor: String, to id: UUID) {
        guard let rid = UUID(uuidString: room.id) else { return }
        do { try files.saveRoom(room, raw: raw, project: id); update(id) { $0.rooms.append(ScannedRoom(id: rid, name: room.name, floor: floor)) } } catch { message = error.localizedDescription }
    }
    /// Builds a new drawing from all scanned rooms the next time the editor opens.
    func rebuild(_ id: UUID) { do { try files.removePlan(id); update(id) { $0.hasPlan = false } } catch { message = error.localizedDescription } }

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
            message = "Koblet til \(r.organisation)"; return true
        } catch { message = error.localizedDescription; return false }
    }
    func disconnect(_ c: PortalConnection) {
        Keychain.remove(c.id); portals.removeAll { $0.id == c.id }; savePortals()
        for p in projects where p.portalId == c.id { update(p.id, touch: false) { $0.portalId = nil; $0.remoteId = nil; $0.rev = 0; $0.needsSync = false; $0.needsDelivery = false } }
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
            let (r, plan) = try await api.project(remote)
            var p = Project(); p.address = r.address ?? ""; p.postcode = r.postcode ?? ""; p.city = r.city ?? ""; p.unit = r.unit ?? ""; p.firstFloor = r.first_floor ?? "1.etasje"
            p.styleId = r.style; p.portalId = c.id; p.remoteId = r.id; p.rev = r.rev; p.status = Project.Status(rawValue: r.status ?? "") ?? .new
            if let plan { try files.savePlan(plan, p.id); p.hasPlan = true }
            await fetchStyles(api)
            projects.insert(p, at: 0); persist(p); path = [p.id]; return true
        } catch { if !quiet { message = error.localizedDescription }; return false }
    }
    /// Adds the portal's styles without touching ones edited here.
    private func fetchStyles(_ api: PortalClient) async {
        guard let d = try? await api.styles(), let remote = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]], var own = (try? JSONSerialization.jsonObject(with: files.styles())) as? [[String: Any]] else { return }
        let ids = Set(own.compactMap { $0["id"] as? String })
        own += remote.filter { !ids.contains($0["id"] as? String ?? "") }
        if let out = try? JSONSerialization.data(withJSONObject: own) { try? files.saveStyles(out) }
    }
    func syncAll() async { for p in projects where p.needsSync || p.needsDelivery { await sync(p.id) } }

    /// Sends the newest drawing, then any files waiting for delivery. Safe to repeat.
    func sync(_ id: UUID, overwrite: Bool = false) async {
        guard let start = project(id), let api = client(start.portalId), !syncing.contains(id) else { return }
        syncing.insert(id); defer { syncing.remove(id) }
        do {
            if start.remoteId == nil { let r = try await api.save(start); update(id, touch: false) { $0.remoteId = r.id; $0.rev = r.rev } }
            guard var p = project(id), let rid = p.remoteId else { return }
            if p.needsSync, let plan = files.plan(id) {
                if overwrite { let r = try await api.project(rid).0; update(id, touch: false) { $0.rev = r.rev }; p.rev = r.rev }
                let rev = try await api.savePlan(rid, plan: plan, rev: p.rev, style: p.styleId), same = files.plan(id) == plan
                update(id, touch: false) { $0.rev = rev; $0.needsSync = !same }
                try await sendStyle(p.styleId, api)
            }
            if p.needsDelivery {
                for f in files.exports(id) { try await api.upload(rid, name: f.lastPathComponent, data: Data(contentsOf: f)) }
                let r = try await api.deliver(rid)
                update(id, touch: false) { $0.needsDelivery = false; $0.status = .delivered }
                message = r.webhook.error == nil ? "Levert til portalen" : "Levert, men portalens mottak svarte ikke"
            }
        } catch let e as PortalError where e.status == 409 { conflict = id }
        catch { if project(id)?.needsDelivery == true { message = "Ikke sendt ennå: \(error.localizedDescription) Prøver igjen når appen åpnes." } }
    }
    @Published var conflict: UUID?
    func takeRemote(_ id: UUID) async {
        guard let p = project(id), let rid = p.remoteId, let api = client(p.portalId) else { return }
        do { let (r, plan) = try await api.project(rid); if let plan { try files.savePlan(plan, id) }; update(id) { $0.rev = r.rev; $0.needsSync = false; $0.styleId = r.style ?? $0.styleId } } catch { message = error.localizedDescription }
    }
    private func sendStyle(_ id: String?, _ api: PortalClient) async throws {
        guard let id, let all = (try? JSONSerialization.jsonObject(with: files.styles())) as? [[String: Any]], let s = all.first(where: { $0["id"] as? String == id }) else { return }
        try await api.saveStyle(JSONSerialization.data(withJSONObject: s))
    }
}
