import SwiftUI

@main struct PlanskannApp: App {
    @StateObject private var app = AppModel()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            HistoryScreen()
                .environmentObject(app).tint(Color(red: 0.04, green: 0.43, blue: 0.37))
                .onOpenURL { app.open($0) }
                .onChange(of: phase) { _, p in if p == .active { Task { await app.syncAll() } } }
                .alert("Planskann", isPresented: Binding(get: { app.message != nil }, set: { if !$0 { app.message = nil } })) { Button("OK") {} } message: { Text(app.message ?? "") }
                .confirmationDialog("Tegningen er endret et annet sted", isPresented: Binding(get: { app.conflict != nil }, set: { if !$0 { app.conflict = nil } }), titleVisibility: .visible, presenting: app.conflict) { id in
                    Button("Bruk min versjon") { Task { await app.sync(id, overwrite: true) } }
                    Button("Hent portalens versjon", role: .destructive) { Task { await app.takeRemote(id) } }
                }
                .confirmationDialog("Koble til portal?", isPresented: Binding(get: { app.pairing != nil }, set: { if !$0 { app.pairing = nil } }), titleVisibility: .visible, presenting: app.pairing) { link in
                    if case let .connect(host, code) = link { Button("Koble til \(host)") { Task { _ = await app.connect(host: host, code: code) } } }
                } message: { _ in Text("Portalen får tegningene du velger å sende dit. Koble bare til portaler du kjenner.") }
        }
    }
}
