import RoomPlan
import SwiftUI

@MainActor final class ScanModel: ObservableObject {
    enum Phase { case ready, capturing, processing, naming }
    @Published var phase: Phase = .ready
    @Published var floor = "1.etasje"
    @Published var name = ""
    @Published var error: String?
    let session = UUID()
    let controller = ScanViewController()
    private(set) var captured: CapturedRoom?
    private var recorder: ScanRecorder?
    private var folder: (UUID) -> URL? = { _ in nil }
    private(set) var roomId = UUID()

    func setUp(folder: @escaping (UUID) -> URL?) {
        self.folder = folder
        controller.onRoom = { [weak self] r in self?.captured = r; self?.name = ScanModel.suggest(r); self?.phase = .naming }
        controller.onError = { [weak self] e in self?.recorder?.stop(); self?.error = e; self?.phase = .ready }
    }
    func start() { roomId = UUID(); recorder = folder(roomId).map(ScanRecorder.init); phase = .capturing; controller.startRoom(); recorder?.start(controller.arSession) }
    func finish() { phase = .processing; recorder?.stop(); controller.finishRoom() }
    func take() -> CapturedRoom? { defer { captured = nil; phase = .ready }; return captured }
    func end() { recorder?.stop(); controller.end() }

    static func suggest(_ r: CapturedRoom) -> String {
        let c = Set(r.objects.map { String(describing: $0.category) })
        if c.contains("toilet") || c.contains("bathtub") { return "Bad" }
        if !c.isDisjoint(with: ["stove", "refrigerator", "dishwasher", "oven"]) { return "Kjøkken" }
        if c.contains("washerDryer") { return "Vaskerom" }
        if c.contains("bed") { return "Soverom" }
        return !c.isDisjoint(with: ["sofa", "television", "fireplace"]) ? "Stue" : "Gang"
    }
}
struct ScanCamera: UIViewControllerRepresentable {
    let controller: ScanViewController
    func makeUIViewController(context: Context) -> ScanViewController { controller }
    func updateUIViewController(_ c: ScanViewController, context: Context) {}
}

