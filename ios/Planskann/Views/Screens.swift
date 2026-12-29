import AVFoundation
import CoreLocation
import RoomPlan
import SwiftUI

struct HistoryScreen: View {
    @EnvironmentObject var app: AppModel
    @State private var search = ""
    @State private var creating = false
    @State private var connecting = false
    @State private var settings = false
    @State private var deleting: Project?
    private var shown: [Project] { search.isEmpty ? app.projects : app.projects.filter { "\($0.title) \($0.place)".localizedCaseInsensitiveContains(search) } }
    private func group(_ s: [Project.Stage]) -> [Project] { shown.filter { s.contains($0.stage) } }

    var body: some View {
        NavigationStack(path: $app.path) {
            VStack(spacing: 0) {
                header
                List {
                    if app.portals.isEmpty { connect }
                    section("Skal skannes", group([.waiting]))
                    section("Ikke sendt", group([.notSent]))
                    section("Behandles", group([.processing]))
                    section("Til kontroll", group([.review, .editing]))
                    section("Levert", group([.delivered]))
                }
                .listStyle(.plain).scrollContentBackground(.hidden).refreshable { await app.refresh() }
                .overlay { if shown.isEmpty && (!search.isEmpty || !app.portals.isEmpty) { Text(search.isEmpty ? "Ingen boliger ennå" : "Ingen treff").font(.display(24)).foregroundStyle(Color.dimmed) } }
            }
            .safeAreaInset(edge: .bottom) { Button { creating = true } label: { Label("Ny bolig", systemImage: "plus") }.buttonStyle(MainButton()).padding(.horizontal, 20).padding(.vertical, 10).background(Color.paper) }
            .screen().toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: UUID.self) { ProjectScreen(id: $0) }
        }
        .sheet(isPresented: $creating) { NewProjectScreen() }
        .sheet(isPresented: $connecting) { ConnectScreen() }
        .sheet(isPresented: $settings) { SettingsScreen() }
        .confirmationDialog("Slette \(deleting?.title ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Slett fra telefonen", role: .destructive) { if let d = deleting { app.delete(d.id) } }
        } message: { Text("Skann og bilder slettes fra telefonen. Det som er sendt inn, blir liggende i nettportalen.") }
    }
    private var header: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack { Wordmark(); Spacer(); Button { settings = true } label: { Image(systemName: "gearshape").font(.system(size: 20)).frame(width: 44, height: 44) }.accessibilityLabel("Innstillinger") }
            HStack { Image(systemName: "magnifyingglass"); TextField("", text: $search, prompt: Text("Søk adresse").foregroundStyle(Color.paper.opacity(0.6))).accessibilityLabel("Søk adresse").autocorrectionDisabled() }
                .padding(.horizontal, 14).frame(height: 46).background(Color.paper.opacity(0.1), in: Capsule())
        }
        .foregroundStyle(Color.paper).padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 18).background(Color.night.ignoresSafeArea(edges: .top))
    }
    private var connect: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Koble til nettportalen").font(.display(23))
            Text("Der lages og redigeres plantegningene. Du kan skanne allerede nå og sende inn senere.").foregroundStyle(Color.dimmed)
            Button("Koble til") { connecting = true }.buttonStyle(MainButton(kind: .dark))
        }.panel().listRowSeparator(.hidden).listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 18, leading: 20, bottom: 8, trailing: 20))
    }
    @ViewBuilder private func section(_ t: String, _ l: [Project]) -> some View {
        if !l.isEmpty {
            Section {
                ForEach(l) { p in
                    Button { app.path = [p.id] } label: {
                        HStack(alignment: .center) {
                            VStack(alignment: .leading, spacing: 3) { Text(p.title).font(.strong(17)); Text(p.place.isEmpty ? p.updated.formatted(date: .abbreviated, time: .omitted) : p.place).font(.text(14, relativeTo: .subheadline)).foregroundStyle(Color.dimmed) }
                            Spacer(minLength: 10); StageChip(stage: p.stage)
                        }.padding(.vertical, 6).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 20))
                    .swipeActions { Button("Slett") { deleting = p }.tint(.red) }
                }
            } header: { Text(t).font(.display(21)).foregroundStyle(Color.night).padding(.top, 8).padding(.leading, 4) }
        }
    }
}

