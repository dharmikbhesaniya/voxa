import Foundation
import XCTest

final class LiveSessionTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_750_000_000)
    private let session = UUID()
    private let request = UUID()
    private let store = LiveStore(folder: FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString, isDirectory: true))

    override func tearDown() {
        try? FileManager.default.removeItem(at: store.folder)
        super.tearDown()
    }

    private func state(_ phase: LivePhase, text: String? = nil, lifetime: TimeInterval = 120) -> LiveState {
        LiveState(id: session, timeout: .twoMinutes,
                  expires: phase == .ready ? now.addingTimeInterval(lifetime) : nil, updated: now, phase: phase,
                  request: phase == .ready ? nil : request, text: text, message: nil)
    }

    private func command(_ action: LiveAction, sessionID: UUID? = nil, requestID: UUID? = nil) -> LiveCommand {
        LiveCommand(session: sessionID ?? session, request: requestID ?? request, action: action, updated: now)
    }

    func testSessionStopsOnExpiryClockRollbackOrLostHeartbeat() {
        let ready = state(.ready)
        XCTAssertTrue(ready.isCurrent(at: now.addingTimeInterval(2.99)))
        for date in [now.addingTimeInterval(-1), now.addingTimeInterval(LiveState.standbyLimit)] {
            XCTAssertEqual(ready.decision(for: command(.hold), at: date), .stop)
        }
        let lastSecond = state(.ready, lifetime: 1)
        XCTAssertEqual(lastSecond.decision(for: command(.hold), at: now.addingTimeInterval(1)), .stop)
        XCTAssertFalse(state(.ready, lifetime: 121).isCurrent(at: now))
    }

    func testOnlyCurrentHoldsInMatchingSessionCanStart() {
        let ready = state(.ready)
        XCTAssertEqual(ready.decision(for: command(.hold), at: now), .start(request))
        XCTAssertEqual(ready.decision(for: command(.hold, sessionID: UUID()), at: now), .wait)
        XCTAssertEqual(ready.decision(for: command(.hold), at: now.addingTimeInterval(1.5)), .wait)
        for action: LiveAction in [.finish, .cancel, .consumed] {
            XCTAssertEqual(ready.decision(for: command(action), at: now), .wait)
        }
    }

    func testListeningFailsClosedAndFinishingWaitsForRecognition() {
        let listening = state(.listening)
        XCTAssertEqual(listening.decision(for: command(.hold), at: now), .wait)
        XCTAssertEqual(listening.decision(for: command(.finish), at: now), .finish)
        XCTAssertEqual(listening.decision(for: command(.hold), at: now.addingTimeInterval(1.5)), .cancel)
        let invalid: [LiveCommand?] = [nil, command(.cancel), command(.consumed),
                                        command(.hold, sessionID: UUID()), command(.finish, requestID: UUID())]
        for item in invalid {
            XCTAssertEqual(listening.decision(for: item, at: now), .cancel)
        }
        let finishing = state(.finishing)
        XCTAssertEqual(finishing.decision(for: nil, at: now), .wait)
        XCTAssertEqual(finishing.decision(for: command(.cancel, requestID: UUID()), at: now), .wait)
        XCTAssertEqual(finishing.decision(for: command(.cancel), at: now), .cancel)
    }

    func testOnlyMatchingRequestCanAcknowledgeResultOrError() {
        for outcome in [state(.result, text: "Hi"), state(.error)] {
            XCTAssertEqual(outcome.decision(for: command(.consumed), at: now), .reset)
            XCTAssertEqual(outcome.decision(for: command(.cancel), at: now), .reset)
            XCTAssertEqual(outcome.decision(for: command(.hold), at: now), .wait)
            XCTAssertEqual(outcome.decision(for: command(.consumed, requestID: UUID()), at: now), .wait)
            XCTAssertEqual(outcome.decision(for: command(.cancel, sessionID: UUID()), at: now), .wait)
        }
    }

    func testFilesRoundTripExpireIndependentlyAndLeaveManualTransferUntouched() throws {
        try store.clear()
        let manual = TransferStore(folder: store.folder)
        let item = try manual.stage("Manual", at: now)
        let result = state(.result, text: "ગુજરાતી 👋")
        try store.writeState(result)
        try store.writeCommand(command(.hold))
        try store.writeCommand(command(.finish))
        XCTAssertEqual(store.readState(at: now), result)
        XCTAssertEqual(store.readCommand(for: session, at: now), command(.finish))
        XCTAssertNil(store.readCommand(for: session, at: now.addingTimeInterval(1.5)))
        XCTAssertNotNil(store.readState(at: now.addingTimeInterval(1.5)))
        XCTAssertNil(store.readState(at: now.addingTimeInterval(3)))
        try store.clear()
        try store.clear()
        XCTAssertNil(store.readState(at: now))
        XCTAssertNil(store.readCommand(for: session, at: now))
        XCTAssertEqual(manual.read(at: now), item)
    }

    func testRejectsInvalidPayloadsOversizedFilesAndCorruption() throws {
        let limit = String(repeating: "😀", count: Transfer.byteLimit / 4)
        try store.writeState(state(.result, text: limit))
        XCTAssertEqual(store.readState(at: now)?.text, limit)
        for item in [state(.result), state(.result, text: "   "), state(.result, text: limit + "x"),
                     state(.ready, text: "stale"), state(.listening, text: "partial")] {
            XCTAssertThrowsError(try store.writeState(item))
        }
        let invalid = try JSONEncoder().encode(state(.finishing, text: "invalid"))
        try invalid.write(to: store.folder.appendingPathComponent("live-state.json"))
        XCTAssertNil(store.readState(at: now))
        let commandURL = store.folder.appendingPathComponent("live-command.json")
        var oversized = try JSONEncoder().encode(command(.hold))
        oversized.append(Data(repeating: 32, count: 1024))
        try oversized.write(to: commandURL)
        XCTAssertNil(store.readCommand(for: session, at: now))
        try Data("broken".utf8).write(to: commandURL)
        XCTAssertNil(store.readCommand(for: session, at: now))
    }
}
