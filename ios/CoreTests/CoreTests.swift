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
    func testFinishedFilesReplaceOldAndNamesAreSafe() throws {
        let f = try files(), id = UUID()
        try f.saveFinished([("A - Kjeller.jpg", Data([1])), ("A - Loft.jpg", Data([1]))], id); try f.saveFinished([("../../A - Kjeller.jpg", Data([2]))], id)
        XCTAssertEqual(f.finished(id).count, 1); XCTAssertFalse(f.finished(id)[0].lastPathComponent.contains("/")); XCTAssertEqual(try Data(contentsOf: f.finished(id)[0]), Data([2]))
    }
    func testPhotosAreSpreadOverTheRoomAndRemovedWithIt() throws {
        let f = try files(), p = UUID(), r = UUID(), dir = try f.recordingFolder(p, room: r)
        for i in 1...40 { try Data([1]).write(to: dir.appendingPathComponent(String(format: "%05d.jpg", i))) }; try Data([1]).write(to: dir.appendingPathComponent("00001.depth"))
        let n = f.photos(p, room: r).map(\.lastPathComponent); XCTAssertEqual(n.count, 8); XCTAssertEqual(n.first, "00001.jpg"); XCTAssertEqual(n.last, "00040.jpg"); XCTAssertEqual(Set(n).count, 8)
        try f.deleteRoom(r, project: p); XCTAssertTrue(f.photos(p, room: r).isEmpty)
    }
    func testStage() {
        var p = Project(); XCTAssertEqual(p.stage, .waiting); p.rooms = [.init(name: "Bod", floor: "Kjeller")]; XCTAssertEqual(p.stage, .notSent)
        p.status = .scanned; XCTAssertEqual(p.stage, .processing); p.status = .review; XCTAssertEqual(p.stage, .review); p.status = .scanned; p.needsUpload = true; XCTAssertEqual(p.stage, .notSent); p.needsUpload = false; p.status = .delivered; XCTAssertEqual(p.stage, .delivered)
    }
    func testRecordingsExpire() throws {
        let f = try files(); var p = Project(); p.updated = Date(timeIntervalSinceNow: -40 * 86400); try f.save(p); let r = try f.folder(p.id, "recording")
        f.removeRecordings(olderThan: 60); XCTAssertTrue(FileManager.default.fileExists(atPath: r.path)); f.removeRecordings(olderThan: 30); XCTAssertFalse(FileManager.default.fileExists(atPath: r.path)); XCTAssertEqual(f.loadAll().count, 1)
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
        let f = try files(), room1 = UUID(); p.rooms = [.init(id: room1, name: "Stue", floor: "1.etasje")]
        var sc = room(room1, "Rom"); sc.polygon = [[0, 0], [5, 0.02], [5.01, 4], [0, 4]]; sc.objects = [.init(category: "sofa", x: 1.5, y: 3.5, angle: 3.14, w: 2.2, d: 0.9, h: 0.8, elev: 0.4)]
        try f.saveRoom(sc, raw: nil, project: p.id); let doc = try XCTUnwrap(f.scan(p)), done = try await c.sendScan(r.id, doc); XCTAssertEqual(done.status, "scanned")
        try await c.clearPhotos(r.id); try await c.sendPhoto(r.id, room: room1, name: "00001.jpg", data: Data([1, 2, 3]))
        let none = try await c.files(r.id); XCTAssertTrue(none.isEmpty); let back = try await c.project(r.id); XCTAssertEqual(back.address, "Ærfuglveien 3 B"); let found = try await c.projects(search: "fugl"); XCTAssertEqual(found.first?.status, "scanned")
        do { _ = try await c.sendScan(r.id, ScanDocument(rooms: [])); XCTFail("empty scan accepted") } catch let e as PortalError { XCTAssertEqual(e.status, 400) }
    }
}
