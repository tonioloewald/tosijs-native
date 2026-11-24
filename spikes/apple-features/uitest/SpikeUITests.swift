// The taps a script cannot make: XCUITest drives the app and SpringBoard in the simulator,
// headless (no Simulator window). Built without an Xcode project by build-uitest.sh.

import XCTest

final class SpikeUITests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "net.tosijs.spike.features")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() {
        continueAfterFailure = true
    }

    func note(_ text: String) {
        print("UITEST \(text)")
    }

    func element(in root: XCUIApplication, labelled text: String, exact: Bool = false) -> XCUIElement {
        let predicate = exact
            ? NSPredicate(format: "label == %@", text) : NSPredicate(format: "label CONTAINS %@", text)
        return root.descendants(matching: .any).matching(predicate).firstMatch
    }

    func tap(_ root: XCUIApplication, _ text: String, exact: Bool = false, timeout: TimeInterval) -> Bool {
        let found = element(in: root, labelled: text, exact: exact)
        guard found.waitForExistence(timeout: timeout) else {
            note("nothing labelled \(text) within \(timeout) s")
            note(root.debugDescription)
            return false
        }
        note("tapping type=\(found.elementType.rawValue) id='\(found.identifier)' label='\(found.label)'")
        found.tap()
        return true
    }

    // Allow the prompt, tap the banner in the foreground, then terminate and tap the next one.
    func testNotifications() {
        app.launchEnvironment["SPIKE_SCENARIO"] = "ui_notify"
        app.launch()
        XCTAssertTrue(tap(springboard, "Allow", exact: true, timeout: 15), "the permission alert")
        XCTAssertTrue(tap(springboard, "TAPME fg", timeout: 15), "the foreground banner")
        sleep(4)
        app.terminate()
        note("terminated; state=\(app.state.rawValue)")
        XCTAssertTrue(tap(springboard, "TAPME cold", timeout: 30), "the banner with the app not running")
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15), "the tap launched the app")
        sleep(5)
    }

    // Deny instead.
    func testDeny() {
        app.launchEnvironment["SPIKE_SCENARIO"] = "ui_notify"
        app.launch()
        XCTAssertTrue(tap(springboard, "Don\u{2019}t Allow", exact: true, timeout: 15), "the permission alert")
        sleep(8)
    }

    func testShare() {
        app.launchEnvironment["SPIKE_SCENARIO"] = "ui_share"
        app.launch()
        XCTAssertTrue(tap(app, "Copy", exact: true, timeout: 20), "Copy in the first sheet")
        sleep(3)
        XCTAssertTrue(element(in: app, labelled: "Copy", exact: true).waitForExistence(timeout: 20), "the second sheet")
        let outside = app.otherElements["PopoverDismissRegion"]
        note("PopoverDismissRegion exists=\(outside.exists)")
        if outside.exists {
            outside.tap()
        } else {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.9)).tap()
        }
        sleep(4)
    }

    // "Save Image" with no NSPhotoLibraryAddUsageDescription: does the app survive?
    func testSaveImage() {
        app.launchEnvironment["SPIKE_SCENARIO"] = "ui_saveimage"
        app.launch()
        XCTAssertTrue(element(in: app, labelled: "Copy", exact: true).waitForExistence(timeout: 20), "the sheet")
        let labels = app.descendants(matching: .cell).allElementsBoundByIndex.map(\.label)
        note("cells: \(labels)")
        if !element(in: app, labelled: "Save Image", exact: true).exists {
            _ = tap(app, "View More", exact: true, timeout: 3)
            sleep(1)
            note("cells after View More: \(app.descendants(matching: .cell).allElementsBoundByIndex.map(\.label))")
        }
        let tapped = tap(app, "Save Image", exact: true, timeout: 5)
        note("Save Image tapped=\(tapped)")
        sleep(4)
        note("app state after Save Image: \(app.state.rawValue) (4 = running foreground, 1 = not running)")
        let alert = springboard.alerts.firstMatch
        note("springboard alert: \(alert.exists ? alert.label : "none")")
        if alert.exists { note("alert buttons: \(alert.buttons.allElementsBoundByIndex.map(\.label))") }
        sleep(2)
    }

    func testWebShare() {
        app.launchEnvironment["SPIKE_SCENARIO"] = "ui_webshare"
        app.launch()
        let button = app.webViews.buttons["share from here"]
        XCTAssertTrue(button.waitForExistence(timeout: 20), "the page's button")
        sleep(1)
        button.tap()
        XCTAssertTrue(tap(app, "Copy", exact: true, timeout: 20), "Copy in WebKit's own sheet")
        sleep(4)
    }
}
