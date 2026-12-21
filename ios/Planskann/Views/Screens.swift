import CoreLocation
import RoomPlan
import SwiftUI

struct HistoryScreen: View {
    @EnvironmentObject var app: AppModel
    @State private var search = ""
    @State private var creating = false
    @State private var deleting: Project?
    @State private var page: Page?
    enum Page: String, CaseIterable, Identifiable { case styles = "Stiler", portals = "Portaler", settings = "Innstillinger"; var id: String { rawValue } }
    private var shown: [Project] { search.isEmpty ? app.projects : app.projects.filter { "\($0.title) \($0.place)".localizedCaseInsensitiveContains(search) } }

    var body: some View {
        NavigationStack(path: $app.path) {
            List {
                ForEach(shown) { p in
                    NavigationLink(value: p.id) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(p.title).font(.headline)
                            HStack(spacing: 6) {
                                Text(p.place.isEmpty ? p.updated.formatted(date: .abbreviated, time: .omitted) : "\(p.place) · \(p.updated.formatted(date: .abbreviated, time: .omitted))")
                                if p.needsSync || p.needsDelivery { Image(systemName: "arrow.triangle.2.circlepath").accessibilityLabel("Venter på sending") }
                            }.font(.subheadline).foregroundStyle(.secondary)
                            StatusText(p: p)
                        }
                    }.swipeActions { Button("Slett", role: .destructive) { deleting = p } }
                }
            }
            .overlay { if app.projects.isEmpty { ContentUnavailableView("Ingen boliger ennå", systemImage: "house", description: Text("Trykk + for å legge inn en adresse og skanne.")) } else if shown.isEmpty { ContentUnavailableView.search(text: search) } }
            .searchable(text: $search, prompt: "Søk adresse")
            .navigationTitle("Historikk")
            .navigationDestination(for: UUID.self) { ProjectScreen(id: $0) }
            .navigationDestination(item: $page) { x in switch x { case .styles: StylesScreen(); case .portals: PortalsScreen(); case .settings: SettingsScreen() } }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Menu { ForEach(Page.allCases) { x in Button(x.rawValue) { page = x } } } label: { Image(systemName: "line.3.horizontal").accessibilityLabel("Meny") } }
                ToolbarItem(placement: .topBarTrailing) { Button { creating = true } label: { Image(systemName: "plus").accessibilityLabel("Ny bolig") } }
            }
            .refreshable { await app.syncAll() }
        }
        .sheet(isPresented: $creating) { NewProjectScreen() }
        .confirmationDialog("Slette \(deleting?.title ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Slett fra telefonen", role: .destructive) { if let d = deleting { app.delete(d.id) } }
        } message: { Text("Skann, tegning og filer slettes fra telefonen og kan ikke hentes tilbake. Kopier i en portal blir liggende.") }
    }
}
struct StatusText: View {
    var p: Project
    var body: some View {
        let (t, c): (String, Color) = p.needsDelivery ? ("Venter på levering", .orange) : p.status == .delivered ? ("Levert", .green) : p.hasPlan ? ("Tegning klar", .teal) : p.rooms.isEmpty ? ("Ikke skannet", .secondary) : ("\(p.rooms.count) rom skannet", .teal)
        Text(t).font(.caption.weight(.semibold)).foregroundStyle(c)
    }
}

