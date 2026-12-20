import Foundation

struct AudioProgress {
    var seconds: Double = 0
    var quiet: Double = 0
    var overflow: Bool = false

    // Prefer a phrase break. Leave headroom for Apple's per-request cutoff
    // even if the user never pauses. This clock belongs to one request only.
    func shouldRotate(hasWords: Bool) -> Bool {
        seconds >= 44 || (seconds >= 32 && quiet >= 0.25) ||
            (hasWords && seconds >= 2 && quiet >= 0.85)
    }
}

enum SpeechEvent {
    case partial(String), final(String), silence, failure
}

@MainActor
protocol SpeechDriver: AnyObject {
    var running: Bool { get }
    var progress: AudioProgress { get }
    var hasPendingAudio: Bool { get }
    func start(_ receive: @escaping @MainActor (SpeechEvent) -> Void)
    func seal(buffering: Bool)
    func cancel()
}

/// One user gesture can span many non-overlapping Apple recognition tasks.
/// Only the active request's hypotheses replace each other. Completed text
/// stays in the host app until release, when writing preferences run once.
@MainActor
final class ContinuousSpeech {
    enum Outcome: Equatable {
        case finished(String, incomplete: Bool)
        case interrupted(String)
    }

    private let driver: SpeechDriver
    private let separator: String
    private var monitor: Task<Void, Never>?
    private var generation = UUID()
    private var completed = ""
    private var hypothesis = ""
    private var incomplete = false
    private var stalledRequests = 0
    private var rotating = false
    private var released = false
    private var deadline: ContinuousClock.Instant?
    private var preview: ((String) -> Void)?
    private var completion: ((Outcome) -> Void)?

    init(driver: SpeechDriver, locale: String) {
        self.driver = driver
        let language = Locale(identifier: locale).language.languageCode?.identifier ?? ""
        separator = ["zh", "ja", "th", "lo", "km", "my", "yue"].contains(language) ? "" : " "
    }

    func start(preview: ((String) -> Void)? = nil, completion: @escaping (Outcome) -> Void) {
        cancel()
        self.preview = preview
        self.completion = completion
        startSegment()
        monitor = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
                guard let self, !Task.isCancelled else { return }
                self.tick()
            }
        }
    }

    private func startSegment() {
        rotating = false
        deadline = nil
        generation = UUID()
        let id = generation
        driver.start { [weak self] event in
            guard let self, self.generation == id, self.completion != nil else { return }
            self.receive(event)
        }
        if released {
            // The user released during the previous task's finalization.
            // Decode only samples already collected before the release.
            sealForRelease()
        }
    }

    func finish() {
        guard completion != nil, !released else { return }
        released = true
        sealForRelease()
    }

    private func sealForRelease() {
        if !rotating { deadline = ContinuousClock().now.advanced(by: .seconds(4)) }
        driver.seal(buffering: false)
    }

    func tick(at now: ContinuousClock.Instant = ContinuousClock().now) {
        guard completion != nil else { return }
        let progress = driver.progress
        if progress.overflow || (!released && !driver.running) {
            complete(.interrupted(joining(hypothesis)))
        } else if let deadline {
            // Never wait forever for a task that failed to send a final.
            if now >= deadline { receive(.failure) }
        } else if !released && progress.shouldRotate(hasWords: !hypothesis.isEmpty) {
            rotating = true
            deadline = now.advanced(by: .seconds(2))
            driver.seal(buffering: true)
        }
    }

    private func joining(_ text: String) -> String {
        guard !completed.isEmpty, let first = text.first else { return completed + text }
        let attach = ".,!?;:…。，、！？)]}".contains(first)
        return completed + (attach ? "" : separator) + text
    }

    private func receive(_ event: SpeechEvent) {
        let progress = driver.progress
        guard !progress.overflow else {
            complete(.interrupted(joining(hypothesis)))
            return
        }
        var failed = false
        switch event {
        case .partial(let text):
            let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !words.isEmpty {
                hypothesis = words
                preview?(joining(words))
            }
            return
        case .final(let text):
            let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !words.isEmpty { hypothesis = words }
        case .silence:
            break
        case .failure:
            failed = true
            incomplete = true
        }

        // An early endpoint after a pause starts another request, never an
        // insertion. Guard against a broken recognizer spinning without input.
        if !released && hypothesis.isEmpty && (failed || (!rotating && progress.seconds < 0.5)) {
            stalledRequests += 1
        } else {
            stalledRequests = 0
        }
        if !hypothesis.isEmpty {
            completed = joining(hypothesis)
            hypothesis = ""
            preview?(completed)
        }
        if stalledRequests >= 3 {
            complete(.interrupted(completed))
        } else if released && !(rotating && driver.hasPendingAudio) {
            complete(.finished(completed, incomplete: incomplete))
        } else {
            startSegment()
        }
    }

    private func complete(_ outcome: Outcome) {
        let callback = completion
        cancel()
        callback?(outcome)
    }

    func cancel() {
        generation = UUID()
        monitor?.cancel()
        monitor = nil
        completion = nil
        preview = nil
        driver.cancel()
        completed = ""
        hypothesis = ""
        stalledRequests = 0
        released = false
        rotating = false
        incomplete = false
        deadline = nil
    }
}
