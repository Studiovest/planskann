import SwiftUI
import WebKit

/// The floor plan editor. The same page runs in the portal, so both always draw identically.
struct StudioView: UIViewRepresentable {
    struct Setup { var project: [String: Any]; var plan: Data?; var scan: Data?; var styles: Data; var styleId: String?; var host: [String: Any] }
    let setup: Setup
    let handle: Handle
    var onPlan: (Data, String?) -> Void = { _, _ in }
    var onStyles: (Data) -> Void = { _ in }
    var onExport: ([(name: String, data: Data)], Bool) -> Void = { _, _ in }

    /// Lets the surrounding screen save the last change before it closes.
    final class Handle: ObservableObject {
        weak var web: WKWebView?
        var accept: (([String: Any]) -> Void)?
        @MainActor func flush() async {
            guard let s = try? await web?.evaluateJavaScript("PlanStudio.flush()") as? String, let m = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any] else { return }
            accept?(m)
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(Weak(context.coordinator), name: "studio")
        let w = WKWebView(frame: .zero, configuration: cfg)
        w.scrollView.isScrollEnabled = false; w.scrollView.contentInsetAdjustmentBehavior = .never; w.isOpaque = false; w.navigationDelegate = context.coordinator
        if let u = Bundle.main.url(forResource: "studio", withExtension: "html") { w.loadFileURL(u, allowingReadAccessTo: u) }
        handle.web = w; context.coordinator.web = w
        handle.accept = { [weak c = context.coordinator] in c?.store($0) }
        return w
    }
    func updateUIView(_ v: WKWebView, context: Context) { context.coordinator.parent = self }
    static func dismantleUIView(_ v: WKWebView, coordinator: Coordinator) { v.configuration.userContentController.removeScriptMessageHandler(forName: "studio") }

    final class Weak: NSObject, WKScriptMessageHandler {
        weak var target: Coordinator?
        init(_ t: Coordinator) { target = t }
        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.receive(m) }
    }
    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: StudioView
        weak var web: WKWebView?
        init(_ p: StudioView) { parent = p }

        func receive(_ msg: WKScriptMessage) {
            guard let s = msg.body as? String, let m = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any] else { return }
            switch m["type"] as? String {
            case "ready": load()
            case "save", "styles": store(m)
            case "export":
                let files = (m["files"] as? [[String: Any]] ?? []).compactMap { f -> (name: String, data: Data)? in
                    guard let n = f["name"] as? String, let b = f["base64"] as? String, let d = Data(base64Encoded: b) else { return nil }
                    return (n, d)
                }
                parent.onExport(files, m["deliver"] as? Bool ?? false)
            default: break
            }
        }
        func store(_ m: [String: Any]) {
            if let p = m["plan"] as? [String: Any], let d = try? JSONSerialization.data(withJSONObject: p, options: .sortedKeys) { parent.onPlan(d, m["styleId"] as? String) }
            if let l = m["styles"] as? [[String: Any]], let d = try? JSONSerialization.data(withJSONObject: l) { parent.onStyles(d) }
        }
        private func load() {
            let s = parent.setup
            func obj(_ d: Data?) -> Any { d.flatMap { try? JSONSerialization.jsonObject(with: $0) } ?? NSNull() }
            let payload: [String: Any] = ["project": s.project, "plan": obj(s.plan), "scan": obj(s.scan), "styles": obj(s.styles), "styleId": s.styleId ?? NSNull(), "host": s.host]
            guard let d = try? JSONSerialization.data(withJSONObject: payload), let text = String(data: d, encoding: .utf8) else { return }
            web?.callAsyncJavaScript("PlanStudio.load(JSON.parse(payload))", arguments: ["payload": text], in: nil, in: .page, completionHandler: nil)
        }
        /// The editor is an offline page and never needs to go anywhere else.
        func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction) async -> WKNavigationActionPolicy { a.request.url?.isFileURL == true && a.navigationType == .other ? .allow : .cancel }
    }
}

struct EditorScreen: View {
    @EnvironmentObject var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @StateObject private var handle = StudioView.Handle()
    @State private var share: ShareItems?
    let id: UUID
    @State private var setup: StudioView.Setup?

    var body: some View {
        NavigationStack {
            Group {
                if let setup {
                    StudioView(setup: setup, handle: handle, onPlan: { app.savePlan(id, plan: $0, style: $1) }, onStyles: { try? app.files.saveStyles($0) }, onExport: export)
                }
            }
            .ignoresSafeArea(edges: .bottom)
            .navigationTitle(app.project(id)?.title ?? "").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarLeading) { Button("Ferdig") { Task { await handle.flush(); await app.sync(id); dismiss() } } } }
        }
        .interactiveDismissDisabled()
        .onAppear { if setup == nil { setup = makeSetup() } }
        .sheet(item: $share) { ActivityView(items: $0.urls) }
    }
    private func makeSetup() -> StudioView.Setup? {
        guard let p = app.project(id) else { return nil }
        let scan = p.hasPlan ? nil : app.files.scan(p).flatMap { try? ProjectFiles.encoder.encode($0) }
        return .init(project: ["address": p.title, "firstFloor": p.firstFloor], plan: p.hasPlan ? app.files.plan(id) : nil, scan: scan, styles: app.files.styles(), styleId: p.styleId, host: ["deliver": p.portalId != nil])
    }
    private func export(_ f: [(name: String, data: Data)], deliver: Bool) {
        do {
            let urls = try app.files.saveExports(f, id)
            if deliver { Task { await handle.flush(); app.update(id) { $0.needsDelivery = true }; await app.sync(id) } } else { share = ShareItems(urls: urls) }
        } catch { app.message = error.localizedDescription }
    }
}
struct ShareItems: Identifiable { let id = UUID(); var urls: [URL] }
struct ActivityView: UIViewControllerRepresentable {
    var items: [URL]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ c: UIActivityViewController, context: Context) {}
}
/// Style designer on a sample home.
struct StylesScreen: View {
    @EnvironmentObject var app: AppModel
    @StateObject private var handle = StudioView.Handle()
    var body: some View {
        StudioView(setup: .init(project: ["address": "Eksempelbolig"], plan: nil, scan: nil, styles: app.files.styles(), styleId: nil, host: ["sample": true, "tab": "style"]), handle: handle, onStyles: { try? app.files.saveStyles($0) })
            .ignoresSafeArea(edges: .bottom).navigationTitle("Stiler").navigationBarTitleDisplayMode(.inline)
    }
}