struct NewProjectScreen: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @StateObject private var locator = Locator()
    @State private var p = Project()
    @State private var hits: [AddressSearch.Hit] = []
    @State private var picked = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Ny bolig").font(.display(34))
                    TextField("Gate og nummer", text: $p.address).textContentType(.streetAddressLine1).field()
                    ForEach(hits) { h in Button { choose(h) } label: { VStack(alignment: .leading) { Text(h.adressetekst).font(.strong()); Text("\(h.postnummer ?? "") \(h.city)").font(.text(14, relativeTo: .subheadline)).foregroundStyle(Color.dimmed) }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4).contentShape(Rectangle()) }.buttonStyle(.plain) }
                    Button { locator.find() } label: { Label("Bruk min posisjon", systemImage: "location") }.font(.strong()).foregroundStyle(Color.brown)
                    HStack { TextField("Postnr", text: $p.postcode).keyboardType(.numberPad).field().frame(width: 110); TextField("Sted", text: $p.city).field() }
                    TextField("Leilighet, f.eks. H0201 (valgfritt)", text: $p.unit).field()
                    HStack { Text("Første etasje"); Spacer(); Picker("Første etasje", selection: $p.firstFloor) { ForEach(Floors.choices, id: \.self) { Text($0) } }.tint(.brown) }.field()
                    if app.portals.count > 1 { HStack { Text("Sendes til"); Spacer(); Picker("Sendes til", selection: $p.portalId) { ForEach(app.portals) { Text($0.name).tag(UUID?.some($0.id)) } }.tint(.brown) }.field() }
                    Button("Opprett") { app.add(p); dismiss() }.buttonStyle(MainButton()).disabled(p.address.trimmingCharacters(in: .whitespaces).isEmpty).padding(.top, 6)
                }.padding(20)
            }
            .screen().scrollDismissesKeyboard(.interactively)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
            .onAppear { p.portalId = app.portals.first?.id }
            .task(id: p.address) {
                guard p.address.count > 2, p.address != picked else { hits = []; return }
                try? await Task.sleep(for: .milliseconds(350)); if Task.isCancelled { return }
                if let h = try? await AddressSearch.fetch(AddressSearch.url(text: p.address)), !Task.isCancelled { hits = Array(h.prefix(5)) }
            }
            .onChange(of: locator.hits) { _, h in hits = Array(h.prefix(5)) }
            .alert("Posisjon", isPresented: Binding(get: { locator.error != nil }, set: { if !$0 { locator.error = nil } })) { Button("OK") {} } message: { Text(locator.error ?? "") }
        }.tint(.brown)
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
    @State private var connecting = false
    @State private var renaming: ScannedRoom?
    @State private var name = ""
    @State private var file: URL?
    @State private var tips = false
    @AppStorage("seenTips") private var seenTips = false

    var body: some View {
        if let p = app.project(id) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) { Text(p.title).font(.display(34)).fixedSize(horizontal: false, vertical: true); if !p.place.isEmpty { Text(p.place).foregroundStyle(Color.dimmed) }; StageChip(stage: p.stage) }
                    actions(p)
                    if p.sentAt != nil || p.status != .new { StatusPanel(project: p, sending: app.sending[id]) }
                    let done = app.files.finished(id)
                    if p.status == .delivered {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Ferdige plantegninger").font(.display(23))
                            ForEach(done, id: \.self) { u in if let i = UIImage(contentsOfFile: u.path) { Image(uiImage: i).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 8)).accessibilityLabel(u.deletingPathExtension().lastPathComponent) } }
                            if done.isEmpty { Button("Hent plantegningene") { Task { await app.fetchFinished(id) } }.buttonStyle(MainButton(kind: .line)) } else { ShareLink(items: done) { Label("Del", systemImage: "square.and.arrow.up") }.buttonStyle(MainButton(kind: .line)) }
                        }.panel()
                    }
                    if !p.rooms.isEmpty { rooms(p) }
                }.padding(20)
            }
            .screen().navigationBarTitleDisplayMode(.inline)
            .fullScreenCover(isPresented: $scanning) { ScanScreen(id: id) }
            .sheet(isPresented: $tips) { TipsScreen { seenTips = true; tips = false; scanning = true } }
            .task(id: p.status) { if p.status == .processing { await app.follow(id) } }
            .sheet(isPresented: $connecting) { ConnectScreen() }
            .alert("Nytt navn", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) { TextField("Navn", text: $name); Button("Lagre") { if let r = renaming, !name.isEmpty { app.renameRoom(r.id, name, in: id) } }; Button("Avbryt", role: .cancel) {} }
            .task { if p.status == .delivered && app.files.finished(id).isEmpty { await app.fetchFinished(id) } }
        }
    }
    @ViewBuilder private func actions(_ p: Project) -> some View {
        VStack(spacing: 10) {
            if p.needsUpload || (p.status == .new && !p.rooms.isEmpty) {
                if p.portalId != nil { Button { Task { await app.sync(id) } } label: { if app.isSending(id) { HStack(spacing: 10) { ProgressView(); Text(app.sending[id].map { $0.total > 0 ? "Sender bilder \($0.done) av \($0.total) …" : "Sender …" } ?? "Sender …") } } else { Text(p.sentAt == nil ? "Send inn skannen" : "Send inn på nytt") } }.buttonStyle(MainButton()).disabled(app.isSending(id)) }
                else if app.portals.isEmpty { Button("Koble til og send inn") { connecting = true }.buttonStyle(MainButton()) }
                else { ForEach(app.portals) { c in Button("Send til \(c.name)") { app.update(id) { $0.portalId = c.id; $0.needsUpload = true }; Task { await app.sync(id) } }.buttonStyle(MainButton()) } }
            }
            if RoomCaptureSession.isSupported { Button(p.rooms.isEmpty ? "Skann boligen" : "Skann flere rom") { if seenTips { scanning = true } else { tips = true } }.buttonStyle(MainButton(kind: p.rooms.isEmpty ? .sand : .line)).disabled(app.isSending(id)) }
            else { Text("Denne telefonen har ikke LiDAR og kan ikke skanne.").foregroundStyle(Color.dimmed).frame(maxWidth: .infinity, alignment: .leading) }
            if p.portalId == nil && !p.rooms.isEmpty { if let u = file { ShareLink("Del skannfilen", item: u).font(.strong()).foregroundStyle(Color.brown).padding(.top, 4) } else { Color.clear.frame(height: 0).onAppear { file = try? app.files.scanFile(p) } } }
        }
        .onChange(of: p.rooms) { _, _ in file = nil }
    }
    private func rooms(_ p: Project) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Skannede rom").font(.display(23))
            ForEach(Floors.sort(p.rooms.map(\.floor)), id: \.self) { f in
                Text(f).font(.strong(14, relativeTo: .subheadline)).foregroundStyle(Color.dimmed).padding(.top, 8)
                ForEach(p.rooms.filter { $0.floor == f }) { r in
                    HStack { Text(r.name); Spacer(); Menu { Button("Gi nytt navn") { name = r.name; renaming = r }; Button("Slett rommet", role: .destructive) { app.removeRoom(r.id, from: id) } } label: { Image(systemName: "ellipsis").frame(width: 44, height: 40) }.accessibilityLabel("Valg for \(r.name)") }
                }
            }
        }.panel()
    }
}

