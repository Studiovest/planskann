import SwiftUI

@main struct PlanskannApp: App {
    @StateObject private var app = AppModel()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            HistoryScreen()
                .environmentObject(app).tint(.brown).preferredColorScheme(.light)
                .onOpenURL { app.open($0) }
                .onChange(of: phase, initial: true) { _, p in if p == .active { Task { await app.refresh() } } }
                .alert("Planskann", isPresented: Binding(get: { app.message != nil }, set: { if !$0 { app.message = nil } })) { Button("OK") {} } message: { Text(app.message ?? "") }
                .confirmationDialog("Koble til portal?", isPresented: Binding(get: { app.pairing != nil }, set: { if !$0 { app.pairing = nil } }), titleVisibility: .visible, presenting: app.pairing) { link in
                    if case let .connect(host, code) = link { Button("Koble til \(host)") { Task { _ = await app.connect(host: host, code: code) } } }
                } message: { _ in Text("Portalen får skannene og bildene du sender inn. Koble bare til portaler du kjenner.") }
        }
    }
}
