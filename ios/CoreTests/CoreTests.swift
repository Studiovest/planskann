import XCTest
@testable import PlanskannCore

final class CoreTests: XCTestCase {
    func files() throws -> ProjectFiles { try ProjectFiles(root: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)) }
    func room(_ id: UUID, _ name: String) -> ScanDocument.Room { ScanDocument.Room(id: id.uuidString, session: "s", name: name) }

    func testFloorOrder() {
        XCTAssertEqual(Floors.sort(["Loft", "1.etasje", "Kjeller", "1.etasje", "2.etasje"]), ["Kjeller", "1.etasje", "2.etasje", "Loft"])
        XCTAssertEqual(Floors.next(after: "Kjeller"), "1.etasje"); XCTAssertEqual(Floors.next(after: "Underetasje"), "1.etasje"); XCTAssertEqual(Floors.next(after: "5.etasje"), "Loft")
    }
    func testProjectSurvivesRestartAndRenamedRoomIsUsed() throws {
        let f = try files(); var p = Project(); p.address = "Eksempelveien 1"
        let a = UUID(), b = UUID(); p.rooms = [.init(id: a, name: "Hovedsoverom", floor: "2.etasje"), .init(id: b, name: "Bod", floor: "Kjeller")]
        try f.saveRoom(room(a, "Soverom"), raw: Data("{}".utf8), project: p.id); try f.saveRoom(room(b, "Bod"), raw: nil, project: p.id); try f.save(p)
        let q = try XCTUnwrap(try ProjectFiles(root: f.root).loadAll().first); XCTAssertEqual(q.address, p.address)
        let s = try XCTUnwrap(f.scan(q)); XCTAssertEqual(s.floors.map(\.name), ["Kjeller", "2.etasje"]); XCTAssertEqual(s.floors[1].rooms[0].name, "Hovedsoverom")
    }
    func testNewExportReplacesOldAndNamesAreSafe() throws {
        let f = try files(), id = UUID()
        _ = try f.saveExports([("A - Kjeller.jpg", Data([1])), ("A - Loft.jpg", Data([1]))], id); _ = try f.saveExports([("../../A - Kjeller.jpg", Data([2]))], id)
        XCTAssertEqual(f.exports(id).count, 1); XCTAssertFalse(f.exports(id)[0].lastPathComponent.contains("/")); XCTAssertEqual(try Data(contentsOf: f.exports(id)[0]), Data([2]))
    }
    func testRebuildKeepsBackup() throws { let f = try files(), id = UUID(); try f.savePlan(Data("a".utf8), id); try f.removePlan(id); XCTAssertNil(f.plan(id)); XCTAssertEqual(try Data(contentsOf: f.folder(id).appendingPathComponent("plan-forrige.json")), Data("a".utf8)) }
    func testRecordingsExpire() throws {
        let f = try files(); var p = Project(); p.updated = Date(timeIntervalSinceNow: -40 * 86400); try f.save(p); let r = try f.folder(p.id, "recording"); try f.savePlan(Data(), p.id)
        f.removeRecordings(olderThan: 60); XCTAssertTrue(FileManager.default.fileExists(atPath: r.path)); f.removeRecordings(olderThan: 30); XCTAssertFalse(FileManager.default.fileExists(atPath: r.path)); XCTAssertNotNil(f.plan(p.id))
    }
    func testLinksAndHosts() {
        XCTAssertEqual(DeepLink(URL(string: "planskann://scan?host=portal.no&project=7")!), .scan(host: "portal.no", project: "7"))
        XCTAssertEqual(DeepLink(URL(string: "planskann://connect?host=portal.no:8443&code=AB")!), .connect(host: "portal.no:8443", code: "AB"))
        for bad in ["planskann://scan?host=portal.no", "https://scan?host=a.no&project=1", "planskann://scan?host=a.no%2Fx&project=1", "planskann://scan?host=u@evil.no&project=1"] { XCTAssertNil(DeepLink(URL(string: bad)!), bad) }
        XCTAssertNil(PortalConnection.url(for: "http://portal.no")); XCTAssertEqual(PortalConnection.url(for: " https://Portal.no/ ")?.absoluteString, "https://portal.no")
    }
    func testAddressReply() throws {
        let h = try AddressSearch.parse(Data(#"{"adresser":[{"adressetekst":"Storgata 1","postnummer":"5460","poststed":"HUSNES","kommunenavn":"KVINNHERAD","nummer":1},{"adressetekst":"Storgata 1","postnummer":"5460","poststed":"HUSNES","kommunenavn":"KVINNHERAD"}]}"#.utf8))
        XCTAssertEqual(h.count, 1); XCTAssertEqual(h[0].city, "Husnes")
    }
    /// Runs against the real server when PLANSKANN_TEST_URL and a pairing code are set.
    func testFullPortalFlow() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let u = env["PLANSKANN_TEST_URL"].flatMap(URL.init(string:)), let code = env["PLANSKANN_TEST_CODE"] else { throw XCTSkip("no server") }
        let paired = try await PortalClient.pair(base: u, code: code, device: "Test"); let c = PortalClient(base: u, key: paired.key)
        var p = Project(); p.address = "Ærfuglveien 3 B"; let r = try await c.save(p), again = try await c.save(p); XCTAssertEqual(r.id, again.id); p.remoteId = r.id
        let rev = try await c.savePlan(r.id, plan: Data(#"{"version":1,"floors":[{"name":"1.etasje"}]}"#.utf8), rev: r.rev, style: "varm"); XCTAssertEqual(rev, 1)
        do { _ = try await c.savePlan(r.id, plan: Data(#"{"floors":[]}"#.utf8), rev: 0, style: nil); XCTFail("should conflict") } catch let e as PortalError { XCTAssertEqual(e.status, 409) }
        try await c.upload(r.id, name: "Ærfuglveien 3 B - 1.etasje.jpg", data: Data([1, 2, 3])); let d = try await c.deliver(r.id); XCTAssertEqual(d.status, "delivered")
        let (back, plan) = try await c.project(r.id); XCTAssertEqual(back.address, "Ærfuglveien 3 B"); XCTAssertNotNil(plan); let found = try await c.projects(search: "fugl"); XCTAssertEqual(found.count, 1)
    }
}