/// Where the home is in the work: scanned, sent, checked by Claude, ready for the final check, delivered.
struct StatusPanel: View {
    struct Step: Identifiable { var id: String; var done: Bool; var now: Bool }
    let project: Project
    let sending: (done: Int, total: Int)?
    private var steps: [Step] {
        let s = project.status, sent = project.sentAt != nil || s != .new, checked = [.review, .draft, .delivered].contains(s)
        return [Step(id: "Skannet", done: !project.rooms.isEmpty || s != .new, now: false), Step(id: "Sendt inn", done: sent && sending == nil, now: sending != nil),
                Step(id: "Claude sjekker", done: checked, now: s == .processing || s == .scanned), Step(id: "Til kontroll", done: s == .delivered, now: [.review, .draft].contains(s)), Step(id: "Levert", done: s == .delivered, now: false)]
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Status").font(.display(23))
            ForEach(steps) { st in
                HStack(spacing: 12) {
                    Circle().fill(st.done ? Color.leaf : st.now ? Color.sand : Color.clear).overlay(Circle().stroke(st.done ? Color.leaf : st.now ? Color.sand : Color.dimmed.opacity(0.5), lineWidth: 2)).frame(width: 14, height: 14)
                    Text(st.id).font(st.now ? Font.strong() : Font.text()).foregroundStyle(st.done || st.now ? Color.night : Color.dimmed)
                    if st.now { Spacer(); ProgressView() }
                }.accessibilityElement(children: .combine).accessibilityValue(st.done ? "Ferdig" : st.now ? "Pågår" : "")
            }
            if let t = project.aiText { Text(t).font(.text(15, relativeTo: .subheadline)).foregroundStyle(Color.dimmed) }
            if project.status == .review || project.status == .draft { Text("Tegningen kontrolleres og leveres i nettportalen.").font(.text(15, relativeTo: .subheadline)).foregroundStyle(Color.dimmed) }
        }.panel()
    }
}