struct NewProjectScreen: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @StateObject private var locator = Locator()
    @State private var p = Project()
    @State private var hits: [AddressSearch.Hit] = []
    @State private var picked = ""
    @State private var remote: [PortalClient.RemoteProject] = []

    var body: some View {
        NavigationStack {
            Form {
                Section("Adresse") {
                    TextField("Gate og nummer", text: $p.address).textContentType(.streetAddressLine1)
                    ForEach(hits) { h in Button { choose(h) } label: { VStack(alignment: .leading) { Text(h.adressetekst); Text("\(h.postnummer ?? "") \(h.city)").font(.caption).foregroundStyle(.secondary) } } }
                    Button { locator.find() } label: { Label("Bruk min posisjon", systemImage: "location") }
                    HStack { TextField("Postnr", text: $p.postcode).keyboardType(.numberPad).frame(width: 80); TextField("Sted", text: $p.city) }
                    TextField("Leilighet (valgfritt, f.eks. H0201)", text: $p.unit)
                }
                Section { Picker("Første etasje", selection: $p.firstFloor) { ForEach(Floors.choices, id: \.self) { Text($0) } } } footer: { Text("Start nederst og gå oppover.") }
                if !app.portals.isEmpty {
                    Section("Portal") {
                        Picker("Send til", selection: $p.portalId) { Text("Ingen portal").tag(UUID?.none); ForEach(app.portals) { Text($0.name).tag(UUID?.some($0.id)) } }
                        ForEach(remote.prefix(10)) { r in Button("\(r.address ?? "Uten adresse") \(r.city ?? "")") { if let c = app.portals.first(where: { $0.id == p.portalId }) { Task { if await app.importRemote(r.id, from: c) { dismiss() } } } } }
                    }
                }
            }
            .navigationTitle("Ny bolig").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Opprett") { app.add(p); dismiss() }.disabled(p.address.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
            .task(id: p.address) {
                guard p.address.count > 2, p.address != picked else { hits = []; return }
                try? await Task.sleep(for: .milliseconds(350)); if Task.isCancelled { return }
                if let h = try? await AddressSearch.fetch(AddressSearch.url(text: p.address)), !Task.isCancelled { hits = h }
            }
            .task(id: p.portalId) { remote = []; if let c = app.client(p.portalId) { do { remote = try await c.projects().filter { $0.status == "new" } } catch { app.message = error.localizedDescription } } }
            .onChange(of: locator.hits) { _, h in hits = h }
            .onChange(of: locator.error) { _, e in if let e { app.message = e } }
        }
    }
    private func choose(_ h: AddressSearch.Hit) { picked = h.adressetekst; p.address = h.adressetekst; p.postcode = h.postnummer ?? ""; p.city = h.city; hits = [] }
}
final class Locator: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var hits: [AddressSearch.Hit] = []
    @Published var error: String?
    private let m = CLLocationManager()
    private var waiting = false
    override init() { super.init(); m.delegate = self; m.desiredAccuracy = kCLLocationAccuracyNearestTenMeters }
    func find() { error = nil; waiting = true; if m.authorizationStatus == .notDetermined { m.requestWhenInUseAuthorization() } else { ask() } }
    private func ask() {
        guard waiting, m.authorizationStatus != .notDetermined else { return }
        waiting = false
        if [.denied, .restricted].contains(m.authorizationStatus) { error = "Gi Planskann tilgang til posisjon i Innstillinger." } else { m.requestLocation() }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { ask() }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations l: [CLLocation]) {
        guard let c = l.last?.coordinate else { return }
        Task { @MainActor in do { hits = try await AddressSearch.fetch(AddressSearch.url(lat: c.latitude, lon: c.longitude)); if hits.isEmpty { error = "Fant ingen adresse i nærheten." } } catch { self.error = "Adressesøket svarte ikke." } }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError e: Error) { DispatchQueue.main.async { self.error = "Fant ikke posisjonen." } }
}

struct ProjectScreen: View {
    @EnvironmentObject var app: AppModel
    let id: UUID
    @State private var scanning = false
    @State private var editing = false
    @State private var rebuild = false
    @State private var roomsBefore = 0