struct ScanScreen: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @StateObject private var scan = ScanModel()
    @AppStorage("recordScans") private var record = true
    let id: UUID
    private let names = ["Stue", "Kjøkken", "Soverom", "Bad", "WC", "Gang", "Entré", "Vaskerom", "Bod", "Garderobe", "Kontor", "Spisestue", "Kjellerstue", "Loftstue", "Balkong", "Terrasse"]
    private var rooms: [ScannedRoom] { app.project(id)?.rooms.filter { $0.floor == scan.floor } ?? [] }

    var body: some View {
        ZStack {
            ScanCamera(controller: scan.controller).ignoresSafeArea()
            VStack(spacing: 12) { top; Spacer(); if scan.phase == .naming { naming } else { bottom } }.padding()
        }
        .font(.text()).environment(\.colorScheme, .light).tint(Color.brown).statusBarHidden().interactiveDismissDisabled()
        .onAppear {
            scan.floor = app.project(id).map { $0.rooms.last?.floor ?? $0.firstFloor } ?? "1.etasje"
            scan.setUp { [files = app.files, record] room in record ? (try? files.recordingFolder(id, room: room)) : nil }
        }
        .onDisappear { scan.end() }
        .alert("Skanning", isPresented: Binding(get: { scan.error != nil }, set: { if !$0 { scan.error = nil } })) { Button("OK") {} } message: { Text(scan.error ?? "") }
    }
    private var top: some View {
        HStack(alignment: .top) {
            Menu {
                ForEach(Floors.choices, id: \.self) { f in Button(f) { scan.floor = f } }
            } label: { Label(scan.floor, systemImage: "square.3.layers.3d").padding(12).background(.thickMaterial, in: Capsule()) }
                .disabled(scan.phase != .ready)
            Spacer()
            if !rooms.isEmpty { MiniMap(rooms: rooms.compactMap { app.files.room($0.id, project: id) }.filter { $0.session == scan.session.uuidString }).frame(width: 120, height: 120).background(.thickMaterial, in: RoundedRectangle(cornerRadius: 14)) }
        }
    }
    @ViewBuilder private var bottom: some View {
        switch scan.phase {
        case .capturing:
            Button { scan.finish() } label: { Text("Rommet er ferdig").frame(maxWidth: .infinity) }.buttonStyle(MainButton())
        case .processing: ProgressView("Behandler rommet …").padding().background(.thickMaterial, in: RoundedRectangle(cornerRadius: 14))
        default:
            VStack(spacing: 10) {
                Text(rooms.isEmpty ? "Stå midt i rommet. Gå sakte langs veggene og hold telefonen rett frem." : "\(rooms.count) rom på \(scan.floor). Gå til neste rom uten å lukke appen.").multilineTextAlignment(.center)
                Button { scan.start() } label: { Text(rooms.isEmpty ? "Skann første rom" : "Skann neste rom").frame(maxWidth: .infinity) }.buttonStyle(MainButton())
                HStack {
                    if !rooms.isEmpty { Button("Neste etasje") { scan.floor = Floors.next(after: scan.floor) } }
                    Spacer()
                    Button("Avslutt skanning") { scan.end(); dismiss() }
                }
            }.padding().background(.thickMaterial, in: RoundedRectangle(cornerRadius: 18))
        }
    }
    private var naming: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Hva heter rommet?").font(.display(24))
            TextField("Navn", text: $scan.name).textFieldStyle(.roundedBorder).submitLabel(.done)
            ScrollView(.horizontal, showsIndicators: false) { HStack { ForEach(names, id: \.self) { n in Button(n) { scan.name = n }.buttonStyle(.bordered) } } }
            HStack {
                Button("Skann på nytt", role: .destructive) { _ = scan.take(); scan.start() }.font(.strong())
                Spacer()
                Button("Lagre rom") { store() }.buttonStyle(MainButton()).frame(width: 170)
            }
        }.padding().background(.thickMaterial, in: RoundedRectangle(cornerRadius: 18))
    }
    private func store() {
        guard let r = scan.take() else { return }
        var name = scan.name.trimmingCharacters(in: .whitespaces); if name.isEmpty { name = "Rom" }
        if name == "Soverom" { let n = app.project(id)?.rooms.filter { $0.name.hasPrefix("Soverom") }.count ?? 0; if n > 0 { name += " \(n + 1)" } }
        app.addRoom(RoomConverter.convert(r, id: scan.roomId, session: scan.session, name: name), raw: try? JSONEncoder().encode(r), floor: scan.floor, to: id)
    }
}
/// Small outline of the floor so far, to spot rooms that were missed.
struct MiniMap: View {
    var rooms: [ScanDocument.Room]
    var body: some View {
        Canvas { ctx, size in
            let shapes = rooms.map { r in r.polygon ?? r.walls.map { [$0.x, $0.y] } }.filter { $0.count > 2 }
            let all = shapes.flatMap { $0 }
            guard let x0 = all.map({ $0[0] }).min(), let x1 = all.map({ $0[0] }).max(), let y0 = all.map({ $0[1] }).min(), let y1 = all.map({ $0[1] }).max() else { return }
            let k = min((size.width - 20) / max(x1 - x0, 1), (size.height - 20) / max(y1 - y0, 1))
            for s in shapes {
                var p = Path(); p.addLines(s.map { CGPoint(x: 10 + ($0[0] - x0) * k, y: 10 + ($0[1] - y0) * k) }); p.closeSubpath()
                ctx.fill(p, with: .color(Color.sand.opacity(0.35))); ctx.stroke(p, with: .color(.primary), lineWidth: 1.5)
            }
        }.accessibilityLabel("\(rooms.count) rom skannet")
    }
}