/// Shown before the first scan: how to scan so the drawing and Claude's checks come out well.
struct TipsScreen: View {
    let start: () -> Void
    @Environment(\.dismiss) private var dismiss
    private let tips: [(String, String)] = [
        ("lightbulb", "Slå på lysene og åpne dørene mellom rommene."),
        ("figure.walk", "Skann ett rom om gangen. Start ved døren og gå rolig langs veggene."),
        ("iphone", "Hold telefonen i brysthøyde og pek den litt ned, så den ser både gulv og vegger."),
        ("camera", "Appen tar bilder underveis. Claude bruker dem til å legge inn dusj, kjøkkenbenk og annet skanneren ikke finner."),
        ("checkmark.seal", "Etter innsending sjekker Claude tegningen. Du gjør siste kontroll i nettportalen."),
    ]
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text("Slik skanner du").font(.display(34))
                    ForEach(tips, id: \.1) { t in HStack(alignment: .top, spacing: 14) { Image(systemName: t.0).font(.system(size: 22)).foregroundStyle(Color.brown).frame(width: 30); Text(t.1).fixedSize(horizontal: false, vertical: true) } }
                    Button("Start skanningen", action: start).buttonStyle(MainButton()).padding(.top, 8)
                }.padding(20)
            }.screen().toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
        }.tint(.brown)
    }
}