    var body: some View {
        if let p = app.project(id) {
            List {
                Section {
                    if RoomCaptureSession.isSupported { Button { roomsBefore = p.rooms.count; scanning = true } label: { Label(p.rooms.isEmpty ? "Skann boligen" : "Skann flere rom", systemImage: "camera.viewfinder") } }
                    else { Label("Denne telefonen har ikke LiDAR. Tegn planen for hånd.", systemImage: "exclamationmark.triangle") }
                    Button { editing = true } label: { Label(p.hasPlan || !p.rooms.isEmpty ? "Åpne tegningen" : "Tegn for hånd", systemImage: "square.and.pencil") }
                    if p.hasPlan && !p.rooms.isEmpty { Button("Lag tegningen på nytt fra skannen") { rebuild = true } }
                } header: { VStack(alignment: .leading) { Text(p.place); StatusText(p: p) }.textCase(nil) }
                if !p.rooms.isEmpty {
                    Section("Skannede rom") {
                        ForEach(Floors.sort(p.rooms.map(\.floor)), id: \.self) { f in
                            DisclosureGroup(f) { ForEach(p.rooms.filter { $0.floor == f }) { r in Text(r.name).swipeActions { Button("Slett", role: .destructive) { try? app.files.deleteRoom(r.id, project: id); app.update(id) { $0.rooms.removeAll { $0.id == r.id } } } } } }
                        }
                    }
                }
                let files = app.files.exports(id)
                if !files.isEmpty { Section("Ferdige filer") { ForEach(files, id: \.self) { u in ShareLink(item: u) { Text(u.lastPathComponent) } }; ShareLink(items: files) { Label("Del alle", systemImage: "square.and.arrow.up") } } }
                if let c = app.portals.first(where: { $0.id == p.portalId }) {
                    Section("Portal") { LabeledContent("Tilkoblet", value: c.name); if p.needsSync || p.needsDelivery { Button("Send nå") { Task { await app.sync(id) } } } else { Text("Alt er sendt").foregroundStyle(.secondary) } }
                } else if !app.portals.isEmpty {
                    Section("Portal") { ForEach(app.portals) { c in Button("Koble til \(c.name)") { app.update(id) { $0.portalId = c.id; $0.needsSync = $0.hasPlan }; Task { await app.sync(id) } } } }
                }
            }
            .navigationTitle(p.title).navigationBarTitleDisplayMode(.inline)
            .fullScreenCover(isPresented: $scanning, onDismiss: afterScan) { ScanScreen(id: id) }
            .fullScreenCover(isPresented: $editing) { EditorScreen(id: id) }
            .confirmationDialog("Lage tegningen på nytt?", isPresented: $rebuild, titleVisibility: .visible) { Button("Lag på nytt", role: .destructive) { app.rebuild(id); editing = true } } message: { Text("Endringene i den nåværende tegningen erstattes av skannen.") }
        }
    }
    private func afterScan() {
        guard let p = app.project(id), p.rooms.count > roomsBefore else { return }
        if p.hasPlan { rebuild = true } else { editing = true }
    }
}

struct PortalsScreen: View {
    @EnvironmentObject var app: AppModel
    @State private var host = ""
    @State private var code = ""
    @State private var busy = false
    @State private var removing: PortalConnection?
    var body: some View {
        Form {
            Section("Tilkoblede portaler") {
                if app.portals.isEmpty { Text("Ingen. Appen virker også uten portal.").foregroundStyle(.secondary) }
                ForEach(app.portals) { c in VStack(alignment: .leading) { Text(c.name); Text(c.host).font(.caption).foregroundStyle(.secondary) }.swipeActions { Button("Koble fra", role: .destructive) { removing = c } } }
            }
            Section { TextField("Portaladresse", text: $host).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled(); TextField("Kode fra portalen", text: $code).textInputAutocapitalization(.characters).autocorrectionDisabled()
                Button("Koble til") { busy = true; Task { if await app.connect(host: host, code: code.trimmingCharacters(in: .whitespaces)) { host = ""; code = "" }; busy = false } }.disabled(host.isEmpty || code.isEmpty || busy)
            } header: { Text("Ny portal") } footer: { Text("Velg «Koble til iPhone» i portalen for å få en kode.") }
        }
        .navigationTitle("Portaler")
        .confirmationDialog("Koble fra \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) { Button("Koble fra", role: .destructive) { if let r = removing { app.disconnect(r) } } } message: { Text("Boligene blir liggende på telefonen.") }
    }
}
struct SettingsScreen: View {
    @AppStorage("recordScans") private var record = true
    @AppStorage("recordingDays") private var days = 30
    var body: some View {
        Form {
            Section { Toggle("Lagre bilder og dybde fra skanning", isOn: $record); Picker("Slett opptak etter", selection: $days) { Text("7 dager").tag(7); Text("30 dager").tag(30); Text("90 dager").tag(90) } } footer: { Text("Opptakene ligger bare på telefonen. De gjør det mulig å behandle en skann på nytt senere. Tegninger slettes ikke.") }
        }.navigationTitle("Innstillinger")
    }
}
