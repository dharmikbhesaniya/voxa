import Foundation
import XCTest

final class TransferTests: XCTestCase {
    private let epoch = Date(timeIntervalSince1970: 1_750_000_000)
    private let store = TransferStore(folder: FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString, isDirectory: true))

    override func tearDown() {
        try? FileManager.default.removeItem(at: store.folder)
        super.tearDown()
    }

    func testExpiryAndClockRollback() throws {
        let item = try store.stage("  Hello\nગુજરાતી 👋🏽  ", at: epoch)
        XCTAssertEqual(item.text, "Hello\nગુજરાતી 👋🏽")
        XCTAssertEqual(store.read(at: epoch), item)
        XCTAssertEqual(store.read(at: epoch.addingTimeInterval(89.9)), item)
        XCTAssertNil(store.read(at: epoch.addingTimeInterval(90)))
        XCTAssertNil(store.read(at: epoch.addingTimeInterval(-1)))
    }

    func testReplacesRatherThanAppendsAndCanClearTwice() throws {
        let first = try store.stage("One", at: epoch)
        let second = try store.stage("Two", at: epoch)
        XCTAssertNotEqual(first.id, second.id)
        XCTAssertEqual(store.read(at: epoch), second)
        try store.clear()
        try store.clear()
        XCTAssertNil(store.read(at: epoch))
    }

    func testHandoffBoundsUTF8BytesAndRejectsBlank() {
        XCTAssertThrowsError(try store.stage("    \n\t", at: epoch))
        XCTAssertThrowsError(try store.stage(String(repeating: "😀", count: Transfer.byteLimit / 4 + 1), at: epoch))
        XCTAssertNoThrow(try store.stage(String(repeating: "x", count: Transfer.byteLimit), at: epoch))
    }

    func testCorruptionDoesNotBecomeInsertableText() throws {
        _ = try store.stage("One", at: epoch)
        try Data("invalid".utf8).write(to: store.folder.appendingPathComponent("current.json"))
        XCTAssertNil(store.read(at: epoch))
    }
}