/// Connects to a portal with the QR code or the typed code it shows.
struct ConnectScreen: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var host = ""
    @State private var code = ""
    @State private var busy = false
    @State private var camera = false
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Koble til").font(.display(34))
                    Text("Åpne nettportalen på PC-en, velg «iPhone» og «Lag kode».").foregroundStyle(Color.dimmed)
                    if camera { QRScanner { s in if let u = URL(string: s), case let .connect(h, c)? = DeepLink(u) { camera = false; host = h; code = c } }.frame(height: 280).clipShape(RoundedRectangle(cornerRadius: 16)) }
                    else { Button { AVCaptureDevice.requestAccess(for: .video) { ok in DispatchQueue.main.async { if ok { camera = true } else { app.message = "Gi Planskann tilgang til kameraet i Innstillinger, eller skriv inn koden." } } } } label: { Label("Skann QR-koden", systemImage: "qrcode.viewfinder") }.buttonStyle(MainButton(kind: .dark)) }
                    TextField("Adresse til portalen", text: $host).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().field()
                    TextField("Kode", text: $code).textInputAutocapitalization(.characters).autocorrectionDisabled().field()
                    Button("Koble til \(host)") { busy = true; Task { let ok = await app.connect(host: host, code: code.trimmingCharacters(in: .whitespaces)); busy = false; if ok { dismiss() } } }.buttonStyle(MainButton()).disabled(host.isEmpty || code.isEmpty || busy)
                }.padding(20)
            }.screen().toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
        }.tint(.brown)
    }
}
struct QRScanner: UIViewRepresentable {
    var found: (String) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(found) }
    func makeUIView(context: Context) -> Preview {
        let v = Preview(), s = context.coordinator.session, out = AVCaptureMetadataOutput()
        if let d = AVCaptureDevice.default(for: .video), let i = try? AVCaptureDeviceInput(device: d), s.canAddInput(i), s.canAddOutput(out) { s.addInput(i); s.addOutput(out); out.setMetadataObjectsDelegate(context.coordinator, queue: .main); out.metadataObjectTypes = [.qr] }
        v.layer.addSublayer(v.video); v.video.session = s; v.video.videoGravity = .resizeAspectFill
        DispatchQueue.global().async { s.startRunning() }
        return v
    }
    func updateUIView(_ v: Preview, context: Context) {}
    static func dismantleUIView(_ v: Preview, coordinator c: Coordinator) { let s = c.session; DispatchQueue.global().async { s.stopRunning() } }
    final class Preview: UIView { let video = AVCaptureVideoPreviewLayer(); override func layoutSubviews() { super.layoutSubviews(); video.frame = bounds } }
    final class Coordinator: NSObject, AVCaptureMetadataOutputObjectsDelegate {
        let session = AVCaptureSession(); let found: (String) -> Void
        init(_ f: @escaping (String) -> Void) { found = f }
        func metadataOutput(_ o: AVCaptureMetadataOutput, didOutput m: [AVMetadataObject], from c: AVCaptureConnection) { if let s = (m.first as? AVMetadataMachineReadableCodeObject)?.stringValue { found(s) } }
    }
}
struct SettingsScreen: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @AppStorage("recordScans") private var record = true
    @AppStorage("recordingDays") private var days = 30
    @State private var connecting = false
    @State private var removing: PortalConnection?
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Innstillinger").font(.display(34))
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Portaler").font(.display(23))
                        ForEach(app.portals) { c in HStack { VStack(alignment: .leading) { Text(c.name).font(.strong()); Text(c.host).font(.text(14, relativeTo: .subheadline)).foregroundStyle(Color.dimmed) }; Spacer(); Button("Koble fra") { removing = c }.foregroundStyle(Color.brown) } }
                        Button(app.portals.isEmpty ? "Koble til en portal" : "Koble til en til") { connecting = true }.buttonStyle(MainButton(kind: .line))
                    }.panel()
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Bilder fra skanning").font(.display(23))
                        Toggle("Ta bilder mens du skanner", isOn: $record).tint(.leaf)
                        Text("Noen bilder per rom sendes med skannen, så dusj og innredning kan kontrolleres ved redigering.").font(.text(14, relativeTo: .subheadline)).foregroundStyle(Color.dimmed)
                        HStack { Text("Slett fra telefonen etter"); Spacer(); Picker("Slett etter", selection: $days) { Text("7 dager").tag(7); Text("30 dager").tag(30); Text("90 dager").tag(90) }.tint(.brown) }
                    }.panel()
                }.padding(20)
            }.screen().toolbar { ToolbarItem(placement: .confirmationAction) { Button("Ferdig") { dismiss() } } }
            .sheet(isPresented: $connecting) { ConnectScreen() }
            .confirmationDialog("Koble fra \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) { Button("Koble fra", role: .destructive) { if let r = removing { app.disconnect(r) } } } message: { Text("Boligene blir liggende på telefonen.") }
        }.tint(.brown)
    }
}
