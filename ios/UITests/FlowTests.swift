import XCTest

/// Walks through the app without LiDAR, using sample homes.
final class FlowTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }
    private func shot(_ app: XCUIApplication, _ name: String) { let a = XCTAttachment(screenshot: app.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
    private func tap(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) { XCTAssertTrue(e.waitForExistence(timeout: 20), "missing \(e)", file: file, line: line); e.tap() }
    private func start() -> XCUIApplication { let app = XCUIApplication(); app.launchArguments = ["-sample"]; app.launch(); return app }

    func testHistoryProjectAndRooms() {
        let app = start(); let home = app.staticTexts["Eksempelveien 12"]; XCTAssertTrue(home.waitForExistence(timeout: 30)); shot(app, "1-historikk")
        home.tap(); XCTAssertTrue(app.staticTexts["Skannede rom"].waitForExistence(timeout: 10)); XCTAssertTrue(app.buttons["Koble til og send inn"].exists); shot(app, "2-bolig")
        tap(app.buttons["Valg for Bod"]); tap(app.buttons["Slett rommet"]); XCTAssertTrue(app.staticTexts["Bod"].waitForNonExistence(timeout: 10))
    }
    func testNewHomeSurvivesRestart() {
        let app = start(); tap(app.buttons["Ny bolig"]); let a = app.textFields["Gate og nummer"]; tap(a); a.typeText("Testbakken 3"); shot(app, "3-ny-bolig")
        app.swipeUp(); tap(app.buttons["Opprett"]); XCTAssertTrue(app.staticTexts["Testbakken 3"].waitForExistence(timeout: 10)); shot(app, "4-ny-opprettet")
        app.terminate(); app.launch(); XCTAssertTrue(app.staticTexts["Testbakken 3"].waitForExistence(timeout: 20))
    }
    func testClaudeProgress() {
        let app = start(); tap(app.staticTexts["Sjøkanten 3"]); XCTAssertTrue(app.staticTexts["Claude sjekker rom 6 av 9 …"].waitForExistence(timeout: 10)); XCTAssertTrue(app.staticTexts["Status"].exists); shot(app, "7-claude-sjekker")
    }
    func testConnectAndSettings() {
        let app = start(); tap(app.buttons["Koble til"]); XCTAssertTrue(app.buttons["Skann QR-koden"].waitForExistence(timeout: 10)); shot(app, "5-koble-til"); tap(app.buttons["Avbryt"])
        tap(app.buttons["Innstillinger"]); XCTAssertTrue(app.staticTexts["Bilder fra skanning"].waitForExistence(timeout: 10)); shot(app, "6-innstillinger")
    }
}
