import XCTest

/// Walks through the app without LiDAR: new home, draw a room, close, reopen, export.
final class FlowTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }
    private func shot(_ app: XCUIApplication, _ name: String) { let a = XCTAttachment(screenshot: app.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a) }
    private func tap(_ e: XCUIElement, _ wait: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) { XCTAssertTrue(e.waitForExistence(timeout: wait), "missing \(e)", file: file, line: line); e.tap() }

    func testDrawSaveReopenExport() {
        let app = XCUIApplication(); app.launch(); shot(app, "1-historikk")
        tap(app.buttons["Ny bolig"])
        let address = app.textFields["Gate og nummer"]; tap(address); address.typeText("Eksempelveien 1"); shot(app, "2-ny-bolig")
        tap(app.buttons["Opprett"]); shot(app, "3-bolig")
        tap(app.buttons["Tegn for hånd"])
        let web = app.webViews.firstMatch; XCTAssertTrue(web.waitForExistence(timeout: 30))
        tap(web.buttons["Rom"], 30); tap(web.buttons["Stue"])
        web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)).tap()
        XCTAssertTrue(web.buttons["Slett rom"].waitForExistence(timeout: 10)); shot(app, "4-rom-tegnet")
        tap(app.buttons["Ferdig"]); tap(app.buttons["Åpne tegningen"])
        XCTAssertFalse(web.staticTexts["Ingen rom ennå"].waitForExistence(timeout: 4), "the room was lost")
        tap(web.buttons["Stil"], 30); shot(app, "5-stil")
        tap(web.buttons["Eksport"]); shot(app, "6-eksport"); tap(web.buttons["JPG per etasje"])
        let sheet = app.otherElements["ActivityListView"]; XCTAssertTrue(sheet.waitForExistence(timeout: 40), "no share sheet"); shot(app, "7-delt")
    }
    func testStylesOpenFromMenu() {
        let app = XCUIApplication(); app.launch()
        tap(app.buttons["Meny"]); tap(app.buttons["Stiler"])
        XCTAssertTrue(app.webViews.buttons["+ Ny stil"].waitForExistence(timeout: 30)); shot(app, "8-stiler")
    }
}
