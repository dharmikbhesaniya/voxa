import Foundation
import XCTest

final class SessionTimerTests: XCTestCase {
    private let origin = Date(timeIntervalSince1970: 1_750_000_000)
    private let clock = ContinuousClock().now
    private let session = UUID()
    private let request = UUID()

    private func ready(_ timer: SessionTimer, updated: Date) -> LiveState {
        LiveState(id: session, timeout: timer.timeout, expires: timer.expires, updated: updated,
                  phase: .ready, request: nil, text: nil, message: nil)
    }

    func testUntimedSessionStillAcceptsSpeechAfterTwoMinutesAndOvernight() throws {
        var timer = SessionTimer(.untilStopped, at: origin, instant: clock)
        for seconds in [0, 121, 3600, 86400] {
            let date = origin.addingTimeInterval(Double(seconds))
            let instant = clock.advanced(by: .seconds(seconds))
            XCTAssertFalse(timer.hasExpired(at: date, instant: instant))
            let state = ready(timer, updated: date)
            let copy = try JSONDecoder().decode(LiveState.self, from: JSONEncoder().encode(state))
            XCTAssertNil(copy.expires)
            XCTAssertEqual(copy.decision(for: LiveCommand(session: session, request: request,
                                                         action: .hold, updated: date), at: date), .start(request))
            timer.transition(to: .listening, at: date, instant: instant)
            timer.transition(to: .ready, at: date, instant: instant)
            XCTAssertNil(timer.expires)
        }
    }

    func testAllTimersExpireUnlessDictatingAndRestartOnceOnReturnToReady() {
        for timeout in KeyboardTimeout.allCases {
            guard let seconds = timeout.seconds else { continue }
            var timer = SessionTimer(timeout, at: origin, instant: clock)
            let end = origin.addingTimeInterval(seconds)
            let check = end.addingTimeInterval(-1)
            let snapshot = ready(timer, updated: check)
            XCTAssertTrue(snapshot.isCurrent(at: check))
            XCTAssertFalse(snapshot.isCurrent(at: end))
            XCTAssertTrue(timer.hasExpired(at: end, instant: clock))
            XCTAssertTrue(timer.hasExpired(at: origin, instant: clock.advanced(by: .seconds(seconds))))
            timer.transition(to: .listening, at: check, instant: clock)
            XCTAssertFalse(timer.hasExpired(at: end.addingTimeInterval(5), instant: clock.advanced(by: .seconds(seconds + 5))))
            timer.transition(to: .finishing)
            XCTAssertNil(timer.expires)
            timer.transition(to: .ready, at: end, instant: clock)
            XCTAssertEqual(timer.expires, end.addingTimeInterval(seconds))
        }
    }

    func testEndSessionIsScopedToCurrentHostEvenAfterDelay() {
        let end = LiveCommand(session: session, request: UUID(), action: .endSession, updated: origin)
        let other = LiveCommand(session: UUID(), request: request, action: .endSession, updated: origin)
        for phase: LivePhase in [.ready, .listening, .finishing, .result, .error] {
            let state = LiveState(id: session, timeout: .untilStopped, expires: nil, updated: origin,
                                  phase: phase, request: phase == .ready ? nil : request,
                                  text: phase == .result ? "Hi" : nil, message: nil)
            XCTAssertTrue(state.isCurrent(at: origin))
            XCTAssertEqual(state.decision(for: end, at: origin), .stop)
            XCTAssertNotEqual(state.decision(for: other, at: origin), .stop)
            XCTAssertEqual(state.decision(for: end, at: origin.addingTimeInterval(2)), .stop)
        }
    }

    func testUntimedSessionCannotKeepExpiredKeyboardResultsOrHoldsAlive() {
        let state = LiveState(id: session, timeout: .untilStopped, expires: nil, updated: origin,
                              phase: .listening, request: request, text: nil, message: nil)
        let hold = LiveCommand(session: session, request: request, action: .hold, updated: origin)
        XCTAssertEqual(state.decision(for: hold, at: origin.addingTimeInterval(1.5)), .cancel)
        XCTAssertFalse(state.isCurrent(at: origin.addingTimeInterval(3)))
        let result = LiveState(id: session, timeout: .untilStopped, expires: nil, updated: origin,
                               phase: .result, request: request, text: "Hi", message: nil)
        XCTAssertFalse(result.isCurrent(at: origin.addingTimeInterval(3)))
        let idle = ready(SessionTimer(.untilStopped, at: origin, instant: clock), updated: origin)
        XCTAssertFalse(idle.isCurrent(at: origin.addingTimeInterval(LiveState.standbyLimit)))
    }

    func testStopSurvivesLockAndLateHeartbeatButNeverAffectsNextSession() throws {
        let store = LiveStore(folder: FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true))
        defer { try? FileManager.default.removeItem(at: store.folder) }
        let end = LiveCommand(session: session, request: UUID(), action: .endSession, updated: origin)
        try store.writeCommand(end)
        try store.clear(preserveEnd: true)
        let later = origin.addingTimeInterval(120)
        try store.writeCommand(LiveCommand(session: session, request: request, action: .hold, updated: later))
        XCTAssertEqual(store.readCommand(for: session, at: later), end)
        let nextSession = UUID()
        XCTAssertNil(store.readCommand(for: nextSession, at: later))
        let hold = LiveCommand(session: nextSession, request: request, action: .hold, updated: later)
        try store.writeCommand(hold)
        XCTAssertEqual(store.readCommand(for: nextSession, at: later), hold)
        try store.clear()
        XCTAssertNil(store.endRequest(for: session))
    }

    func testOnlyUntimedStandbyCanRefreshAfterDelayAndOldHoldsAreRejected() {
        let later = origin.addingTimeInterval(130)
        let idle = ready(SessionTimer(.untilStopped, at: origin, instant: clock), updated: origin)
        XCTAssertFalse(idle.needsFreshConnection(at: origin))
        XCTAssertTrue(idle.needsFreshConnection(at: later))
        XCTAssertFalse(idle.isCurrent(at: later))
        let replacement = LiveState(id: UUID(), timeout: .untilStopped, expires: nil, updated: later,
                                    phase: .ready, request: nil, text: nil, message: nil)
        let delayed = LiveCommand(session: idle.id, request: request, action: .hold, updated: later)
        XCTAssertEqual(replacement.decision(for: delayed, at: later), .wait)
        let timed = ready(SessionTimer(.twoMinutes, at: origin, instant: clock), updated: origin)
        XCTAssertFalse(timed.needsFreshConnection(at: later))
        let active = LiveState(id: session, timeout: .untilStopped, expires: nil, updated: origin,
                               phase: .listening, request: request, text: nil, message: nil)
        XCTAssertFalse(active.needsFreshConnection(at: later))
    }

    func testMissingDeadlineCannotTurnTimedSessionIntoUntimedSession() {
        let broken = LiveState(id: session, timeout: .fiveMinutes, expires: nil, updated: origin,
                               phase: .ready, request: nil, text: nil, message: nil)
        XCTAssertFalse(broken.isCurrent(at: origin))
    }
}
