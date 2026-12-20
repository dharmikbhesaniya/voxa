import AVFoundation
import XCTest

final class SpeechInputTests: XCTestCase {
    // One eighth of a second per buffer. No audio session or permissions.
    private func samples(_ value: Float) throws -> AVAudioPCMBuffer {
        let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 2_000))
        buffer.frameLength = 2_000
        let channel = try XCTUnwrap(buffer.floatChannelData?[0])
        for i in 0..<Int(buffer.frameLength) { channel[i] = value }
        return buffer
    }

    func testRotationCopiesTapMemoryAndReplaysInOrderExactlyOnce() throws {
        let feed = SpeechFeed()
        var heard: [Float] = []
        let tap = try samples(0.25)
        feed.append(tap) // Standby.
        feed.start { heard.append($0.floatChannelData![0][0]) }
        feed.append(tap)
        feed.seal(buffering: true)
        feed.append(tap)
        tap.floatChannelData![0][0] = 0.5
        feed.append(tap)
        tap.floatChannelData![0][0] = 0.75
        XCTAssertTrue(feed.hasPendingAudio)
        XCTAssertEqual(heard, [0.25])
        feed.start { heard.append($0.floatChannelData![0][0]) }
        feed.append(tap)
        XCTAssertEqual(heard, [0.25, 0.25, 0.5, 0.75])
        XCTAssertFalse(feed.hasPendingAudio)
        XCTAssertEqual(feed.progress.seconds, 0.375)
    }

    func testReleaseDuringHandoffDrainsOnlyPreReleaseBuffers() throws {
        let feed = SpeechFeed()
        let later = try samples(0.5)
        var heard: [Float] = []
        feed.seal(buffering: true)
        feed.append(try samples(0.25))
        feed.seal(buffering: false)
        feed.append(later)
        feed.seal(buffering: true) // start() prepares a new request.
        feed.append(later)
        feed.start { heard.append($0.floatChannelData![0][0]) }
        feed.append(later)
        feed.seal(buffering: false)
        XCTAssertEqual(heard, [0.25])
        XCTAssertFalse(feed.hasPendingAudio)
    }

    func testPartiallyFilledAudioBufferDrainsOnlyItsValidFrames() throws {
        let feed = SpeechFeed()
        let tap = try samples(0.25)
        tap.frameLength = 1_000
        feed.seal(buffering: true)
        feed.append(tap)
        var frames: AVAudioFrameCount = 0
        feed.start { frames += $0.frameLength }
        XCTAssertEqual(frames, 1_000)
        XCTAssertEqual(feed.progress.seconds, 0.0625)
        XCTAssertFalse(feed.progress.overflow)
    }

    func testOverflowIsBoundedAndCancelClearsAudioBeforeNextHold() throws {
        let feed = SpeechFeed()
        let tap = try samples(0.25)
        feed.seal(buffering: true)
        for _ in 0..<32 { feed.append(tap) }
        XCTAssertFalse(feed.progress.overflow)
        feed.append(tap)
        XCTAssertTrue(feed.progress.overflow)
        feed.cancel()
        XCTAssertFalse(feed.hasPendingAudio)
        XCTAssertFalse(feed.progress.overflow)
        feed.append(tap)
        var count = 0
        feed.start { _ in count += 1 }
        feed.append(tap)
        feed.cancel()
        feed.append(tap)
        XCTAssertEqual(count, 1)
    }

    func testProgressCountsTrailingQuietAndResetsForEachRequest() throws {
        let feed = SpeechFeed()
        let quiet = try samples(0.002)
        let voice = try samples(0.05)
        feed.start { _ in }
        feed.append(voice)
        feed.append(quiet)
        feed.append(quiet)
        XCTAssertEqual(feed.progress.seconds, 0.375)
        XCTAssertEqual(feed.progress.quiet, 0.25)
        feed.append(voice)
        XCTAssertEqual(feed.progress.quiet, 0)
        feed.seal(buffering: true)
        feed.append(quiet)
        feed.start { _ in }
        XCTAssertEqual(feed.progress.seconds, 0.125)
        XCTAssertEqual(feed.progress.quiet, 0.125)
    }
}

/// Exercise the real tap and controller together. The stub replaces only
/// Apple's speech service and acknowledges each request two buffers late.
@MainActor
private final class CountingDriver: SpeechDriver {
    let feed = SpeechFeed()
    var running = true
    var progress: AudioProgress { feed.progress }
    var hasPendingAudio: Bool { feed.hasPendingAudio }
    var heard: [Float] = []
    var draining = false
    var requests = 0
    var event: (@MainActor (SpeechEvent) -> Void)?

    func start(_ receive: @escaping @MainActor (SpeechEvent) -> Void) {
        requests += 1
        event = receive
        draining = false
        feed.seal(buffering: true)
        feed.start { [weak self] buffer in self?.heard.append(buffer.floatChannelData![0][0]) }
    }

    func seal(buffering: Bool) {
        feed.seal(buffering: buffering)
        draining = buffering
    }

    func cancel() {
        event = nil
        feed.cancel()
    }
}

extension SpeechInputTests {
    @MainActor
    func testThreeMinutesAcrossFourHandoffsPreserveEveryBuffer() async throws {
        let tap = try samples(0.25)
        let driver = CountingDriver()
        let speech = ContinuousSpeech(driver: driver, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        var handoffBuffers = 0
        speech.start { outcomes.append($0) }
        for i in 0..<1440 {
            tap.floatChannelData![0][0] = Float(i)
            driver.feed.append(tap)
            if driver.draining {
                handoffBuffers += 1
                if handoffBuffers == 2 {
                    driver.event?(.final("part \(driver.requests)"))
                    handoffBuffers = 0
                }
            }
            speech.tick()
        }
        XCTAssertTrue(outcomes.isEmpty)
        speech.finish()
        driver.feed.append(tap)
        driver.event?(.final("last"))
        XCTAssertEqual(driver.heard, (0..<1440).map { Float($0) })
        XCTAssertEqual(outcomes, [.finished("part 1 part 2 part 3 part 4 last", incomplete: false)])
    }

    @MainActor
    func testLosingMicrophoneDuringHoldNeverPublishesAResult() async {
        let driver = CountingDriver()
        let speech = ContinuousSpeech(driver: driver, locale: "en-US")
        var outcomes = [ContinuousSpeech.Outcome]()
        speech.start { outcomes.append($0) }
        driver.event?(.partial("unfinished"))
        driver.running = false
        speech.tick()
        XCTAssertEqual(outcomes, [.interrupted("unfinished")])
    }
}
