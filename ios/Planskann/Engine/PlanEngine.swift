import Foundation
import JavaScriptCore

/// Makes the drawing from a scan with the same engine as the web app (Resources/engine.js), so no browser has to be open.
enum PlanEngine {
    struct Failure: LocalizedError { var errorDescription: String? }

    static func draw(_ scan: Data) throws -> Data {
        guard let url = Bundle.main.url(forResource: "engine", withExtension: "js"), let code = try? String(contentsOf: url, encoding: .utf8) else { throw Failure(errorDescription: "Tegnemotoren mangler i appen") }
        guard let js = JSContext() else { throw Failure(errorDescription: "Kunne ikke starte tegnemotoren") }
        var problem: String?
        js.exceptionHandler = { _, e in problem = e?.toString() }
        js.evaluateScript(code)
        js.setObject(String(decoding: scan, as: UTF8.self), forKeyedSubscript: "input" as NSString)
        let out = js.evaluateScript("JSON.stringify(Planskann.importScan(JSON.parse(input)))")?.toString()
        if let problem { throw Failure(errorDescription: "Tegningen feilet: \(problem)") }
        guard let out, out.hasPrefix("{") else { throw Failure(errorDescription: "Tegningen ble tom") }
        return Data(out.utf8)
    }
}
