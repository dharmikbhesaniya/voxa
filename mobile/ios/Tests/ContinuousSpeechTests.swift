import Foundation
import XCTest

@MainActor
private final class FakeSpeech: SpeechDriver {
    var running = true
    var progress = AudioProgress()
    var hasPendingAudio = false
    var callbacks = [@MainActor (SpeechEvent) -> Void]()
    var seals = [Bool]()

    func start(_ receive: @escaping @MainActor (SpeechEvent) -> Void) {
        hasPendingAudio = false
        progress = AudioProgress()
        callbacks.append(receive)
    }

    func seal(buffering: Bool) { seals.append(buffering) }

    func cancel() {
        hasPendingAudio = false
        progress = AudioProgress()
    }
}

final class ContinuousSpeechTests: XCTestCase {
    @MainActor
    func testOneReleaseAfterMoreThanAnHourOfContinuousAudio() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        var words = [String]()
        for index in 0..<90 {
            let fragment = String(repeating: "word ", count: 80) + "part \(index)"
            words.append(fragment)
            input.callbacks[index](.partial("draft"))
            input.progress.seconds = 44
            speech.tick()
            XCTAssertEqual(input.seals.last, true)
            input.callbacks[index](.final(fragment))
            input.callbacks[index](.final("a delayed callback"))
            XCTAssertTrue(outcomes.isEmpty)
        }
        speech.finish()
        speech.finish()
        input.callbacks[90](.final("last word"))
        input.callbacks[90](.failure)
        let expected = (words + ["last word"]).joined(separator: " ")
        XCTAssertGreaterThan(expected.utf8.count, 16_384)
        XCTAssertEqual(outcomes, [.finished(expected, incomplete: false)])
        XCTAssertEqual(input.seals.filter { !$0 }.count, 1)
    }

    @MainActor
    func testReleaseDuringRolloverDrainsTailOnce() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "en-IN")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        input.progress.seconds = 44
        speech.tick()
        input.hasPendingAudio = true
        speech.finish()
        input.callbacks[0](.final("meet at five actually"))
        XCTAssertTrue(outcomes.isEmpty)
        XCTAssertEqual(input.seals, [true, false, false])
        input.callbacks[1](.final("six"))
        XCTAssertEqual(outcomes, [.finished("meet at five actually six", incomplete: false)])
        XCTAssertEqual(Writing.format("meet at five actually six", locale: "en-IN", options: .init()), "Meet at six.")
    }

    @MainActor
    func testReleaseWithNoPendingAudioDoesNotStartAnotherTask() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        input.progress = AudioProgress(seconds: 34, quiet: 0.3)
        speech.tick()
        speech.finish()
        input.callbacks[0](.final("only segment"))
        XCTAssertEqual(input.callbacks.count, 1)
        XCTAssertEqual(outcomes, [.finished("only segment", incomplete: false)])
    }

    @MainActor
    func testAppleEarlyEndpointAndSilenceDoNotEndHoldOrRepeatPartials() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        var preview = ""
        speech.start(preview: { preview = $0 }) { outcomes.append($0) }
        input.callbacks[0](.partial("turn left"))
        input.callbacks[0](.final("turn right"))
        input.progress.seconds = 9
        input.callbacks[1](.silence)
        input.callbacks[2](.partial("and wait"))
        input.callbacks[2](.partial("and wait here"))
        XCTAssertEqual(preview, "turn right and wait here")
        XCTAssertTrue(outcomes.isEmpty)
        speech.finish()
        input.callbacks[2](.final(""))
        XCTAssertEqual(outcomes, [.finished("turn right and wait here", incomplete: false)])
    }

    @MainActor
    func testFailureAndLateFinalCannotRewriteLaterSpeech() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "ja-JP")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        input.callbacks[0](.partial("今日は"))
        input.progress.seconds = 44
        speech.tick()
        speech.tick(at: ContinuousClock().now.advanced(by: .seconds(3)))
        input.callbacks[0](.final("obsolete"))
        XCTAssertTrue(outcomes.isEmpty)
        speech.finish()
        input.callbacks[1](.final("晴れ"))
        XCTAssertEqual(outcomes, [.finished("今日は晴れ", incomplete: true)])
    }

    @MainActor
    func testCancelDuringRolloverInvalidatesOldAudioAndCallbacks() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "gu-IN")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        input.callbacks[0](.final("discarded"))
        input.progress.seconds = 44
        speech.tick()
        input.hasPendingAudio = true
        speech.cancel()
        input.callbacks[1](.final("old"))
        XCTAssertFalse(input.hasPendingAudio)
        speech.start { outcomes.append($0) }
        input.callbacks[1](.failure)
        XCTAssertTrue(outcomes.isEmpty)
        speech.finish()
        input.callbacks[2](.final("આભાર"))
        XCTAssertEqual(outcomes, [.finished("આભાર", incomplete: false)])
    }

    @MainActor
    func testStuckFinalReturnsLastHypothesisOnlyAfterRelease() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        input.callbacks[0](.partial("draft"))
        speech.finish()
        speech.tick(at: ContinuousClock().now.advanced(by: .seconds(5)))
        input.callbacks[0](.final("too late"))
        XCTAssertEqual(outcomes, [.finished("draft", incomplete: true)])
    }

    @MainActor
    func testBrokenRecognizerOrBufferOverflowStopsWithoutInsertion() async {
        let input = FakeSpeech()
        let speech = ContinuousSpeech(driver: input, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        for index in 0..<3 {
            input.progress.seconds = 2
            input.callbacks[index](.failure)
        }
        XCTAssertEqual(outcomes, [.interrupted("")])
        speech.start { outcomes.append($0) }
        input.callbacks[3](.partial("keep for review"))
        input.progress.overflow = true
        speech.tick()
        XCTAssertEqual(outcomes.last, .interrupted("keep for review"))
    }

    func testPrefersSilenceButRotatesEvenWithoutPauses() {
        XCTAssertFalse(AudioProgress(seconds: 3, quiet: 2).shouldRotate(hasWords: false))
        XCTAssertTrue(AudioProgress(seconds: 3, quiet: 1).shouldRotate(hasWords: true))
        XCTAssertFalse(AudioProgress(seconds: 42).shouldRotate(hasWords: true))
        XCTAssertTrue(AudioProgress(seconds: 42, quiet: 0.4).shouldRotate(hasWords: true))
        XCTAssertTrue(AudioProgress(seconds: 44).shouldRotate(hasWords: true))
    }
}
