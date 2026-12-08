// products.prices: a subscription's period is named only when the protocol has a word for it
// (src/bridge.tjs PRICE_PERIODS), whichever way the store writes it.
import StoreKit
import XCTest
@testable import TosijsNativeCore

final class PriceTests: XCTestCase {
    func testAPeriodIsNamedByItsUnitOrItsEquivalent() {
        XCTAssertEqual(Store.periodName(unit: .day, value: 1), "day")
        XCTAssertEqual(Store.periodName(unit: .week, value: 1), "week")
        XCTAssertEqual(Store.periodName(unit: .day, value: 7), "week")
        XCTAssertEqual(Store.periodName(unit: .month, value: 1), "month")
        XCTAssertEqual(Store.periodName(unit: .year, value: 1), "year")
        XCTAssertEqual(Store.periodName(unit: .month, value: 12), "year")
    }

    func testAPeriodWithNoWordHasNone() {
        XCTAssertNil(Store.periodName(unit: .month, value: 3))
        XCTAssertNil(Store.periodName(unit: .month, value: 6))
        XCTAssertNil(Store.periodName(unit: .week, value: 2))
        XCTAssertNil(Store.periodName(unit: .day, value: 3))
    }
}
